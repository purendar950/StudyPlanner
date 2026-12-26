import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

from app.routers import courses

BASE = {"question": "2 + 3?", "options": ["4", "5", "6", "7"], "correctAnswer": 1}


@pytest.mark.parametrize("value", [None, -1, 4, True, 2.5, "bad", "0.0"])
def test_invalid_key_is_not_guessed(value):
    assert not courses._extract_json_array(json.dumps([{**BASE, "correctAnswer": value}]))


def test_invalid_choices_do_not_shift_the_answer_or_consume_quota():
    rows = [
        {"question": "Blank key", "options": BASE["options"]},
        {**BASE, "options": ["", "5", "6"]},
        {**BASE, "options": ["5", "5"]},
        {**BASE, "correctAnswer": "1", "timeStr": "unavailable"},
    ]
    assert courses._extract_json_array(json.dumps(rows), max_items=1) == [{**BASE, "explanation": ""}]


@pytest.fixture
def practice(monkeypatch):
    lecture = "[00:00] Intro\n[01:00] Speed\nMore speed\n[01:30] Example\n[02:00] Next"
    monkeypatch.setattr(courses, "enforce_rate_limit", AsyncMock())
    monkeypatch.setattr(courses.youtube_course, "fetch_video_metadata", AsyncMock(return_value={"transcriptFull": lecture}))
    mock = AsyncMock(return_value={"reply": json.dumps([
        {**BASE, "timeStr": "01:00"}, {**BASE, "question": "Another", "timeStr": "00:00"},
    ])})
    monkeypatch.setattr(courses, "ai_chat", mock)
    return mock


async def run_quiz(**kwargs):
    return await courses.generate_course_quiz(
        courses.CourseQuizReq(videoId="example", **kwargs), SimpleNamespace(is_paid=True, id="user")
    )


@pytest.mark.anyio
@pytest.mark.parametrize("mode", ["concept", "solved"])
async def test_chapter_is_bounded_and_timestamps_are_real(mode, practice):
    result = await run_quiz(mode=mode, chapterStartSec=60, chapterEndSec=120, activeChapter="Speed", count=15)
    prompt = practice.await_args.args[0].messages[-1].content
    assert "More speed" in prompt and "Intro" not in prompt and "[02:00] Next" not in prompt
    assert result["questions"][0]["time"] == 60
    assert "time" not in result["questions"][1]
    if mode == "concept":
        assert "Generate 15" in prompt


@pytest.mark.anyio
async def test_no_captions_yields_identified_ai_practice_without_timestamps(practice):
    courses.youtube_course.fetch_video_metadata.return_value = {}
    result = await run_quiz(mode="solved", count=5)
    assert result["mode"] == "concept" and result["transcriptUnavailable"]
    assert all("time" not in row for row in result["questions"])
    assert "Generate 5" in practice.await_args.args[0].messages[-1].content
    with pytest.raises(HTTPException):
        await run_quiz(mode="solved", chunkIndex=2)
    practice.assert_awaited_once()


@pytest.mark.anyio
async def test_invalid_range_and_free_account_do_not_run_generation(practice):
    with pytest.raises(HTTPException) as exc:
        await run_quiz(chapterStartSec=100, chapterEndSec=90)
    assert exc.value.status_code == 422
    with pytest.raises(HTTPException) as exc:
        await courses.generate_course_quiz(courses.CourseQuizReq(videoId="example"), SimpleNamespace(is_paid=False))
    assert exc.value.status_code == 403
    practice.assert_not_called()


@pytest.mark.anyio
async def test_review_uses_quiz_context_instead_of_unrelated_playback(practice):
    req = courses.CourseChatReq(videoId="example", videoDescription="unrelated", quizReview=True,
                                 messages=[{"role": "user", "content": "I chose 4"}])
    prompt = await courses._build_course_chat_request(req)
    assert "unrelated" not in prompt.messages[0].content
    assert "selected answer" in prompt.messages[0].content
    courses.youtube_course.fetch_video_metadata.assert_not_called()
