"""Tests for scoped catalog lookup and add-to-planner scheduling."""
import asyncio
from datetime import date, timedelta
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException
import httpx

from app.routers import planner as planner_router
from app.services import planner_catalog, planner_scope


def _user(is_paid: bool = False, pkgs: set[str] | None = None) -> SimpleNamespace:
    return SimpleNamespace(id="u-1", is_paid=is_paid, active_pkgs=set(pkgs or set()))


FIXTURES = {
    "public/catalog/v2/ssc.json": {
        "board": "ssc",
        "items": [{"id": "cgl", "title": "CGL", "src": "cgl-data.json", "attemptsKey": "cgl"}],
    },
    "public/catalog/v2/cgl-data.json": {
        "id": "cgl",
        "attemptsKey": "cgl",
        "pkg": "ssc",
        "title": "SSC CGL",
        "view": "cards",
        "children": [
            {
                "id": "pyq-mock",
                "title": "PYQ MOCK",
                "view": "cards",
                "children": [
                    {
                        "id": "tier1",
                        "title": "Tier I",
                        "view": "chips",
                        "config": {
                            "sections": [
                                {"id": "REASONING", "name": "Reasoning", "backendName": "REASONING", "qs": 25, "time": "15 Min", "marks": 50},
                                {"id": "MATH", "name": "Maths", "backendName": "MATH", "qs": 25, "time": "15 Min", "marks": 50},
                            ],
                        },
                        "children": [
                            {
                                "id": "2026",
                                "title": "2026",
                                "lists": {
                                    "full_mocks": {
                                        "kind": "full",
                                        "items": [
                                            {"id": "CGL-2026-F1", "title": "CGL 2026 Full 1", "type": "free", "qs": 100, "time": "60 Min", "marks": 200, "pkg": "ssc"},
                                            {"id": "CGL-2026-F2", "title": "CGL 2026 Full 2", "type": "paid", "qs": 100, "time": "60 Min", "marks": 200, "pkg": "ssc"},
                                        ],
                                    }
                                },
                            },
                            {
                                "id": "2025",
                                "title": "2025",
                                "lists": {
                                    "full_mocks": {
                                        "kind": "full",
                                        "items": [
                                            {"id": "CGL-2025-F1", "title": "CGL 2025 Full 1", "type": "paid", "qs": 100, "time": "60 Min", "marks": 200, "pkg": "ssc"},
                                        ],
                                    }
                                },
                            },
                        ],
                    },
                    {
                        "id": "tier2",
                        "title": "Tier II",
                        "view": "chips",
                        "config": {
                            "sections": [
                                {"id": "MATH", "name": "Maths", "backendName": "MATH", "qs": 30, "time": "30 Min", "marks": 60},
                                {"id": "COMPUTER", "name": "Computer", "backendName": "COMPUTER", "qs": 20, "time": "15 Min", "marks": 40},
                            ],
                        },
                        "children": [
                            {
                                "id": "2025",
                                "title": "2025",
                                "lists": {
                                    "full_mocks": {
                                        "kind": "full",
                                        "items": [
                                            {"id": "CGL-T2-2025-F1", "title": "CGL Tier II 2025 Full 1", "type": "free", "qs": 150, "time": "135 Min", "marks": 300, "pkg": "ssc"},
                                        ],
                                    }
                                },
                            },
                        ],
                    },
                ],
            },
            {"id": "chapter-pyq", "title": "CHAPTER WISE PYQ", "src": "tb-hub-cgl.json"},
        ],
    },
    "public/catalog/v2/tb-hub-cgl.json": {
        "id": "chapter-pyq",
        "pkg": "ssc",
        "view": "cards",
        "children": [{"id": "2016", "title": "2016", "src": "tb-cgl-2016.json"}],
    },
    "public/catalog/v2/tb-cgl-2016.json": {
        "pkg": "ssc",
        "view": "cards",
        "unit": "subjects",
        "children": [
            {
                "id": "math",
                "title": "Math",
                "view": "chips",
                "unit": "topics",
                "children": [
                    {
                        "id": "age-problems",
                        "title": "Age Problems",
                        "view": "chips",
                        "children": [
                            {
                                "id": "all-topics",
                                "title": "All Topics",
                                "items": {
                                    "id": "TESTBOOK-SSC-CGL-AGE",
                                    "title": "Age Problems PYQ",
                                    "type": "free",
                                    "parts": [25, 25],
                                    "pkg": "ssc",
                                },
                            }
                        ],
                    }
                ],
            },
            {
                "id": "history",
                "title": "History",
                "unit": "subjects",
                "items": [
                    {"id": "TESTBOOK-SSC-CGL-HIST", "title": "History PYQ", "type": "paid", "pkg": "ssc"},
                ],
            },
        ],
    },
}


