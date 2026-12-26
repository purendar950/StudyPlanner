import asyncio
import gzip
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI
import httpx

from app.routers import general_awareness as ga


@pytest.mark.parametrize("path,key", [
    ("subjects/history", "history.json.gz"),
    ("images/" + "a" * 40 + ".webp", "images/" + "a" * 40 + ".webp"),
    ("catalog", "catalog.json.gz"),
    ("topics/history/ancient-history/indus", "topics/history/ancient-history/indus.json.gz"),
    ("mixed/history", "mixed/history.json.gz"),
])
def test_private_ga_access(path, key, monkeypatch):
    app = FastAPI()
    app.include_router(ga.router)
    async def request(url):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await client.get(url)

    def get(url):
        return asyncio.run(request(url))

    data = gzip.compress(b'{"id":"history"}') if key.endswith(".gz") else b"RIFF"
    if path.startswith("mixed"):
        data = gzip.compress(json.dumps([{"group": "ancient", "questions": [{"id": i} for i in range(30)]},
                                         {"group": "modern", "questions": [{"id": 40}]}]).encode())
    read = AsyncMock(return_value=data)
    monkeypatch.setattr(ga.b2_storage, "get_bytes", read)
    url = "/api/general-awareness/" + path
    assert get(url).status_code == 401
    app.dependency_overrides[ga.require_user] = lambda: SimpleNamespace(is_paid=False)
    assert get(url).status_code == 402
    read.assert_not_awaited()
    app.dependency_overrides[ga.require_user] = lambda: SimpleNamespace(is_paid=True)
    response = get(url)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "private, no-store"
    if path.startswith("mixed"):
        assert len(response.json()) == 25
        assert get(url + "?group=modern").json() == [{"id": 40}]
        assert get(url + "?group=missing").status_code == 404
        return
    assert response.content == (gzip.decompress(data) if key.endswith(".gz") else data)
    read.assert_awaited_once_with("private", "general-awareness/v1/" + key, ttl=3600)
    assert get(url + ".other").status_code == 404
    assert read.await_count == 1
