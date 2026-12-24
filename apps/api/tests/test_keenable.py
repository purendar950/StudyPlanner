"""Keenable web-research helper used by AI note generation."""
from __future__ import annotations

import json

import httpx
import pytest

from app.services import keenable


def _mcp_payload(results: list[dict[str, str]]) -> dict:
    body = {
        "session_id": "sess_test",
        "id": "srh_test",
        "query": "test",
        "mode": "pro",
        "results": results,
    }
    return {
        "jsonrpc": "2.0",
        "id": 1,
        "result": {"content": [{"type": "text", "text": json.dumps(body)}]},
    }


def _patch_settings(monkeypatch, api_key: str, url: str = "https://api.keenable.ai/mcp"):
    class FakeSettings:
        keenable_api_key = api_key
        keenable_url = url

    monkeypatch.setattr(keenable, "get_settings", lambda: FakeSettings())


@pytest.mark.anyio
async def test_search_web_calls_keenable_mcp_and_returns_results(monkeypatch):
    _patch_settings(monkeypatch, "keen_test_key")
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json=_mcp_payload([
            {"title": "Article 21", "url": "https://indiankanoon.org/doc/1199182", "snippet": "No person shall be deprived..."},
        ]))

    transport = httpx.MockTransport(handler)
    monkeypatch.setattr(keenable, "_http_client", lambda timeout: httpx.AsyncClient(transport=transport, timeout=timeout))

    results = await keenable.search_web("Article 21 Indian Constitution", "Verify exact wording")

    assert len(results) == 1
    assert results[0]["url"] == "https://indiankanoon.org/doc/1199182"
    assert results[0]["snippet"].startswith("No person shall be deprived")
    assert len(seen) == 1
    req = seen[0]
    assert str(req.url) == "https://api.keenable.ai/mcp"
    assert req.headers["X-API-Key"] == "keen_test_key"
    rpc = json.loads(req.content)
    assert rpc["method"] == "tools/call"
    assert rpc["params"]["name"] == "search_web_pages"
    assert rpc["params"]["arguments"]["query"] == "Article 21 Indian Constitution"
    assert rpc["params"]["arguments"]["objective"] == "Verify exact wording"


@pytest.mark.anyio
async def test_search_web_returns_empty_when_api_key_missing(monkeypatch):
    _patch_settings(monkeypatch, "")
    called = False

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal called
        called = True
        return httpx.Response(200, json=_mcp_payload([]))

    monkeypatch.setattr(keenable, "_http_client", lambda timeout: httpx.AsyncClient(transport=httpx.MockTransport(handler), timeout=timeout))

    assert await keenable.search_web("anything") == []
    assert called is False


@pytest.mark.anyio
async def test_search_web_returns_empty_on_server_error(monkeypatch):
    _patch_settings(monkeypatch, "keen_test_key")
    monkeypatch.setattr(
        keenable,
        "_http_client",
        lambda timeout: httpx.AsyncClient(transport=httpx.MockTransport(lambda req: httpx.Response(503)), timeout=timeout),
    )
    assert await keenable.search_web("anything") == []


@pytest.mark.anyio
async def test_search_web_returns_empty_on_malformed_response(monkeypatch):
    _patch_settings(monkeypatch, "keen_test_key")
    monkeypatch.setattr(
        keenable,
        "_http_client",
        lambda timeout: httpx.AsyncClient(
            transport=httpx.MockTransport(lambda req: httpx.Response(200, text="not json")),
            timeout=timeout,
        ),
    )
    assert await keenable.search_web("anything") == []


@pytest.mark.anyio
async def test_search_web_caches_identical_queries(monkeypatch):
    _patch_settings(monkeypatch, "keen_test_key")
    keenable.clear_search_cache()
    hits = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal hits
        hits += 1
        return httpx.Response(200, json=_mcp_payload([{"title": "T", "url": "https://example.com", "snippet": "S"}]))

    monkeypatch.setattr(keenable, "_http_client", lambda timeout: httpx.AsyncClient(transport=httpx.MockTransport(handler), timeout=timeout))
    try:
        first = await keenable.search_web("cached query", "objective")
        second = await keenable.search_web("cached query", "objective")
        assert first == second
        assert hits == 1
    finally:
        keenable.clear_search_cache()


def test_format_web_context_limits_size_and_lists_sources():
    results = [
        {"title": f"Source {i}", "url": f"https://example.com/{i}", "snippet": "x" * 400}
        for i in range(4)
    ]
    ctx = keenable.format_web_context(results, max_chars=600)
    assert "Web reference context" in ctx
    assert "https://example.com/0" in ctx
    assert len(ctx) <= 600


def test_format_web_context_empty_for_no_results():
    assert keenable.format_web_context([]) == ""


def test_build_research_query_includes_lecture_and_segment():
    query, objective = keenable.build_research_query(
        "Indian Polity — Fundamental Rights",
        "[05:00 - 15:00]",
        "Teacher explains Article 21 and Maneka Gandhi case...",
    )
    assert "Indian Polity" in query
    assert "Article 21" in query
    assert "verify" in objective.lower()
