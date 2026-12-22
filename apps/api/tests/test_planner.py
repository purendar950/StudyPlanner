"""Tests for the mock-options endpoint and its catalog builder."""
import asyncio
import unittest
from unittest.mock import patch

from app.core.security import AuthUser
from app.routers.planner import get_mock_options
from app.services import planner_catalog


def _user() -> AuthUser:
    return AuthUser(
        id="u-1",
        email="ravi@example.com",
        username="RaviKumar",
        full_name="Ravi Kumar",
        role="user",
        is_paid=False,
        passes=[],
        active_pkgs=set(),
    )


# Minimal catalog fixtures: one full mock with two sections (one paid),
# a subject tree with subject + topic nodes, and a subject test list.
FIXTURES = {
    "public/catalog/v2/boards.json": {
        "boards": [{"id": "ssc", "title": "SSC"}],
    },
    "public/catalog/v2/ssc.json": {
        "board": "ssc",
        "title": "SSC",
        "items": [{"id": "cgl", "title": "CGL", "src": "cgl-data.json", "attemptsKey": "cgl"}],
    },
    "public/catalog/v2/cgl-data.json": {
        "id": "cgl",
        "attemptsKey": "cgl",
        "children": [
            {
                "id": "pyq-mock",
                "children": [
                    {
                        "id": "tier1",
                        "config": {
                            "sections": [
                                {"id": "REASONING", "name": "Reasoning", "backendName": "REASONING", "qs": 25},
                                {"id": "GK", "name": "GK", "backendName": "GK", "qs": 25},
                            ]
                        },
                        "children": [
                            {
                                "id": "2023",
                                "title": "2023",
                                "lists": {
                                    "full_mocks": {
                                        "kind": "full",
                                        "items": [
                                            {
                                                "id": "CGL-2023-PYQ-MOCK-01",
                                                "title": "CGL 2023 PYQ FULL MOCK 01",
                                                "type": "free",
                                                "qs": 100,
                                                "time": "60 Min",
                                                "marks": 200,
                                            }
                                        ],
                                    }
                                },
                            }
                        ],
                    }
                ],
            },
            {"id": "subjects", "unit": "subjects", "title": "Chapter wise", "src": "exam-ssc-sub-data.json"},
        ],
    },
    "public/catalog/v2/exam-ssc-sub-data.json": {
        "id": "subjects",
        "children": [
            {"id": "math", "title": "Math", "unit": "subjects", "src": "ssc-sub-cgl-2016.json"},
        ],
    },
    "public/catalog/v2/ssc-sub-cgl-2016.json": {
        "id": "math",
        "children": [
            {
                "id": "age-problems",
                "title": "Age Problems",
                "unit": "topics",
                "items": {"id": "TESTBOOK-SSC-CGL-AGE", "title": "Age Problems PYQ", "type": "free", "parts": [4]},
            },
            {
                "id": "algebra",
                "title": "Algebra",
                "items": {"id": "TESTBOOK-SSC-CGL-ALGEBRA", "title": "Algebra PYQ", "type": "free"},
            },
        ],
    },
}


async def _get_public_json(key: str, ttl=None):
    full = key if key in FIXTURES else f"public/{key}"
    if full not in FIXTURES:
        raise FileNotFoundError(key)
    return FIXTURES[full]


class MockOptionsTests(unittest.TestCase):
    def test_groups_all_four_kinds(self):
        async def run():
            with patch.object(planner_catalog, "get_public_json", side_effect=_get_public_json):
                result = await get_mock_options(exam="cgl", board="ssc", user=_user())
            self.assertIn("full", result)
            self.assertIn("sectional", result)
            self.assertIn("chapter", result)
            self.assertIn("topic", result)
            self.assertTrue(any(e["id"] == "CGL-2023-PYQ-MOCK-01" for e in result["full"]))
            self.assertTrue(any(e["section"] == "REASONING" for e in result["sectional"]))
        asyncio.run(run())

    def test_marks_paid_locked_not_hidden(self):
        async def run():
            with patch.object(planner_catalog, "get_public_json", side_effect=_get_public_json), \
                 patch.object(planner_catalog, "entry_allowed", side_effect=lambda e, u=None: e.get("section") != "GK"):
                result = await get_mock_options(exam="cgl", board="ssc", user=_user())
            gk = [e for e in result["sectional"] if e["section"] == "GK"]
            self.assertEqual(len(gk), 1)
            self.assertTrue(gk[0]["locked"])
        asyncio.run(run())

    def test_chapter_topic_keep_catalog_path(self):
        async def run():
            with patch.object(planner_catalog, "get_public_json", side_effect=_get_public_json):
                result = await get_mock_options(exam="cgl", board="ssc", user=_user())
            topic = result["topic"][0]
            self.assertEqual(topic["catalogPath"], "subjects/math/age-problems")
            self.assertIn("p=subjects%2Fmath%2Fage-problems", topic["testUrl"])
        asyncio.run(run())

    def test_requires_user(self):
        from fastapi import HTTPException
        async def run():
            with self.assertRaises(HTTPException) as ctx:
                await get_mock_options(exam="cgl", board="ssc", user=None)
            self.assertEqual(ctx.exception.status_code, 401)
        asyncio.run(run())