def _fake_get_json():
    async def run(key: str, ttl=None):
        full = key if key in FIXTURES else f"public/{key}"
        if full not in FIXTURES:
            raise FileNotFoundError(key)
        return FIXTURES[full]
    return run


def _patched_b2():
    return patch.object(planner_catalog, "get_public_json", side_effect=_fake_get_json())


def _http_409() -> httpx.HTTPStatusError:
    req = httpx.Request("POST", "http://db.local/planner_items")
    return httpx.HTTPStatusError("duplicate", request=req, response=httpx.Response(409, request=req))


class FakeDB:
    """In-memory stand-in for the async Supabase REST helper."""

    def __init__(self, plans=None, items=None):
        self.tables = {
            "planner_plans": [dict(p) for p in (plans or [])],
            "planner_items": [dict(r) for r in (items or [])],
        }
        self._seq = 0
        self.conflict_quiz: set[str] = set()
        self.inserted_batches: list[int] = []

    @staticmethod
    def _match(row: dict, filters: dict | None) -> bool:
        for key, val in (filters or {}).items():
            raw = str(val)
            if raw.startswith("eq.") and str(row.get(key)) != raw[3:]:
                return False
        return True

    async def select(self, table, select="*", filters=None, order=None, limit=None, offset=None, count_exact=False):
        rows = [dict(r) for r in self.tables.get(table, []) if self._match(r, filters)]
        if limit is not None:
            rows = rows[: int(limit)]
        return rows, None

    async def insert(self, table, payload, upsert=False, ignore_duplicates=False, on_conflict=None):
        rows = payload if isinstance(payload, list) else [payload]
        if table == "planner_items":
            self.inserted_batches.append(len(rows))
            cols = ("plan_id", "quiz_id", "section", "scheduled_date")
            seen = {tuple(rec.get(k, "") for k in cols) for rec in self.tables["planner_items"]}
            accepted = []
            for row in rows:
                key = tuple(row.get(k, "") for k in cols)
                if key in seen or row["quiz_id"] in self.conflict_quiz:
                    if ignore_duplicates and on_conflict == ",".join(cols):
                        continue
                    raise _http_409()
                seen.add(key)
                accepted.append(row)
            rows = accepted
        out = []
        for row in rows:
            self._seq += 1
            rec = {"id": f"{table[:2]}-{self._seq}", **row}
            self.tables.setdefault(table, []).append(rec)
            out.append(dict(rec))
        return out

    async def update(self, table, filters, payload):
        changed = []
        for row in self.tables.get(table, []):
            if self._match(row, filters):
                row.update(payload)
                changed.append(dict(row))
        return changed


