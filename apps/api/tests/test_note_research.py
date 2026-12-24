"""Web-research injection rules for AI lecture notes."""
from __future__ import annotations

import json

import httpx
import pytest

from app.services import keenable, note_research


def _patch_settings(monkeypatch, api_key: str):
    class FakeSettings:
        keenable_api_key = api_key
        keenable_url = "https://api.keenable.ai/mcp"

    monkeypatch.setattr(keenable, "get_settings", lambda: FakeSettings())


@pytest.mark.anyio
async def test_note_web_context_skips_lookup_when_disabled(monkeypatch):
    _patch_settings(monkeypatch, "keen_test_key")
    called = False

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal called
        called = True
        return httpx.Response(200, json={})

    monkeypatch.setattr(keenable, "_http_client", lambda timeout: httpx.AsyncClient(transport=httpx.MockTransport(handler), timeout=timeout))
    assert await note_research.note_web_context("Polity", "[00:00 - 10:00]", "Article 21", enabled=False) == ""
    assert called is False


@pytest.mark.anyio
async def test_note_web_context_returns_formatted_hits_when_enabled(monkeypatch):
    _patch_settings(monkeypatch, "keen_test_key")
    keenable.clear_search_cache()

    def handler(request: httpx.Request) -> httpx.Response:
        body = {
            "results": [{"title": "Article 21", "url": "https://indiankanoon.org/doc/1199182", "snippet": "No person shall be deprived of his life or personal liberty except according to procedure established by law."}],
        }
        return httpx.Response(200, json={"jsonrpc": "2.0", "id": 1, "result": {"content": [{"type": "text", "text": json.dumps(body)}]}})

    monkeypatch.setattr(keenable, "_http_client", lambda timeout: httpx.AsyncClient(transport=httpx.MockTransport(handler), timeout=timeout))
    try:
        ctx = await note_research.note_web_context("Polity", "[00:00 - 10:00]", "Article 21", enabled=True)
        assert "Web reference context" in ctx
        assert "https://indiankanoon.org/doc/1199182" in ctx
    finally:
        keenable.clear_search_cache()


def test_append_web_context_keeps_prompt_chronology_rules():
    prompt = "Write strictly sequential HTML notes."
    ctx = "Web reference context (supplementary verification only):\n- Source (https://example.com): fact"
    out = note_research.append_web_context(prompt, ctx)
    assert out.startswith(prompt)
    assert ctx in out
    assert "never" in out.lower()
    assert "chronology" in out.lower()


def test_append_web_context_noop_without_hits():
    prompt = "Write strictly sequential HTML notes."
    assert note_research.append_web_context(prompt, "") == prompt
