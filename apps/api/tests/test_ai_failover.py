"""Unit tests for multi-key AI failover and per-user AI config sync."""
import asyncio

from app.core.security import AuthUser
from app.routers import ai as ai_router


def test_candidate_keys_splits_and_dedupes():
    assert ai_router._candidate_keys("k1, k2\nk3", ["k2", "k4"]) == ["k1", "k2", "k3", "k4"]
    assert ai_router._candidate_keys("", []) == [""]


def test_ai_chat_failover_between_keys(monkeypatch):
    user = AuthUser(
        id="u_ai",
        email="u_ai@example.com",
        username="u_ai",
        full_name="AI User",
        role="user",
        is_paid=False,
        passes=[],
        active_pkgs=set(),
    )

    async def fake_rate_limit(*args, **kwargs):
        return None

    async def fake_b2(*args, **kwargs):
        return {}

    calls = []

    class FakeResp:
        def __init__(self, status_code, body):
            self.status_code = status_code
            self._body = body
            self.content = body.encode("utf-8")
            self.text = body

        def json(self):
            import json
            return json.loads(self._body)

    class FakeClient:
        async def post(self, endpoint, headers=None, json=None, timeout=45.0, follow_redirects=False, extensions=None, **kwargs):
            auth = (headers or {}).get("Authorization", "")
            calls.append(auth)
            if "key_bad" in auth:
                return FakeResp(429, '{"error":{"message":"Rate limit exceeded"}}')
            return FakeResp(200, '{"choices":[{"message":{"content":"Failover succeeded!"}}]}')

    async def fake_get_client():
        return FakeClient()

    monkeypatch.setattr(ai_router, "enforce_rate_limit", fake_rate_limit)
    monkeypatch.setattr(ai_router.b2_storage, "get_json", fake_b2)
    monkeypatch.setattr(ai_router.db, "get_client", fake_get_client)
    monkeypatch.setattr(ai_router, "_validate_public_https", lambda u: u.rstrip("/"))
    # Skip real DNS pinning in unit tests; pinning itself is covered in test_ai_dns_pinning.py.
    monkeypatch.setattr(ai_router, "_pin_public_https_url", lambda u: (u, {}, {}))

    req = ai_router.AiChatRequest(
        messages=[ai_router.ChatMessage(role="user", content="Hi")],
        provider=ai_router.CustomProviderConfig(
            baseUrl="https://api.groq.com/openai/v1",
            apiKey="key_bad",
            apiKeys=["key_bad", "key_good"],
            model="llama-3.3-70b-versatile",
        ),
    )

    res = asyncio.run(ai_router.ai_chat(req, user=user))
    assert res["reply"] == "Failover succeeded!"
    assert "finish_reason" in res
    assert calls == ["Bearer key_bad", "Bearer key_good"]


def test_account_chat_stream_and_incomplete_reply(monkeypatch):
    from contextlib import asynccontextmanager
    from types import SimpleNamespace

    user = SimpleNamespace(id="student")
    calls = []

    async def rate(scope, uid, **kw):
        calls.append((scope, uid))

    async def flags():
        return {}

    async def resolve(uid, provider, pairs):
        assert uid == user.id
        return provider

    async def exercise(complete):
        async def lines():
            yield 'data: {"choices":[{"delta":{"content":"First "}}]}'
            yield 'data: {"choices":[{"delta":{"content":"second"}}]}'
            if complete:
                yield "data: [DONE]"

        @asynccontextmanager
        async def stream(method, url, **kw):
            assert kw["json"]["stream"] is True
            assert kw["follow_redirects"] is False
            calls.append("stream")
            yield SimpleNamespace(
                status_code=200, headers={"content-type": "text/event-stream"}, aiter_lines=lines
            )

        async def client():
            return SimpleNamespace(stream=stream)

        monkeypatch.setattr(ai_router.db, "get_client", client)
        req = ai_router.AiChatRequest(
            stream=True, messages=[ai_router.ChatMessage(role="user", content="Hello")],
            provider=ai_router.CustomProviderConfig(baseUrl="https://example.com", apiKeys=["first", "backup"]),
        )
        response = await ai_router.ai_chat(req, user=user)
        assert response.media_type == "text/event-stream"
        assert "no-store" in response.headers["cache-control"]
        events = [line async for line in response.body_iterator]
        assert len(events) == 3
        assert "First " in events[0] and "second" in events[1]
        assert ('"done": true' if complete else '"error"') in events[2]

    monkeypatch.setattr(ai_router, "enforce_rate_limit", rate)
    monkeypatch.setattr(ai_router, "read_flags", flags)
    monkeypatch.setattr(ai_router.ai_vault, "resolve", resolve)
    monkeypatch.setattr(ai_router, "_validate_public_https", lambda url: url)
    monkeypatch.setattr(ai_router, "_pin_public_https_url", lambda url: (url, {}, {}))
    asyncio.run(exercise(True))
    asyncio.run(exercise(False))
    assert calls == [("ai_chat", "student"), "stream"] * 2