class PlannerScopeServiceTests(unittest.TestCase):
    def test_folder_scope_builds_types_from_children_and_config(self):
        async def run():
            with _patched_b2():
                scope = await planner_scope.load_scope("cgl", "ssc", ["pyq-mock", "tier1"])
                payload = planner_scope.scope_payload(scope, exam="cgl", board="ssc", user=_user())
            info = payload["scope"]
            self.assertEqual(info["path"], "pyq-mock/tier1")
            self.assertEqual(info["title"], "Tier I")
            self.assertEqual(info["parentTitle"], "PYQ MOCK")
            self.assertFalse(info["isSeries"])
            self.assertTrue(info["hasSeriesChildren"])
            self.assertEqual(info["mocks"], 9)
            self.assertEqual(info["unlocked"], 3)
            types = {t["key"]: t for t in payload["types"]}
            self.assertEqual(list(types), ["full", "sectional:REASONING", "sectional:MATH"])
            self.assertEqual(types["full"]["count"], 3)
            self.assertEqual(types["full"]["available"], 3)
            self.assertEqual(types["full"]["unlocked"], 1)
            self.assertEqual(types["full"]["label"], "Full mocks")
            self.assertEqual(types["sectional:MATH"]["label"], "Maths")
            self.assertEqual(types["sectional:MATH"]["qs"], 25)
            self.assertEqual(types["sectional:MATH"]["time"], "15 Min")
            self.assertEqual(types["sectional:MATH"]["marks"], 50)
            self.assertEqual(types["sectional:MATH"]["count"], 3)
            self.assertEqual(types["sectional:MATH"]["section"], "MATH")
        asyncio.run(run())

    def test_series_scope_inherits_parent_sections_and_own_overrides(self):
        async def run():
            with _patched_b2():
                series = await planner_scope.load_scope("cgl", "ssc", ["pyq-mock", "tier1", "2026"])
                payload = planner_scope.scope_payload(series, exam="cgl", board="ssc", user=_user())
                tier2 = await planner_scope.load_scope("cgl", "ssc", ["pyq-mock", "tier2"])
                payload2 = planner_scope.scope_payload(tier2, exam="cgl", board="ssc", user=_user())
            self.assertTrue(payload["scope"]["isSeries"])
            self.assertFalse(payload["scope"]["hasSeriesChildren"])
            self.assertEqual(payload["scope"]["parentTitle"], "Tier I")
            types = {t["key"]: t for t in payload["types"]}
            self.assertEqual(types["full"]["count"], 2)
            self.assertEqual(types["full"]["unlocked"], 1)
            self.assertIn("sectional:REASONING", types)
            self.assertNotIn("sectional:COMPUTER", types)
            self.assertEqual(types["sectional:MATH"]["next"][0]["title"], "CGL 2026 Full 1 — Maths")
            self.assertFalse(types["sectional:MATH"]["next"][0]["locked"])
            self.assertEqual(types["sectional:MATH"]["next"][1]["title"], "CGL 2026 Full 2 — Maths")
            self.assertTrue(types["sectional:MATH"]["next"][1]["locked"])
            types2 = {t["key"]: t for t in payload2["types"]}
            self.assertEqual(list(types2), ["full", "sectional:MATH", "sectional:COMPUTER"])
            self.assertEqual(types2["sectional:MATH"]["qs"], 30)
            self.assertEqual(types2["sectional:MATH"]["time"], "30 Min")
            self.assertEqual(types2["sectional:COMPUTER"]["qs"], 20)
        asyncio.run(run())

    def test_paid_entries_locked_not_hidden_and_paid_user_unlocks(self):
        async def run():
            paid = _user(is_paid=True)
            with _patched_b2():
                scope = await planner_scope.load_scope("cgl", "ssc", ["pyq-mock", "tier1"])
                payload = planner_scope.scope_payload(scope, exam="cgl", board="ssc", user=paid)
            types = {t["key"]: t for t in payload["types"]}
            self.assertEqual(types["full"]["locked"], 0)
            self.assertEqual(types["full"]["unlocked"], 3)
            self.assertEqual(types["sectional:MATH"]["locked"], 0)
        asyncio.run(run())

    def test_existing_rows_mark_available_and_pick_skips_them(self):
        async def run():
            existing_rows = [
                {"quiz_id": "CGL-2026-F1", "section": "", "catalog_path": "cgl/pyq-mock/tier1/2026"},
                {"quiz_id": "CGL-2026-F2", "section": "MATH", "catalog_path": "cgl/pyq-mock/tier1/2026"},
            ]
            existing = planner_scope.existing_index(existing_rows)
            with _patched_b2():
                scope = await planner_scope.load_scope("cgl", "ssc", ["pyq-mock", "tier1", "2026"])
                payload = planner_scope.scope_payload(
                    scope, exam="cgl", board="ssc", user=_user(), existing=existing
                )
                entries = planner_scope.collect_entries(scope)
            types = {t["key"]: t for t in payload["types"]}
            self.assertEqual(types["full"]["available"], 1)
            self.assertEqual(types["full"]["scheduled"], 1)
            self.assertEqual(types["full"]["next"], [{"title": "CGL 2026 Full 2", "locked": True}])
            self.assertEqual(types["sectional:MATH"]["available"], 1)
            self.assertEqual(types["sectional:MATH"]["scheduled"], 1)
            # Full and sectional share a quiz id but must not block each other.
            self.assertEqual(types["sectional:REASONING"]["available"], 2)
            picked_full = planner_scope.pick_entries(entries, kind="full", existing=existing, count=3)
            self.assertEqual([e["id"] for e in picked_full], ["CGL-2026-F2"])
            picked_math = planner_scope.pick_entries(
                entries, kind="sectional", section="MATH", existing=existing, count=5
            )
            self.assertEqual([e["title"] for e in picked_math], ["CGL 2026 Full 1 — Maths"])
        asyncio.run(run())

    def test_chapter_tree_parts_and_practice_run_mode(self):
        async def run():
            with _patched_b2():
                scope = await planner_scope.load_scope("cgl", "ssc", ["chapter-pyq", "2016"])
                entries = planner_scope.collect_entries(scope)
                payload = planner_scope.scope_payload(scope, exam="cgl", board="ssc", user=_user())
            topic_parts = [e for e in entries if e["kind"] == "topic"]
            chapters = [e for e in entries if e["kind"] == "chapter"]
            self.assertEqual([e["section"] for e in topic_parts], ["PART-1", "PART-2"])
            self.assertEqual(len({e["id"] for e in topic_parts}), 1)
            self.assertTrue(all(e["run"] == "practice" for e in topic_parts))
            self.assertEqual(len(chapters), 1)
            self.assertEqual(chapters[0]["id"], "TESTBOOK-SSC-CGL-HIST")
            self.assertTrue(chapters[0]["locked"])
            types = {t["key"]: t for t in payload["types"]}
            self.assertEqual(types["topic"]["count"], 2)
            self.assertEqual(types["chapter"]["count"], 1)
            rows = planner_scope.build_item_rows(
                plan_id="pl-1",
                user_id="u-1",
                scheduled=[("2026-12-20", topic_parts[0]), ("2026-12-20", chapters[0])],
                run_mode="cbt",
            )
            self.assertIn("run=practice", rows[0]["test_url"])
            self.assertIn("section=PART-1", rows[0]["test_url"])
            self.assertEqual(rows[0]["mock_kind"], "topic")
            self.assertEqual(rows[0]["duration_min"], 15)
            self.assertEqual(rows[1]["mock_kind"], "chapter")
        asyncio.run(run())

    def test_topic_folder_and_topic_leaf_scopes(self):
        async def run():
            with _patched_b2():
                folder = await planner_scope.load_scope(
                    "cgl", "ssc", ["chapter-pyq", "2016", "math"]
                )
                folder_payload = planner_scope.scope_payload(
                    folder, exam="cgl", board="ssc", user=_user()
                )
                leaf = await planner_scope.load_scope(
                    "cgl", "ssc", ["chapter-pyq", "2016", "math", "age-problems"]
                )
                leaf_payload = planner_scope.scope_payload(
                    leaf, exam="cgl", board="ssc", user=_user()
                )
                self.assertEqual(folder.title, "Math")
                self.assertEqual(folder_payload["scope"]["path"], "chapter-pyq/2016/math")
                self.assertEqual(folder_payload["scope"]["parentTitle"], "2016")
                self.assertFalse(folder_payload["scope"]["isSeries"])
                self.assertEqual(folder_payload["scope"]["mocks"], 2)
                folder_types = {t["key"]: t for t in folder_payload["types"]}
                self.assertEqual(list(folder_types), ["topic"])
                self.assertEqual(folder_types["topic"]["kind"], "topic")
                self.assertEqual(folder_types["topic"]["label"], "Topic-wise")
                self.assertEqual(folder_types["topic"]["count"], 2)
                self.assertEqual(folder_types["topic"]["next"][0]["title"], "Age Problems PYQ")

                self.assertEqual(leaf.title, "Age Problems")
                self.assertEqual(leaf_payload["scope"]["path"], "chapter-pyq/2016/math/age-problems")
                self.assertEqual(leaf_payload["scope"]["parentTitle"], "Math")
                self.assertEqual(leaf_payload["scope"]["mocks"], 2)
                self.assertEqual(
                    {t["key"]: t["count"] for t in leaf_payload["types"]}, {"topic": 2}
                )
        asyncio.run(run())

    def test_build_item_rows_sectional_uses_section_duration_and_cbt(self):
        async def run():
            with _patched_b2():
                scope = await planner_scope.load_scope("cgl", "ssc", ["pyq-mock", "tier1", "2026"])
                entries = planner_scope.collect_entries(scope)
            math = [e for e in entries if e["kind"] == "sectional" and e["section"] == "MATH"]
            rows = planner_scope.build_item_rows(
                plan_id="pl-1", user_id="u-1", scheduled=[("2026-12-20", math[0])], run_mode="cbt"
            )
            self.assertEqual(rows[0]["duration_min"], 15)
            self.assertEqual(rows[0]["section"], "MATH")
            self.assertEqual(rows[0]["mock_kind"], "sectional")
            self.assertIn("run=cbt", rows[0]["test_url"])
            self.assertIn("section=MATH", rows[0]["test_url"])
            self.assertEqual(rows[0]["status"], "todo")
            self.assertEqual(rows[0]["source"], "test")
        asyncio.run(run())

    def test_schedule_dates_and_parse_minutes(self):
        start = date(2026, 12, 20)
        self.assertEqual(
            planner_scope.schedule_dates(start, 5, 2),
            ["2026-12-20", "2026-12-20", "2026-12-21", "2026-12-21", "2026-12-22"],
        )
        self.assertEqual(planner_scope.schedule_dates(start, 3, 99), ["2026-12-20"] * 3)
        self.assertEqual(planner_scope.schedule_dates(start, 0, 1), [])
        self.assertEqual(
            [planner_scope.parse_minutes(x) for x in ("60 Min", "1 hr", "1.5 hours", "90", "", None, "45 minutes")],
            [60, 60, 90, 90, None, None, 45],
        )

    def test_missing_catalog_path_raises(self):
        async def run():
            with _patched_b2():
                with self.assertRaises(planner_scope.ScopeNotFound):
                    await planner_scope.load_scope("cgl", "ssc", ["pyq-mock", "nope"])
                with self.assertRaises(planner_scope.ScopeNotFound):
                    await planner_scope.load_scope("unknown-exam", "ssc", [])
        asyncio.run(run())


