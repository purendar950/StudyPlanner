"""Finder integration with the real filtering, policy and mock assembly paths."""
from unittest.mock import AsyncMock

from fastapi import HTTPException
import pytest

from app.core.security import AuthUser
from app.routers import builder
from app.services import catalog_policy


@pytest.fixture
def fixture_bank(monkeypatch):
    # Catalogue metadata alone does not determine whether an individual paper is paid.
    rows = [
        {"test_id": tid, "title": tid, "exam": "cgl", "year": "2025", "kind": "full",
         "topic_l": "", "topic": "", "is_paid": False, "pkg": "ssc", "qs": 2}
        for tid in ("first", "second")
    ]

    async def manifest(tid, user_id):
        return {"meta": {"id": tid, "type": "free"}, "pack_keys": ["qb/one.json"],
                "sections": {"Maths": [["1", tid + "1"], ["2", tid + "2"]]}}, None

    pack = {tid + str(i): {
        "question": {"en": f"A train crosses a platform in {time} seconds."},
        "answer": "1", "solution_text": {"en": "hidden"},
    } for tid, times in [("first", [10, 20]), ("second", [30, 40])] for i, time in enumerate(times, 1)}
    monkeypatch.setattr(builder, "FIND_BATCH", 1)
    monkeypatch.setattr(builder, "enforce_rate_limit", AsyncMock())
    monkeypatch.setattr(builder, "_get_catalog_index", AsyncMock(return_value=rows))
    monkeypatch.setattr(builder, "_load_manifest_for_quiz", manifest)
    monkeypatch.setattr(builder.b2_storage, "get_json", AsyncMock(return_value=pack))
    monkeypatch.setattr(builder, "_PACK_META_CACHE", {})
    monkeypatch.setattr(catalog_policy, "get_catalog_access_index", AsyncMock(return_value={
        "first": ("free", ["ssc"]), "second": ("paid", ["ssc"]),
    }))
    monkeypatch.setattr(builder.db, "select", AsyncMock(return_value=([], 0)))
    monkeypatch.setattr(builder.db, "insert", AsyncMock())
    monkeypatch.setattr(builder, "_builder_hmac_key", lambda: b"fixture")
    return AuthUser(id="fixture", username="", full_name="", email="", role="student",
                    is_paid=False, passes=[], active_pkgs=set())


@pytest.mark.anyio
async def test_search_and_save_only_selected_matches(fixture_bank):
    req = builder.FindQuestionsReq(query="Find train crossing platform questions in SSC CGL 2025")
    found = await builder.find_questions(req, fixture_bank)
    page = found["report"]["search"]
    assert page["years"] == ["2025"] and page["exams"] == ["cgl"]
    assert page["nextOffset"] == 1
    hits = found["quiz"]["sections"]["Matches"]
    assert len(hits) == 2 and hits[0]["sourceYear"] == "2025"
    assert all(not q["answer"] and not q["solution_text"]["en"] for q in hits)
    save = builder.SaveCustomMockReq(title="Trains", manifest=found["manifest"], selectedIds=[hits[1]["id"]])
    await builder.save_custom_mock(save, fixture_bank)
    saved = builder.db.insert.await_args.args[1]
    assert saved["total_questions"] == saved["manifest"]["meta"]["total_questions"] == 1
    assert saved["manifest"]["sections"]["Matches"][0][1] == hits[1]["quid"]
    save.selectedIds = ["not-in-this-result"]
    with pytest.raises(HTTPException) as exc:
        await builder.save_custom_mock(save, fixture_bank)
    assert exc.value.status_code == 400


@pytest.mark.anyio
async def test_next_batch_keeps_effective_pass_policy(fixture_bank):
    req = builder.FindQuestionsReq(query="train crosses", mode="exact", offset=1)
    free = await builder.find_questions(req, fixture_bank)
    assert free["quiz"]["sections"]["Matches"] == []
    fixture_bank.is_paid, fixture_bank.active_pkgs = True, {"all"}
    paid = await builder.find_questions(req, fixture_bank)
    assert paid["report"]["search"]["nextOffset"] is None
    assert {q["sourceTitle"] for q in paid["quiz"]["sections"]["Matches"]} == {"second"}
    assert paid["manifest"]["meta"]["type"] == "paid"
    assert paid["manifest"]["meta"]["pkg"] == ["ssc"]
    fixture_bank.active_pkgs = {"rrb"}
    save = builder.SaveCustomMockReq(title="Test", manifest=paid["manifest"])
    with pytest.raises(HTTPException) as exc:
        await builder.save_custom_mock(save, fixture_bank)
    assert exc.value.status_code == 402


@pytest.mark.anyio
async def test_exact_never_broadens_or_substitutes_another_year(fixture_bank):
    req = builder.FindQuestionsReq(query="train passes a platform", mode="exact", concepts=["train crosses"])
    result = await builder.find_questions(req, fixture_bank)
    assert result["report"]["totalMatched"] == 0
    req.query, req.year = "crosses", "2026"
    result = await builder.find_questions(req, fixture_bank)
    assert result["report"]["totalTestsScanned"] == 0
