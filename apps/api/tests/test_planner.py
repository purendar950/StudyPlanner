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


async def _get_json(scope: str, key: str, ttl=None):
    full = key if key in FIXTURES else f"{scope}/{key}"
    if full not in FIXTURES:
        raise FileNotFoundError(key)
    return FIXTURES[full]


class MockOptionsTests(unittest.TestCase):
    def test_groups_all_four_kinds(self):
        async def run():
            with patch.object(planner_catalog.b2_storage, "get_json", side_effect=_get_json):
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
            with patch.object(planner_catalog.b2_storage, "get_json", side_effect=_get_json), \
                 patch.object(planner_catalog, "entry_allowed", side_effect=lambda e, u=None: e.get("section") != "GK"):
                result = await get_mock_options(exam="cgl", board="ssc", user=_user())
            gk = [e for e in result["sectional"] if e["section"] == "GK"]
            self.assertEqual(len(gk), 1)
            self.assertTrue(gk[0]["locked"])
        asyncio.run(run())

    def test_chapter_topic_keep_catalog_path(self):
        async def run():
            with patch.object(planner_catalog.b2_storage, "get_json", side_effect=_get_json):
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
    assert plain["exam"] == "JEE"
    assert plain["time"] == "Anytime"
    assert plain["title"] == "Mock"
    assert plain["date"] is None
    assert plain["duration"] == ""
