"""Regression tests for the Dec 2026 code-review fixes (answer leaks, entitlement,
payments, builder pool exhaustion, timezone and falsy-default bugs)."""

from datetime import datetime, timedelta, timezone
from pathlib import Path
import unittest
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException

from app.core.security import AuthUser
from app.core.supabase_db import db
from app.routers import admin as admin_router
from app.routers import billing as billing_router
from app.routers.admin import GrantPassReq, _exams_for_package_id, admin_grant_pass
from app.routers.builder import BlueprintSection, QuizBlueprint, generate_ai_mock
from app.routers.quizzes import CheckQuestionReq, check_single_question
from app.services import answer_access, billing_store, catalog_policy
from app.services.answer_access import manifest_quids
from app.services.attempt_scoring import enforce_quiz_access


def _user(uid: str = "u-1", role: str = "user", is_paid: bool = False, pkgs: list[str] | None = None) -> AuthUser:
    return AuthUser(
        id=uid,
        email=f"{uid}@example.com",
        username=uid,
        full_name=uid,
        role=role,
        is_paid=is_paid,
        passes=[],
        active_pkgs=set(pkgs or []),
    )


FULL_MOCK = {
    "meta": {"id": "mock7", "type": "free"},
    "pack_keys": ["packs/p1.json"],
    "sections": {
        "Reasoning": [["L1", "R1"], ["L2", "R2"]],
        "Maths": {"questions": [["L3", "M1"]]},
        "English": [["L4", "E1"]],
    },
}


class AnswerKeySliceTests(unittest.IsolatedAsyncioTestCase):
    def test_manifest_quids_section_slice(self):
        self.assertEqual(manifest_quids(FULL_MOCK), {"R1", "R2", "M1", "E1"})
        self.assertEqual(manifest_quids(FULL_MOCK, "Reasoning"), {"R1", "R2"})
        self.assertEqual(manifest_quids(FULL_MOCK, "maths"), {"M1"})
        part_man = {"sections": {"PART-1": [["a", "P1"]], "PART-2": [["b", "P2"]]}}
        self.assertEqual(manifest_quids(part_man, "PART-2"), {"P2"})

    async def test_sectional_completion_does_not_unlock_whole_mock(self):
        answer_access.invalidate_answer_access()
        user = _user("u-sec-leak")
        rows = [{"quiz_id": "mock7-reasoning", "status": "completed", "resume_state": {}}]

        async def fake_get_json(bucket, key, **_):
            if key == "tests/mock7.json":
                return FULL_MOCK
            raise FileNotFoundError(key)

        with (
            patch("app.services.answer_access.db.select", AsyncMock(return_value=(rows, None))),
            patch("app.services.answer_access.b2_storage.get_json", AsyncMock(side_effect=fake_get_json)),
        ):
            acc = await answer_access.get_answer_access(user)
        self.assertEqual(acc.earned_quids, {"R1", "R2"})
        self.assertNotIn("M1", acc.earned_quids)
        answer_access.invalidate_answer_access()

    async def test_full_mock_completion_still_unlocks_everything(self):
        answer_access.invalidate_answer_access()
        user = _user("u-full")
        rows = [{"quiz_id": "mock7", "status": "completed", "resume_state": {}}]
        with (
            patch("app.services.answer_access.db.select", AsyncMock(return_value=(rows, None))),
            patch("app.services.answer_access.b2_storage.get_json", AsyncMock(return_value=FULL_MOCK)),
        ):
            acc = await answer_access.get_answer_access(user)
        self.assertEqual(acc.earned_quids, {"R1", "R2", "M1", "E1"})
        answer_access.invalidate_answer_access()


class CbtGuardTests(unittest.IsolatedAsyncioTestCase):
    async def _run_check(self, in_progress_quiz: str, section: str | None):
        user = _user("u-cbt", is_paid=True, pkgs=["all"])
        bank = {"R1": {"answer": "1", "solution_text": {"en": "x", "hi": ""}}}
        seen_filters: list[dict] = []

        async def fake_select(table, select="*", filters=None, **_):
            seen_filters.append(filters or {})
            if table == "attempts" and "in_progress" in str((filters or {}).get("status")):
                qf = str((filters or {}).get("quiz_id"))
                ids = qf[len("in.("):-1].split(",") if qf.startswith("in.(") else [qf[len("eq."):]]
                if in_progress_quiz in ids:
                    return [{"resume_state": {"runMode": "cbt"}}], None
            return [], None

        with (
            patch("app.routers.quizzes._load_manifest_checked", AsyncMock(return_value=("mock7", section, False, FULL_MOCK))),
            patch("app.routers.quizzes.db.select", AsyncMock(side_effect=fake_select)),
            patch("app.routers.quizzes.db.insert", AsyncMock(return_value=[])),
            patch("app.routers.quizzes.enforce_rate_limit", AsyncMock()),
            patch("app.routers.quizzes._load_question_bank", AsyncMock(return_value=bank)),
        ):
            return await check_single_question(
                "mock7", CheckQuestionReq(lid="L1", runMode="practice"), section=section, user=user
            )

    async def test_section_check_blocked_by_full_mock_cbt(self):
        with self.assertRaises(HTTPException) as ctx:
            await self._run_check(in_progress_quiz="mock7", section="Reasoning")
        self.assertEqual(ctx.exception.status_code, 403)

    async def test_parent_check_blocked_by_section_cbt(self):
        with self.assertRaises(HTTPException) as ctx:
            await self._run_check(in_progress_quiz="mock7-maths", section=None)
        self.assertEqual(ctx.exception.status_code, 403)

    async def test_unrelated_cbt_does_not_block(self):
        out = await self._run_check(in_progress_quiz="othermock", section="Reasoning")
        self.assertEqual(out["answer"], "1")


