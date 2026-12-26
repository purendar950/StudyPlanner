from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi import HTTPException

from app.routers import courses
from app.services import youtube_course

VID = "abcDef_12-3"
USER = SimpleNamespace(id="student")
URL = f"https://www.youtube.com/watch?v={VID}&list=PL0123456789&t=90s"
SCOPE = {"enrollment_id": "eq.course", "user_id": "eq.student"}


@pytest.fixture
def course(monkeypatch):
    db = SimpleNamespace(select=AsyncMock(), insert=AsyncMock())
    monkeypatch.setattr(courses, "db", db)
    monkeypatch.setattr(courses, "enforce_rate_limit", AsyncMock())
    metadata = AsyncMock(return_value={
        "videoId": VID, "title": "Lecture", "description": "Chapter outline", "durationSec": 240,
        "thumbnailUrl": "thumb", "chapters": [{"title": "Motion", "time": 0}],
        "transcriptFull": "Not part of course metadata",
    })
    monkeypatch.setattr(youtube_course, "fetch_video_metadata", metadata)
    return db, metadata


async def append(url=URL):
    return await courses.add_course_video("course", courses.AddCourseVideoReq(url=url), USER)


@pytest.mark.parametrize("url", [URL, f"youtu.be/{VID}?si=share", f"https://m.youtube.com/shorts/{VID}",
                                 f"https://www.youtube.com/live/{VID}", f"https://youtube.com/embed/{VID}"])
def test_only_the_linked_video_is_selected(url):
    assert youtube_course.extract_youtube_ref(url, video_only=True) == ("video", VID)
    assert youtube_course.extract_youtube_ref(URL) == ("playlist", "PL0123456789")


@pytest.mark.anyio
@pytest.mark.parametrize("url", ["https://youtube.com/playlist?list=PL0123456789", "https://example.org/watch?v=" + VID,
                                 "https://youtube.com/@course", "not a link"])
async def test_invalid_link_does_not_fetch_or_write(course, url):
    db, meta = course
    db.select.return_value = ([{"id": "course"}], None)
    with pytest.raises(HTTPException) as exc:
        await append(url)
    assert exc.value.status_code == 400
    meta.assert_not_called()
    db.insert.assert_not_called()


@pytest.mark.anyio
async def test_checks_owner_before_loading_details(course):
    db, meta = course
    db.select.return_value = ([], None)
    with pytest.raises(HTTPException) as exc:
        await append()
    assert exc.value.status_code == 404
    db.select.assert_awaited_once_with("course_enrollments", filters={"id": "eq.course", "user_id": "eq.student"}, limit=1)
    meta.assert_not_called()
    db.insert.assert_not_called()


@pytest.mark.anyio
async def test_append_after_last_position_preserves_existing_course(course):
    db, meta = course
    db.select.side_effect = [([{"id": "course"}], None), ([], None), ([{"position": 40}], 35)]
    db.insert.side_effect = lambda table, row: [{"id": "new", **row}]
    result = await append()
    meta.assert_awaited_once_with(VID, include_transcript=False)
    db.insert.assert_awaited_once_with("course_videos", {
        "user_id": USER.id, "enrollment_id": "course", "youtube_video_id": VID,
        "position": 41, "title": "Lecture", "description": "Chapter outline", "duration_sec": 240,
        "thumbnail_url": "thumb", "chapters_json": [{"title": "Motion", "time": 0}],
    })
    assert result["added"] and result["video"]["id"] == "new"
    assert db.select.await_args_list[1].kwargs["filters"] == {**SCOPE, "youtube_video_id": f"eq.{VID}"}
    assert db.select.await_args_list[2].kwargs["filters"] == SCOPE


@pytest.mark.anyio
@pytest.mark.parametrize("race", [False, True])
async def test_repeated_link_returns_existing_progress(course, race):
    db, meta = course
    original = {"youtube_video_id": VID, "completed": True, "watched_sec": 208}
    reads = [([{"id": "course"}], None)]
    if race:
        reads.extend([([], None), ([], 0)])
        db.insert.side_effect = httpx.HTTPStatusError(
            "Conflict", request=httpx.Request("POST", "https://example.org"), response=httpx.Response(409),
        )
    db.select.side_effect = [*reads, ([original], None)]
    assert await append() == {"added": False, "video": original}
    assert db.insert.await_count == int(race)
    assert meta.await_count == int(race)


@pytest.mark.anyio
async def test_unavailable_video_is_not_saved_as_a_placeholder(course):
    db, meta = course
    db.select.side_effect = [([{"id": "course"}], None), ([], None)]
    meta.return_value = {"title": "YouTube Lecture", "metadataAvailable": False}
    with pytest.raises(HTTPException) as exc:
        await append()
    assert exc.value.status_code == 422
    db.insert.assert_not_called()