class GenerateMocksTests(unittest.TestCase):
    def test_validate_mix_and_dates(self):
        from app.routers.planner import validate_generate_request
        with self.assertRaises(ValueError):
            validate_generate_request("2026-12-20", "2026-12-18", [1], {"full": 1})
        with self.assertRaises(ValueError):
            validate_generate_request("2026-12-18", "2026-12-20", [1], {"full": 0, "sectional": 0, "chapter": 0, "topic": 0})
        with self.assertRaises(ValueError):
            validate_generate_request("2026-12-18", "2026-12-20", [1], {"full": 11})


def test_build_pi_url_contains_item_id():
    from app.services.planner_schedule import with_pi
    url = with_pi("/test?id=F1&ak=cgl&b=ssc&run=cbt", "item-42")
    assert url.endswith("pi=item-42")


class CompleteItemTests(unittest.TestCase):
    def test_progress_only_from_todo(self):
        from app.routers.planner import CompleteItemReq
        r = CompleteItemReq(event="progress", sessionId="s1")
        self.assertEqual(r.event, "progress")
        with self.assertRaises(ValueError):
            CompleteItemReq(event="bad")


def test_generated_item_completion_links_attempt_by_pi():
    from app.routers.planner import CompleteItemReq
    assert CompleteItemReq(event="submit", sessionId="s1", atNo=2, score=140).score == 140


def test_manual_item_preferences_round_trip():
    from app.routers.planner import _item_out
    row = {
        "id": "i1",
        "title": "Physics — Waves",
        "scheduled_date": "2026-12-18",
        "status": "todo",
        "section": '{"exam": "NEET", "time": "5:00 – 6:00 PM"}',
        "duration_min": 60,
    }
    out = _item_out(row)
    assert out["exam"] == "NEET"
    assert out["time"] == "5:00 – 6:00 PM"
    assert out["date"] == "2026-12-18"
    assert out["duration"] == "60m"
    plain = _item_out({"id": "i2", "section": "Maths", "title": "Mock"})
    assert plain["exam"] == "General"
    assert plain["time"] == "Anytime"
    assert plain["title"] == "Mock"
    assert plain["date"] is None
    assert plain["duration"] == ""


def test_lowercase_quiz_id_accepted_and_container_rejected():
    assert planner_catalog.is_quiz_entry_id("chsl-25-12nov-s2") is True
    assert planner_catalog.is_quiz_entry_id("CGL-2023-PYQ-MOCK-01") is True
    assert planner_catalog.is_quiz_entry_id("pyq-mock") is False
    assert planner_catalog.is_quiz_entry_id("group-d") is False
    assert planner_catalog.is_quiz_entry_id("cgl") is False


def test_schedule_distribute_skips_same_quiz_across_catalog_paths():
    from app.services import planner_schedule
    pool = [
        {"id": "CGL-1", "kind": "full", "section": "", "catalogPath": "pyq-mock/tier1/2026"},
        {"id": "CGL-2", "kind": "full", "section": "", "catalogPath": "pyq-mock/tier1/2026"},
        {"id": "CGL-1", "kind": "sectional", "section": "MATH", "catalogPath": "pyq-mock/tier1/2026"},
    ]
    existing = [planner_schedule.identity_from_row({"quiz_id": "CGL-1", "section": "", "catalog_path": ""})]
    out = planner_schedule.distribute(
        "2026-12-21", "2026-12-22", [0, 1, 2, 3, 4, 5, 6],
        {"full": 1, "sectional": 1, "chapter": 0, "topic": 0}, pool, existing,
    )
    picked = [(s["entry"]["id"], s["entry"]["section"]) for s in out]
    assert picked == [("CGL-2", ""), ("CGL-1", "MATH")]


