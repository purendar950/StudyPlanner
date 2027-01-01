from datetime import date, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import attempts
from app.services import dashboard_activity as dashboard

TODAY = date(2027, 1, 1)


def submission(iso, right=1, wrong=0):
    return {"created_at": iso, "correct": right, "wrong": wrong}


@pytest.mark.anyio
async def test_seven_indian_calendar_days_including_retries_and_weighted_accuracy(monkeypatch):
    rows = [
        submission("2026-12-31T18:30:00Z", 1, 9),
        submission("2026-12-31T18:29:59+00:00", 1),
        submission("2026-12-31T09:30:00Z", 2),
        submission("2026-12-30T09:00:00Z", 0),
        submission("2026-12-26T00:00:00+05:30", 2),
        submission("2026-12-25T23:59:59+05:30", 100),
    ]
    monkeypatch.setattr(dashboard.db, "select", AsyncMock(return_value=(rows, None)))
    data = await dashboard._completed("one", TODAY)
    assert [day["questions"] for day in data["days"]] == [2, 0, 0, 0, 0, 3, 10]
    assert data["days"][-1] == {"date": "2027-01-01", "label": "Fri", "questions": 10}
    assert data["questions"] == 15
    assert data["accuracy"] == 40
    assert data["streak"] == 2


@pytest.mark.anyio
async def test_streak_pages_past_seven_days_until_a_gap_and_can_start_yesterday(monkeypatch):
    rows = [submission((TODAY - timedelta(days=i)).isoformat() + "T12:00:00Z") for i in [1, 2, 3, 4, 5, 6, 7, 7, 8, 10]]
    monkeypatch.setattr(dashboard, "_PAGE_SIZE", 2)
    select = AsyncMock(side_effect=lambda *args, offset, limit, **kw: (rows[offset:offset + limit], None))
    monkeypatch.setattr(dashboard.db, "select", select)
    data = await dashboard._completed("one", TODAY)
    assert data["streak"] == 8
    assert data["questions"] == 6
    assert data["accuracy"] == 100
    assert select.await_count == 5


def test_dashboard_auth_scope_no_store_and_paused_metadata(monkeypatch):
    rows = [{
        "quiz_id": "mock-part-1",
        "attempts_key": "SSC",
        "created_at": "2026-12-31T12:00:00Z",
        "resume_state": {
            "quizTitle": "SSC mock",
            "section": "PART-1",
            "answeredCount": 27,
            "totalQuestions": 100,
            "iface": "tcs",
            "runMode": "cbt",
            "secondsLeft": 10,
            "secTimersLeft": {"English": 20},
            "sessionId": "private",
            "visited": ["q1", "q2"],
        },
    }]
    reads = []

    async def select(table, select, filters, **kw):
        assert table == "attempts"
        assert filters["user_id"] == "eq.one"
        assert "response_stream" not in select
        reads.append(filters["status"])
        return (rows if filters["status"] == "eq.in_progress" else []), None

    monkeypatch.setattr(dashboard.db, "select", select)
    app = FastAPI()
    app.include_router(attempts.router)
    client = TestClient(app)
    assert client.get("/api/attempts/dashboard").status_code in (401, 403)
    assert not reads
    app.dependency_overrides[attempts.require_user] = lambda: SimpleNamespace(id="one")
    res = client.get("/api/attempts/dashboard?user_id=two")
    assert res.status_code == 200
    assert "private, no-store" == res.headers["cache-control"]
    assert "Authorization" == res.headers["vary"]
    data = res.json()
    assert sorted(reads) == ["eq.completed", "eq.in_progress"]
    assert data["userId"] == "one"
    assert data["accuracy"] is None
    assert data["questions"] == data["streak"] == 0
    assert data["paused"] == [{
        "quizId": "mock-part-1", "attemptsKey": "ssc", "quizTitle": "SSC mock", "section": "PART-1",
        "createdAt": "2026-12-31T12:00:00Z",
        "resumeState": {
            "answeredCount": 27, "totalQuestions": 100, "iface": "tcs", "runMode": "cbt", "secondsLeft": None,
        },
    }]
