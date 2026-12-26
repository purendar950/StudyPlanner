from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

from app.routers import courses
from app.services import note_research

user = SimpleNamespace(id="student", is_paid=True)
question = {"question": {"en": "What is simple interest?"}, "option_1": "A", "option_2": "B", "answer": "1"}
paper = {"sections": {"locked": [["1", "locked"]], "open": {"questions": [["2", "ok"], ["3", "missing"]]}},
         "questions": dict.fromkeys(["ok", "locked", "missing", "unrelated"], question),
         "locations": {"ok": "a", "missing": "a", "locked": "b", "unrelated": "c"},
         "pack_keys": ["a"]}


@pytest.mark.anyio
@pytest.mark.parametrize("indexed", [True, False])
async def test_lecture_questions_respect_membership_and_corrected_answers(monkeypatch, indexed):
    async def check_access(tid, doc, person, name):
        if name == "locked":
            raise HTTPException(402)
    monkeypatch.setattr(courses, "enforce_rate_limit", AsyncMock())
    monkeypatch.setattr(courses, "enforce_effective_quiz_access", check_access)
    monkeypatch.setattr(courses, "_get_catalog_index", AsyncMock(return_value=[
        {"test_id": "test", "title": "Simple interest", "is_paid": False},
    ]))
    monkeypatch.setattr(courses.pyq_index, "matching_papers", AsyncMock(return_value={"test"} if indexed else None))
    monkeypatch.setattr(courses.pyq_index, "indexed_papers", AsyncMock(return_value={"test": paper}))
    monkeypatch.setattr(courses, "_load_manifest_for_quiz", AsyncMock(return_value=(paper, None)))
    monkeypatch.setattr(courses, "load_overrides", AsyncMock(return_value={"ok": {"patch": {"answer": "2"}}}))
    read = AsyncMock(return_value={**paper["questions"], "missing": {**question, "answer": ""}})
    monkeypatch.setattr(courses.b2_storage, "get_json", read)
    result = await courses.find_course_pyqs(courses.CoursePyqReq(topicQuery="simple interest"), user)
    assert [(row["quid"], row["answer"]) for row in result["items"]] == [("ok", "2")]
    read.assert_awaited_once_with("private", "a")
    assert courses._load_manifest_for_quiz.await_count == int(not indexed)


@pytest.mark.anyio
async def test_lecture_questions_require_pass():
    with pytest.raises(HTTPException) as exc:
        await courses.find_course_pyqs(courses.CoursePyqReq(topicQuery="profit"), SimpleNamespace(is_paid=False))
    assert exc.value.status_code == 403


@pytest.mark.anyio
async def test_web_references_follow_lookup_results(monkeypatch):
    link = "https://example.org/reference?a=1&b=2"
    monkeypatch.setattr(note_research.keenable, "search_web", AsyncMock(return_value=[
        {"url": url, "title": "Maths", "snippet": "A formula"} for url in (link, "javascript:alert(1)", link)
    ]))
    sources = []
    await note_research.note_web_context("Maths", "01:13", "formulas", True, sources=sources)
    assert sources == [link]
    sample = '<section class="sp-note-section"><span class="sp-note-ref">fake</span><p>lesson</p></section>'
    html = courses.sanitize_note_html(courses._attach_note_sources(sample, sources))
    assert html.count("sp-note-ref") == 1 and "a=1&amp;b=2" in html
    assert "example.org" not in courses._note_html_to_text(html, 500)


def test_long_notes_are_not_silently_truncated():
    body = '<p class="sp-note-personal">' + "z" * 210_000 + "</p>"
    assert courses.sanitize_note_html(body) == body
    with pytest.raises(HTTPException) as exc:
        courses.sanitize_note_html("z" * 500_001)
    assert exc.value.status_code == 413


@pytest.mark.anyio
async def test_selection_isolated_from_other_lecture_material(monkeypatch):
    fetch = AsyncMock()
    monkeypatch.setattr(courses.youtube_course, "fetch_video_metadata", fetch)
    body = courses.CourseChatReq(videoId="abc", mode="notes", videoDescription="Other course details",
                                 videoTitle="Other lecture", activeChapter="Other chapter",
                                 messages=[{"role": "user", "content": "Previous question"},
                                           {"role": "user", "content": "Selected words"}])
    req = await courses._build_course_chat_request(body)
    fetch.assert_not_called()
    assert len(req.messages) == 2
    assert "Other" not in req.messages[0].content
    assert req.messages[-1].content == "Selected words"
    body.imageDataUrl = "bad"
    with pytest.raises(HTTPException) as exc:
        await courses._build_course_chat_request(body)
    assert exc.value.status_code == 400