class PlannerCatalogScopeEndpointTests(unittest.TestCase):
    def test_get_catalog_scope_endpoint_returns_payload(self):
        async def run():
            fake_db = FakeDB(items=[{"user_id": "u-1", "quiz_id": "CGL-2026-F1", "section": "", "catalog_path": "x"}])
            with _patched_b2(), \
                 patch.object(planner_router, "enforce_rate_limit", new=AsyncMock()), \
                 patch.object(planner_router, "db", fake_db):
                result = await planner_router.get_catalog_scope(
                    exam="cgl", board="ssc", path="pyq-mock/tier1/2026", user=_user()
                )
            self.assertEqual(result["scope"]["path"], "pyq-mock/tier1/2026")
            self.assertTrue(result["scope"]["isSeries"])
            types = {t["key"]: t for t in result["types"]}
            self.assertEqual(types["full"]["available"], 1)
            self.assertEqual(types["full"]["next"][0]["title"], "CGL 2026 Full 2")
        asyncio.run(run())

    def test_get_catalog_scope_validation_and_404(self):
        async def run():
            with patch.object(planner_router, "enforce_rate_limit", new=AsyncMock()):
                with self.assertRaises(HTTPException) as ctx:
                    await planner_router.get_catalog_scope(exam="", board="ssc", path="", user=None)
                self.assertEqual(ctx.exception.status_code, 400)
            with _patched_b2(), patch.object(planner_router, "enforce_rate_limit", new=AsyncMock()):
                with self.assertRaises(HTTPException) as ctx:
                    await planner_router.get_catalog_scope(
                        exam="cgl", board="ssc", path="pyq-mock/nope", user=None
                    )
                self.assertEqual(ctx.exception.status_code, 404)
        asyncio.run(run())