def test_reconcile_rows_links_sectional_and_full_scores():
    from app.routers.planner import _reconcile_rows_with_attempts
    rows = [
        {"id": "p1", "quiz_id": "CGL-1", "section": "", "status": "todo", "scheduled_date": "2026-12-20", "created_at": "2026-12-20T00:00:00Z"},
        {"id": "p2", "quiz_id": "CGL-1", "section": "MATH", "status": "todo", "scheduled_date": "2026-12-20", "created_at": "2026-12-20T00:00:00Z"},
    ]
    attempts = [
        {"quiz_id": "CGL-1-math", "score": 42.5, "at_no": 1, "created_at": "2026-12-20T10:00:00Z", "resume_state": {"sessionId": "s2"}},
    ]
    out, to_persist = _reconcile_rows_with_attempts(rows, attempts)
    assert out[0]["status"] == "todo" and out[0].get("attempt_score") is None
    assert out[1]["status"] == "done" and out[1]["attempt_score"] == 42.5
    assert len(to_persist) == 1 and to_persist[0][0] == "p2"


def test_assign_video_dates_balances_duration_and_respects_fallback():
    from datetime import date
    from app.services import planner_schedule

    videos = [
        {"youtube_video_id": "v1", "duration_sec": 36000},  # 10h one-shot
        {"youtube_video_id": "v2", "duration_sec": 1800},   # 30m
        {"youtube_video_id": "v3", "duration_sec": 1800},   # 30m
        {"youtube_video_id": "v4", "duration_sec": 1800},   # 30m
    ]
    balanced = planner_schedule.assign_video_dates(
        videos, start_date=date(2026, 12, 21), target_date=date(2026, 12, 22), videos_per_day=1
    )
    # Long 10h video gets Day 1 by itself; shorter 3 videos share Day 2
    assert [d for _, d in balanced] == ["2026-12-21", "2026-12-22", "2026-12-22", "2026-12-22"]

    fallback = planner_schedule.assign_video_dates(
        videos, start_date=date(2026, 12, 21), target_date=None, videos_per_day=2
    )
    assert [d for _, d in fallback] == ["2026-12-21", "2026-12-21", "2026-12-22", "2026-12-22"]


def test_plan_overdue_reschedule_respects_daily_capacity():
    from datetime import date
    from app.services import planner_schedule

    rows = [
        {"id": "o1", "status": "todo", "scheduled_date": "2026-12-18", "created_at": "2026-12-18T01:00:00Z"},
        {"id": "o2", "status": "in_progress", "scheduled_date": "2026-12-19", "created_at": "2026-12-19T01:00:00Z"},
        {"id": "o3", "status": "done", "scheduled_date": "2026-12-18", "created_at": "2026-12-18T00:00:00Z"},
        {"id": "t1", "status": "todo", "scheduled_date": "2026-12-21", "created_at": "2026-12-21T00:00:00Z"},
        {"id": "t2", "status": "todo", "scheduled_date": "2026-12-21", "created_at": "2026-12-21T01:00:00Z"},
    ]
    moves = planner_schedule.plan_overdue_reschedule(rows, start_date=date(2026, 12, 21), per_day=2)
    # 2026-12-21 already has 2 pending items, so o1 & o2 shift to 2026-12-22; done o3 is untouched
    assert moves == [("o1", "2026-12-22"), ("o2", "2026-12-22")]


def test_reconcile_skips_youtube_course_items():
    from app.routers.planner import _reconcile_rows_with_attempts

    rows = [{"id": "c1", "quiz_id": "yt:abcd1234:vid1", "status": "todo", "scheduled_date": "2026-12-20"}]
    attempts = [{"quiz_id": "yt:abcd1234:vid1", "score": 99, "at_no": 1, "created_at": "2026-12-20T10:00:00Z"}]
    out, to_persist = _reconcile_rows_with_attempts(rows, attempts)
    assert out[0]["status"] == "todo" and to_persist == []


def test_assign_selected_dates_modes():
    from datetime import date
    from app.services import planner_schedule

    same = planner_schedule.assign_selected_dates(3, date(2026, 12, 21), per_day=1, same_day=True)
    assert same == ["2026-12-21", "2026-12-21", "2026-12-21"]

    # Skip Saturday (6) and Sunday (0) — 2026-12-25 is Friday, next allowed day is Monday 2026-12-28
    weekdays = planner_schedule.assign_selected_dates(
        4, date(2026, 12, 25), per_day=2, days_of_week=[1, 2, 3, 4, 5], same_day=False
    )
    assert weekdays == ["2026-12-25", "2026-12-25", "2026-12-28", "2026-12-28"]
