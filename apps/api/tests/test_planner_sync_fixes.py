import asyncio
from datetime import date

from app.routers import courses
from app.services import planner_scope


def test_attempted_mocks_count_as_scheduled():
    existing = (set(), {("@attempted", "mock-1-english")})
    assert planner_scope.is_scheduled({"id": "Mock-1", "section": "English"}, existing)
    assert not planner_scope.is_scheduled({"id": "Mock-1", "section": ""}, existing)


def test_resync_moves_todo_lectures_and_keeps_done(monkeypatch):
    moved, added = [], []

    async def select(table, **kw):
        if table == "planner_plans":
            return [{"id": "p"}], None
        return [
            {"id": "a", "quiz_id": "yt:abcdefgh:v1", "status": "done", "scheduled_date": "2030-01-01"},
            {"id": "b", "quiz_id": "yt:abcdefgh:v2", "status": "todo", "scheduled_date": "2030-01-09"},
        ], None

    async def update(table, filters, patch):
        moved.append((filters["id"], patch["scheduled_date"]))

    async def insert(table, rows):
        added.extend(rows)

    for name, fn in (("select", select), ("update", update), ("insert", insert)):
        monkeypatch.setattr(courses.db, name, fn)
    videos = [{"youtube_video_id": v, "title": v} for v in ("v1", "v2", "v3")]
    n = asyncio.run(courses._schedule_videos_in_planner("u", {"id": "abcdefgh-1"}, videos, date(2030, 1, 2), 1))
    assert n == 2
    assert moved == [("eq.b", "2030-01-02")]
    assert [r["quiz_id"] for r in added] == ["yt:abcdefgh:v3"]