class GrantPassTests(unittest.IsolatedAsyncioTestCase):
    def test_exams_for_package_id(self):
        self.assertEqual(_exams_for_package_id("ssc-monthly"), ["ssc"])
        self.assertEqual(_exams_for_package_id("rrb-ntpc-3m"), ["railway", "rrb"])
        self.assertEqual(_exams_for_package_id("monthly-pro"), [])

    async def _grant(self, package_id: str):
        inserts: list[tuple[str, dict]] = []

        async def fake_insert(table, row, **_):
            inserts.append((table, row))
            return [row]

        with (
            patch.object(admin_router.db, "select", AsyncMock(return_value=([], None))),
            patch.object(admin_router.db, "insert", AsyncMock(side_effect=fake_insert)),
            patch.object(admin_router.db, "update", AsyncMock(return_value=[])),
            patch.object(admin_router, "invalidate_user_cache"),
            patch.object(admin_router, "_log_audit", AsyncMock()),
        ):
            await admin_grant_pass(GrantPassReq(user_id="u-9", package_id=package_id), user=_user("adm", role="admin"))
        return [r["pkg"] for t, r in inserts if t == "package_items"], inserts

    async def test_new_exam_package_maps_only_that_exam(self):
        pkgs, _ = await self._grant("ssc-monthly")
        self.assertEqual(pkgs, ["ssc"])

    async def test_unknown_package_rejected(self):
        with self.assertRaises(HTTPException) as ctx:
            await self._grant("monthly-pro")
        self.assertEqual(ctx.exception.status_code, 400)

    async def test_all_access_still_maps_everything(self):
        pkgs, _ = await self._grant("all-access")
        self.assertIn("all", pkgs)
        self.assertIn("dsssb", pkgs)


class _FakeUpload:
    filename = "proof.png"
    content_type = "image/png"

    async def read(self, size=-1) -> bytes:
        return b"\x89PNG fake"


class BillingFixTests(unittest.IsolatedAsyncioTestCase):
    async def test_proof_upload_failure_records_no_payment(self):
        cfg = billing_store.default_billing_config()
        plan_id = cfg["plans"][0]["id"]
        mock_insert = AsyncMock(return_value=[{"id": "pay-1"}])
        mock_save_orders = AsyncMock()
        with (
            patch.object(billing_router, "enforce_rate_limit", AsyncMock()),
            patch.object(billing_router, "load_billing_config", AsyncMock(return_value=cfg)),
            patch.object(billing_router, "load_orders_index", AsyncMock(return_value={})),
            patch.object(billing_router, "save_orders_index", mock_save_orders),
            patch.object(billing_router, "pg_find_active_utr", AsyncMock(return_value=False)),
            patch.object(billing_router, "ensure_plan_in_supabase", AsyncMock()),
            patch.object(billing_router.db, "insert", mock_insert),
            patch.object(billing_router.b2_storage, "upload_bytes", AsyncMock(side_effect=RuntimeError("B2 down"))),
        ):
            with self.assertRaises(HTTPException) as ctx:
                await billing_router.submit_upi_payment(
                    planId=plan_id, utr="435189023499", couponCode="", note="", file=_FakeUpload(), user=_user("u-pay")
                )
        self.assertEqual(ctx.exception.status_code, 503)
        mock_insert.assert_not_awaited()  # the UTR is not burned; a retry can succeed
        mock_save_orders.assert_not_awaited()

    def test_fallback_qr_path_points_at_web_public(self):
        apps_dir = Path(billing_router.__file__).resolve().parents[3]
        self.assertEqual(apps_dir.name, "apps")
        self.assertTrue((apps_dir / "web" / "public" / "upi-qr.png").is_file())
        src = Path(billing_router.__file__).read_text()
        self.assertNotIn('parents[3] / "apps"', src)

    def test_empty_plan_list_is_respected(self):
        merged = billing_store._merge_config_defaults({"plans": [], "coupons": []})
        self.assertEqual(merged["plans"], [])
        self.assertTrue(billing_store._merge_config_defaults({})["plans"])  # missing key -> defaults


