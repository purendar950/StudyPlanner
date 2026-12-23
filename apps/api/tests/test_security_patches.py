"""Regression tests: builder answer keys, note sanitizer, secrets, paging, payments."""
from unittest.mock import AsyncMock, patch

import pytest
from fastapi.testclient import TestClient

from app.core.security import AuthUser, require_user
from app.core.supabase_db import db
from app.main import app
from app.routers.courses import sanitize_note_html
from app.routers.notifications import _verify_secret

FREE_USER = AuthUser("u-test", "a@b.co", "free", "Free", "user", False, [], set())


@pytest.fixture
def client():
    app.dependency_overrides[require_user] = lambda: FREE_USER
    with patch.object(db, "select", AsyncMock(return_value=([], 0))):
        yield TestClient(app)
    app.dependency_overrides.pop(require_user, None)


def test_builder_never_returns_answers_or_solutions(client):
    res = client.post(
        "/api/builder/generate",
        json={"returnAll": True, "sections": [{"name": "S", "subject": "ALL", "topics": [], "count": 25}]},
    )
    assert res.status_code == 200
    questions = [q for sec in res.json()["quiz"]["sections"].values() for q in sec]
    assert questions
    for q in questions:
        assert q["answer"] == ""
        assert q["solution_text"] == {"en": "", "hi": ""}
        assert not q["solution_image"] and not q["solution_video"]


@pytest.mark.parametrize(
    "payload",
    [
        "<<x>img src=x onerror=alert(1)>",
        "<<x>svg onload=alert(1)>",
        "<<!-- -->img src=x onerror=alert(1)>",
        "<img src=x onerror=alert(1)>",
    ],
)
def test_note_sanitizer_leaves_no_live_tags(payload):
    out = sanitize_note_html(payload)
    assert "<img" not in out and "<svg" not in out


def test_note_sanitizer_keeps_allowed_formatting():
    assert sanitize_note_html("<p><strong>Hi</strong></p>") == "<p><strong>Hi</strong></p>"


def test_missing_secret_is_rejected():
    assert _verify_secret("", None) is False
    assert _verify_secret("", "anything") is False


@pytest.mark.asyncio
async def test_select_all_reads_every_page():
    data = [{"id": i} for i in range(1234)]

    async def fake(table, select="*", filters=None, order=None, limit=None, offset=None, count_exact=False):
        return data[offset : offset + limit], None

    with patch.object(db, "select", fake):
        assert await db.select_all("payments") == data
