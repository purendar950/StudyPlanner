"""Optional Keenable web lookup for AI lecture-note generation.

Calls the Keenable MCP endpoint over Streamable HTTP (JSON-RPC 2.0) using the
same API key configured for our agent tools. Failures are swallowed so web
research can never block or break note generation.
"""
from __future__ import annotations

import json
import logging
import re
import time
from typing import Any

import httpx

from app.core.config import get_settings

log = logging.getLogger(__name__)

_CACHE_TTL_SEC = 600
_CACHE_MAX = 200
_cache: dict[tuple[str, str], tuple[float, list[dict[str, str]]]] = {}


def clear_search_cache() -> None:
    _cache.clear()


def _http_client(timeout: float) -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=timeout)


def _extract_rpc_result(data: Any) -> dict[str, Any]:
    """Accept either plain JSON or an SSE `data:` frame from the MCP endpoint."""
    if isinstance(data, dict):
        return data
    if isinstance(data, str):
        for line in data.splitlines():
            if line.startswith("data: "):
                chunk = line[6:].strip()
                if chunk:
                    obj = json.loads(chunk)
                    if isinstance(obj, dict):
                        return obj
    raise ValueError("Unrecognized MCP response")


async def search_web(
    query: str,
    objective: str = "",
    max_results: int = 4,
    timeout: float = 8.0,
) -> list[dict[str, str]]:
    """Return up to `max_results` {title, url, snippet} hits, or [] on any failure."""
    query = (query or "").strip()
    settings = get_settings()
    api_key = str(getattr(settings, "keenable_api_key", "") or "").strip()
    url = str(getattr(settings, "keenable_url", "https://api.keenable.ai/mcp") or "").strip()
    if not api_key or not url or not query:
        return []

    cache_key = (query, objective[:300])
    hit = _cache.get(cache_key)
    if hit and hit[0] > time.monotonic():
        return hit[1]
    if hit:
        _cache.pop(cache_key, None)

    args: dict[str, Any] = {
        "query": query[:400],
        "max_results": max(1, min(10, max_results)),
        "output_format": "json",
    }
    if objective.strip():
        args["objective"] = objective.strip()[:1000]
    rpc = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {"name": "search_web_pages", "arguments": args},
    }
    try:
        async with _http_client(timeout) as client:
            resp = await client.post(
                url,
                json=rpc,
                headers={
                    "X-API-Key": api_key,
                    "Accept": "application/json, text/event-stream",
                    "Content-Type": "application/json",
                },
            )
            resp.raise_for_status()
            payload = _extract_rpc_result(resp.json() if "json" in resp.headers.get("content-type", "") else resp.text)
        content = (payload.get("result") or {}).get("content") or []
        text = next((item.get("text") for item in content if isinstance(item, dict) and item.get("type") == "text"), "")
        data = json.loads(text) if isinstance(text, str) and text.strip() else {}
        results: list[dict[str, str]] = []
        for row in data.get("results") or []:
            if not isinstance(row, dict):
                continue
            title = str(row.get("title") or "").strip()[:200]
            link = str(row.get("url") or "").strip()[:400]
            snippet = re.sub(r"\s+", " ", str(row.get("snippet") or "")).strip()[:500]
            if link and (title or snippet):
                results.append({"title": title, "url": link, "snippet": snippet})
        while len(_cache) >= _CACHE_MAX:
            _cache.pop(next(iter(_cache)), None)
        _cache[cache_key] = (time.monotonic() + _CACHE_TTL_SEC, results)
        return results
    except Exception as exc:
        log.warning("Keenable web lookup failed (continuing without it): %s", exc)
        return []


def format_web_context(results: list[dict[str, str]], max_chars: int = 1800) -> str:
    """Render web hits as a small, bounded prompt block."""
    if not results:
        return ""
    max_chars = max(120, max_chars)
    header = "Web reference context (supplementary verification only):"
    snippet_budget = max(40, (max_chars - len(header) - 1) // len(results) - 90)
    lines = [header]
    for row in results:
        title = (row.get("title") or "Reference")[:90]
        link = (row.get("url") or "")[:160]
        snippet = (row.get("snippet") or "")[:snippet_budget]
        lines.append(f"- {title} ({link}): {snippet}")
    text = "\n".join(lines)
    if len(text) > max_chars:
        text = text[: max_chars - 1].rstrip() + "…"
    return text


def build_research_query(title: str, segment_label: str, seg_text: str) -> tuple[str, str]:
    """Build a focused lookup query + objective from the lecture and segment."""
    hint = re.sub(r"\[\d{1,2}:\d{2}\]", " ", seg_text or "")
    hint = re.sub(r"\s+", " ", hint).strip()[:260]
    topic = f"{title} — {segment_label}".strip(" —")
    query = f"Reference facts and exact names or figures for {topic}: {hint}".strip(": ")
    objective = (
        "Find authoritative reference pages that state exact names, dates, numbers, definitions or case law "
        "related to this lecture segment, to verify unclear details in a transcript. "
        "Exclude unrelated topics, promotions and opinion posts."
    )
    return query[:400], objective