class LiveFromTimezoneTests(unittest.IsolatedAsyncioTestCase):
    def test_naive_live_from_in_future_blocks_without_crashing(self):
        future_naive = (datetime.now(timezone.utc) + timedelta(days=2)).replace(tzinfo=None).isoformat()
        with self.assertRaises(HTTPException) as ctx:
            enforce_quiz_access({"meta": {"live_from": future_naive}}, _user())
        self.assertEqual(ctx.exception.status_code, 403)

    def test_naive_live_from_in_past_allows(self):
        past_naive = (datetime.now(timezone.utc) - timedelta(days=2)).replace(tzinfo=None).isoformat()
        enforce_quiz_access({"meta": {"live_from": past_naive, "type": "free"}}, _user())

    async def test_catalog_policy_naive_live_from(self):
        future_naive = (datetime.now(timezone.utc) + timedelta(days=2)).replace(tzinfo=None).isoformat()
        with self.assertRaises(HTTPException) as ctx:
            await catalog_policy.enforce_effective_quiz_access("x1", {"meta": {"live_from": future_naive}}, _user())
        self.assertEqual(ctx.exception.status_code, 403)


class FalsyDefaultTests(unittest.TestCase):
    def test_free_parts_zero_means_fully_paid(self):
        out: dict = {}
        items = {"id": "SER-1", "parts": [25, 25, 25], "freeParts": 0, "pkg": "ssc"}
        catalog_policy._extract_access_from_items(items, {}, ["ssc"], out, exempt=False)
        self.assertEqual({v[0] for v in out.values()}, {"paid"})

    def test_free_parts_missing_uses_default(self):
        out: dict = {}
        items = {"id": "SER-2", "parts": [25, 25, 25], "pkg": "ssc"}
        catalog_policy._extract_access_from_items(items, {}, ["ssc"], out, exempt=False)
        self.assertEqual(out["ser-2-part-1"][0], "free")
        self.assertEqual(out["ser-2-part-3"][0], "paid")

    def test_mmh_import_keeps_zero_negative_marking(self):
        src = (Path(__file__).resolve().parents[1] / "app" / "routers" / "mmh_import.py").read_text()
        self.assertNotIn('meta.get("negative_score") or 0.5', src)
        self.assertNotIn('meta.get("correct_score") or 2', src)


class InFilterEscapeTests(unittest.TestCase):
    def test_backslash_cannot_break_out_of_quoted_item(self):
        flt = db.in_(['x\\",victim,y'])
        # Backslash is escaped before the quote, so the value stays one quoted item
        self.assertEqual(flt, 'in.("x\\\\\\",victim,y")')
        self.assertEqual(db.in_(["a", "b"]), "in.(a,b)")


class BuilderPoolTests(unittest.IsolatedAsyncioTestCase):
    async def test_unpicked_candidates_remain_for_later_sections(self):
        man = {"meta": {"id": "t1"}, "pack_keys": ["packs/b.json"], "sections": {"Maths": [[f"L{i}", f"Q{i}"] for i in range(6)]}}
        pack = {f"Q{i}": {"subject": "Maths", "question": f"distinct stem number {i}", "options": []} for i in range(6)}
        index = [{"test_id": "t1", "title": "T1", "qs": 6, "kind": "full", "topic": "", "pkg": "ssc", "is_paid": False}]
        bp = QuizBlueprint(
            shuffle=False,
            sections=[BlueprintSection(name="A", count=3), BlueprintSection(name="B", count=3)],
        )
        with (
            patch("app.routers.builder.enforce_rate_limit", AsyncMock()),
            patch("app.routers.builder._get_catalog_index", AsyncMock(return_value=index)),
            patch("app.routers.builder._score_candidate_entry", return_value=100),
            patch("app.routers.builder._user_has_entry_access", return_value=True),
            patch("app.routers.builder._load_manifest_for_quiz", AsyncMock(return_value=(man, None))),
            patch("app.routers.builder.b2_storage.get_json", AsyncMock(return_value=pack)),
            patch("app.routers.builder.enforce_effective_quiz_access", AsyncMock(return_value=("free", []))),
            patch("app.routers.builder._question_matches_section", return_value="all"),
        ):
            res = await generate_ai_mock(bp, user=_user("u-b"))
        secs = res["manifest"]["sections"] if "manifest" in res else res["sections"]
        a, b = secs["A"], secs["B"]
        a_items = a if isinstance(a, list) else a.get("questions", [])
        b_items = b if isinstance(b, list) else b.get("questions", [])
        self.assertEqual(len(a_items), 3)
        self.assertEqual(len(b_items), 3)


if __name__ == "__main__":
    unittest.main()