class AddMocksEndpointTests(unittest.TestCase):
    def _call(self, fake_db, body, user=None):
        async def run():
            with _patched_b2(), \
                 patch.object(planner_router, "enforce_rate_limit", new=AsyncMock()), \
                 patch.object(planner_router, "db", fake_db):
                return await planner_router.add_mocks(body, user=user or _user())
        return run()

    def _plan(self):
        return {"id": "pl-1", "user_id": "u-1", "title": "My Study Plan", "exam": "cgl", "board": "ssc"}

    def test_add_mocks_schedules_rows_and_appends_pi(self):
        future = (date.today() + timedelta(days=3)).isoformat()
        fake_db = FakeDB(plans=[self._plan()])
        body = planner_router.AddMocksReq(
            planId="pl-1", exam="cgl", board="ssc", path="pyq-mock/tier1/2026",
            kind="full", count=2, startDate=future, perDay=2, runMode="cbt",
        )
        result = asyncio.run(self._call(fake_db, body))
        self.assertEqual(result["requested"], 2)
        self.assertEqual(result["scheduled"], 2)
        self.assertEqual(result["available"], 2)
        self.assertEqual(result["skipped"], [])
        self.assertEqual([r["quiz_id"] for r in result["items"]], ["CGL-2026-F1", "CGL-2026-F2"])
        for item in result["items"]:
            self.assertEqual(item["date"], future)
            self.assertEqual(item["duration"], "60m")
            self.assertEqual(item["mock_kind"], "full")
            self.assertIn("pi=" + item["id"], item["test_url"])
            self.assertIn("run=cbt", item["test_url"])
        stored = fake_db.tables["planner_items"]
        self.assertEqual(len(stored), 2)
        self.assertEqual(stored[0]["scheduled_date"], future)
        self.assertEqual(stored[0]["status"], "todo")
        self.assertEqual(stored[0]["source"], "test")
        self.assertEqual(stored[0]["user_id"], "u-1")
        # Free user can still schedule the paid mock; attempts remain gated elsewhere.
        self.assertEqual(stored[1]["quiz_id"], "CGL-2026-F2")
        self.assertEqual(fake_db.inserted_batches, [2])

    def test_add_mocks_sectional_spreads_per_day_and_skips_existing(self):
        future = (date.today() + timedelta(days=5)).isoformat()
        fake_db = FakeDB(plans=[self._plan()])
        body = planner_router.AddMocksReq(
            planId="pl-1", exam="cgl", board="ssc", path="pyq-mock/tier1",
            kind="sectional", section="MATH", count=3, startDate=future, perDay=2,
        )
        result = asyncio.run(self._call(fake_db, body))
        self.assertEqual(result["scheduled"], 3)
        self.assertEqual([r["section"] for r in result["items"]], ["MATH", "MATH", "MATH"])
        self.assertEqual([r["duration"] for r in result["items"]], ["15m", "15m", "15m"])
        next_day = (date.today() + timedelta(days=6)).isoformat()
        self.assertEqual([r["date"] for r in result["items"]], [future, future, next_day])
        self.assertTrue(all("section=MATH" in r["test_url"] for r in result["items"]))

        again = asyncio.run(self._call(fake_db, body))
        # All three MATH sectionals in tier1 were now scheduled; nothing is left.
        self.assertEqual(again["scheduled"], 0)
        self.assertEqual(again["items"], [])
        self.assertEqual(again["available"], 0)
        self.assertEqual(fake_db.inserted_batches, [3])

    def test_add_mocks_topic_scope_schedules_practice_parts(self):
        future = (date.today() + timedelta(days=2)).isoformat()
        fake_db = FakeDB(plans=[self._plan()])
        body = planner_router.AddMocksReq(
            planId="pl-1", exam="cgl", board="ssc",
            path="chapter-pyq/2016/math/age-problems",
            kind="topic", count=2, startDate=future, perDay=2, runMode="cbt",
        )
        result = asyncio.run(self._call(fake_db, body))
        self.assertEqual(result["requested"], 2)
        self.assertEqual(result["scheduled"], 2)
        self.assertEqual([r["section"] for r in result["items"]], ["PART-1", "PART-2"])
        self.assertTrue(all(r["mock_kind"] == "topic" for r in result["items"]))
        self.assertTrue(all("run=practice" in r["test_url"] for r in result["items"]))
        self.assertTrue(all(r["date"] == future for r in result["items"]))
        stored = fake_db.tables["planner_items"]
        self.assertEqual(len(stored), 2)
        self.assertEqual([r["mock_kind"] for r in stored], ["topic", "topic"])

    def test_add_mocks_clamps_past_start_date_to_today(self):
        fake_db = FakeDB(plans=[self._plan()])
        body = planner_router.AddMocksReq(
            planId="pl-1", exam="cgl", board="ssc", path="pyq-mock/tier1/2026",
            kind="full", count=1, startDate="2020-01-01",
        )
        result = asyncio.run(self._call(fake_db, body))
        self.assertEqual(result["items"][0]["date"], planner_router.planner_schedule.today_ist().isoformat())

    def test_add_mocks_duplicate_conflict_is_skipped(self):
        future = (date.today() + timedelta(days=4)).isoformat()
        fake_db = FakeDB(plans=[self._plan()])
        fake_db.conflict_quiz.add("CGL-2026-F1")
        body = planner_router.AddMocksReq(
            planId="pl-1", exam="cgl", board="ssc", path="pyq-mock/tier1/2026",
            kind="full", count=2, startDate=future,
        )
        result = asyncio.run(self._call(fake_db, body))
        self.assertEqual(result["scheduled"], 1)
        self.assertEqual(result["items"][0]["quiz_id"], "CGL-2026-F2")
        self.assertEqual(len(result["skipped"]), 1)
        self.assertEqual(result["skipped"][0]["reason"], "duplicate on this date")
        self.assertEqual(result["skipped"][0]["id"], "CGL-2026-F1")
        self.assertEqual(fake_db.inserted_batches, [2])

    def test_add_mocks_validates_inputs_and_plan_ownership(self):
        async def run():
            fake_db = FakeDB(plans=[self._plan()])
            with _patched_b2(), patch.object(planner_router, "enforce_rate_limit", new=AsyncMock()), \
                 patch.object(planner_router, "db", fake_db):
                with self.assertRaises(HTTPException) as ctx:
                    await planner_router.add_mocks(
                        planner_router.AddMocksReq(planId="pl-1", exam="cgl", board="ssc", path="pyq-mock/tier1", kind="weird"),
                        user=_user(),
                    )
                self.assertEqual(ctx.exception.status_code, 400)
                with self.assertRaises(HTTPException) as ctx:
                    await planner_router.add_mocks(
                        planner_router.AddMocksReq(planId="pl-1", exam="cgl", board="ssc", path="pyq-mock/tier1", count=201),
                        user=_user(),
                    )
                self.assertEqual(ctx.exception.status_code, 400)
                with self.assertRaises(HTTPException) as ctx:
                    await planner_router.add_mocks(
                        planner_router.AddMocksReq(planId="pl-1", exam="cgl", board="ssc", path="pyq-mock/tier1", startDate="not-a-date"),
                        user=_user(),
                    )
                self.assertEqual(ctx.exception.status_code, 400)
                with self.assertRaises(HTTPException) as ctx:
                    await planner_router.add_mocks(
                        planner_router.AddMocksReq(planId="other-plan", exam="cgl", board="ssc", path="pyq-mock/tier1"),
                        user=_user(),
                    )
                self.assertEqual(ctx.exception.status_code, 404)
                with self.assertRaises(HTTPException) as ctx:
                    await planner_router.add_mocks(
                        planner_router.AddMocksReq(planId="pl-1", exam="cgl", board="ssc", path="pyq-mock/nope"),
                        user=_user(),
                    )
                self.assertEqual(ctx.exception.status_code, 404)
        asyncio.run(run())

    def test_add_mocks_returns_empty_when_everything_scheduled(self):
        future = (date.today() + timedelta(days=2)).isoformat()
        fake_db = FakeDB(plans=[self._plan()])
        body = planner_router.AddMocksReq(
            planId="pl-1", exam="cgl", board="ssc", path="pyq-mock/tier2", kind="full", count=5, startDate=future,
        )
        first = asyncio.run(self._call(fake_db, body))
        self.assertEqual(first["scheduled"], 1)
        self.assertEqual(first["available"], 1)
        second = asyncio.run(self._call(fake_db, body))
        self.assertEqual(second["scheduled"], 0)
        self.assertEqual(second["items"], [])
        self.assertEqual(second["available"], 0)
        self.assertEqual(second["requested"], 5)


if __name__ == "__main__":
    unittest.main()
