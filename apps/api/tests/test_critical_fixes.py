"""Regression tests for the three critical security findings (C1/C2/C3).

C1: pre-attempt answer harvesting via saved/mistakes hydration + client-
    controlled pack_keys (arbitrary private B2 object read).
C2: paywall bypass on partitioned series via the unindexed base manifest id
    (migration scripts flattened meta.type to "free").
C3: billing order/coupon state lost to cross-instance read-modify-write races
    on the B2 orders.json mirror (Postgres is now authoritative).
"""

import unittest
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException

from app.core.security import AuthUser
from app.services import answer_access, billing_store


def _make_user(
    uid: str = "u-1",
    username: str = "RaviKumar",
    is_paid: bool = False,
    active_pkgs: list[str] | set[str] | None = None,
) -> AuthUser:
    return AuthUser(
        id=uid,
        email="ravi@example.com",
        username=username,
        full_name="Ravi Kumar",
        role="user",
        is_paid=is_paid,
        passes=[],
        active_pkgs=set(active_pkgs or []),
    )


class CriticalFixTests(unittest.IsolatedAsyncioTestCase):
    """Regression tests for the three critical findings (C1/C2/C3)."""

    # ------------------------------------------------------------------ C1 --

    def test_c1_strip_answer_fields(self):
        from app.services.answer_access import strip_answer_fields

        q = {
            "question": {"en": "1+1?"},
            "answer": "2",
            "solution_text": {"en": "because"},
            "solution_image": "img.png",
            "solution_video": "vid.mp4",
            "option_1": {"en": "1"},
        }
        out = strip_answer_fields(dict(q))
        self.assertEqual(out["answer"], "")
        self.assertEqual(out["solution_text"], {"en": "", "hi": ""})
        self.assertEqual(out["solution_image"], "")
        self.assertEqual(out["solution_video"], "")
        self.assertEqual(out["question"], q["question"])  # content untouched

    def test_c1_attempt_eligibility_split(self):
        from app.routers.mistakes import _split_eligible_attempts

        rows = [
            {"quiz_id": "q-done", "status": "completed", "resume_state": {}},
            {"quiz_id": "q-cbt-live", "status": "in_progress", "resume_state": {"runMode": "cbt"}},
            {"quiz_id": "q-prac-live", "status": "in_progress", "resume_state": {"runMode": "practice"}},
            {"quiz_id": "q-prac-nt", "status": "in_progress", "resume_state": {"runMode": "practice_notimer"}},
            {"quiz_id": "q-norst", "status": "in_progress", "resume_state": {}},
        ]
        eligible, practice_qids = _split_eligible_attempts(rows)
        self.assertEqual({r["quiz_id"] for r in eligible}, {"q-done", "q-prac-live", "q-prac-nt"})
        self.assertEqual(practice_qids, {"q-prac-live", "q-prac-nt"})

    async def test_c1_saved_hydration_withholds_unearned_answers(self):
        from app.routers import saved as saved_router
        from app.services.answer_access import AnswerAccess

        saved_router._QID_TO_PACK.clear()
        saved_router._SCANNED_PACKS.clear()

        pack = {
            "Q-EARNED": {"question": {"en": "earned?"}, "answer": "2", "solution_text": {"en": "x"}},
            "Q-SECRET": {"question": {"en": "secret?"}, "answer": "4", "solution_text": {"en": "y"}},
            "Q-PRAC": {"question": {"en": "prac?"}, "answer": "3", "solution_text": {"en": "z"}},
            "weird-key": {"not": "a question"},
        }
        access = AnswerAccess(
            full=False,
            earned_quids={"Q-EARNED"},
            practice_quids={"Q-PRAC"},
            practice_quiz_ids={"quiz-prac"},
        )

        with (
            patch.object(saved_router.b2_storage, "get_json", AsyncMock(return_value=pack)),
            patch.object(saved_router.b2_storage, "list_keys", AsyncMock(return_value=[])),
            patch.object(saved_router, "get_answer_access", AsyncMock(return_value=access)),
            patch.object(saved_router, "apply_practice_locks", AsyncMock()) as mock_lock,
        ):
            res = await saved_router.hydrate_saved_questions(
                saved_router.QuidsReq(quids=["Q-EARNED", "Q-SECRET", "Q-PRAC", "weird-key"]), user=_make_user()
            )

        self.assertEqual(res["questions"]["Q-EARNED"]["answer"], "2")
        self.assertEqual(res["questions"]["Q-SECRET"]["answer"], "")
        self.assertEqual(res["questions"]["Q-SECRET"]["solution_text"], {"en": "", "hi": ""})
        self.assertEqual(res["questions"]["Q-PRAC"]["answer"], "3")  # practice reveals
        self.assertEqual(res["answersWithheld"], ["Q-SECRET"])
        self.assertNotIn("weird-key", res["questions"])  # shape check blocks non-question JSON
        mock_lock.assert_awaited_once()  # practice reveal applies ranked lock

    async def test_c1_mistakes_hydration_blocks_never_attempted_quizzes(self):
        from app.routers import mistakes as mistakes_router

        att_rows = [
            {"quiz_id": "quiz-done", "status": "completed", "resume_state": {}},
            {"quiz_id": "quiz-cbt-live", "status": "in_progress", "resume_state": {"runMode": "cbt"}},
        ]
        man = {
            "meta": {"id": "quiz-done", "correct_score": 2, "negative_score": 0.5},
            "sections": {"S": [["l1", "Q1"]]},
            "pack_keys": ["qb/packs/p1.json"],
        }
        pack = {"Q1": {"question": {"en": "q"}, "answer": "2", "option_1": {"en": "1"}}}

        async def fake_select(table, **_kw):
            if table == "attempts":
                return att_rows, None
            return [], None

        async def fake_get_json(_scope, key, ttl=None):
            if key == "tests/quiz-done.json":
                return man
            if key == "qb/packs/p1.json":
                return pack
            raise FileNotFoundError(key)

        with (
            patch.object(mistakes_router.db, "select", AsyncMock(side_effect=fake_select)),
            patch.object(mistakes_router.b2_storage, "get_json", AsyncMock(side_effect=fake_get_json)),
        ):
            res = await mistakes_router.hydrate_mistake_questions(
                mistakes_router.HydrateMistakesReq(
                    items=[
                        mistakes_router.HydrateMistakeItem(quid="Q1", quizId="quiz-done", lid="l1"),
                        mistakes_router.HydrateMistakeItem(quid="Q2", quizId="quiz-cbt-live", lid="l2"),
                        mistakes_router.HydrateMistakeItem(quid="Q3", quizId="never-attempted", lid="l3"),
                    ]
                ),
                user=_make_user(),
            )

        self.assertIn("Q1", res["questions"])
        self.assertEqual(res["questions"]["Q1"]["answer"], "2")
        self.assertNotIn("Q2", res["questions"])  # in-progress CBT: blocked
        self.assertNotIn("Q3", res["questions"])  # never attempted: blocked

    # ------------------------------------------------------------------ C2 --

    async def test_c2_base_id_of_paid_partitioned_series_is_paid(self):
        from app.services.catalog_policy import enforce_effective_quiz_access

        man = {"meta": {"id": "series-x", "type": "free"}, "sections": {}}
        access_map = {
            "series-x-part-1": ("free", ["ssc"]),
            "series-x-part-3": ("paid", ["ssc"]),
        }
        with patch("app.services.catalog_policy.get_catalog_access_index", AsyncMock(return_value=access_map)):
            with self.assertRaises(HTTPException) as ctx_free:
                await enforce_effective_quiz_access("series-x", man, _make_user(is_paid=False))
            self.assertEqual(ctx_free.exception.status_code, 402)
            # A paid user with the right package still gets through
            await enforce_effective_quiz_access("series-x", man, _make_user(is_paid=True, active_pkgs=["ssc"]))

    async def test_c2_flattened_free_type_honors_catalog_type(self):
        from app.services.catalog_policy import enforce_effective_quiz_access

        man = {"meta": {"id": "mock-y", "type": "free", "catalogType": "paid", "pkg": ["ssc"]}, "sections": {}}
        with patch("app.services.catalog_policy.get_catalog_access_index", AsyncMock(return_value={})):
            with self.assertRaises(HTTPException) as ctx:
                await enforce_effective_quiz_access("mock-y", man, _make_user(is_paid=False))
            self.assertEqual(ctx.exception.status_code, 402)

    async def test_c2_unindexed_free_quiz_stays_free_and_paid_part_fails_closed(self):
        from app.services.catalog_policy import enforce_effective_quiz_access

        man = {"meta": {"id": "free-quiz-z", "type": "free"}, "sections": {}}
        with patch("app.services.catalog_policy.get_catalog_access_index", AsyncMock(return_value={})):
            await enforce_effective_quiz_access("free-quiz-z", man, _make_user(is_paid=False))
            # Unindexed part beyond the demo count fails closed
            with self.assertRaises(HTTPException) as ctx_part:
                await enforce_effective_quiz_access("free-quiz-z-part-5", man, _make_user(is_paid=False))
            self.assertEqual(ctx_part.exception.status_code, 402)

    # ------------------------------------------------------------------ C3 --

    async def test_c3_orders_index_merges_pg_authoritatively(self):
        pg_rows = [
            {
                "id": "pg-1",
                "user_id": "u1",
                "plan_id": "all-1y",
                "order_id": "SP-1",
                "amount_paid": 99.0,
                "status": "completed",
                "created_at": "2026-01-01T00:00:00+00:00",
                "utr": "UTR123456789",
                "coupon_code": "SP2026",
                "proof_key": "billing/proofs/u1/SP-1.png",
                "payer_note": "paid",
                "metadata": {"order_id": "SP-1", "username": "Alpha", "final_amount": 99.0},
                "verified_by": "admin@studyplanner.in",
                "verified_at": "2026-01-02T00:00:00+00:00",
                "admin_note": "ok",
            }
        ]
        b2_orders = {
            # Stale B2 mirror record — PG must win on status/utr
            "SP-1": {"order_id": "SP-1", "status": "pending_verification", "username": "Alpha", "utr": "utr123456789"},
            # Legacy order that exists only in B2 must survive
            "SP-LEGACY": {"order_id": "SP-LEGACY", "status": "completed", "username": "OldTimer"},
        }
        with (
            patch("app.services.billing_store.pg_load_payments", AsyncMock(return_value=(pg_rows, True))),
            patch("app.services.billing_store._load_b2_orders_index", AsyncMock(return_value=b2_orders)),
        ):
            merged = await billing_store.load_orders_index(fresh=True)

        self.assertEqual(merged["SP-1"]["status"], "completed")
        self.assertEqual(merged["SP-1"]["utr"], "UTR123456789")
        self.assertEqual(merged["SP-1"]["admin_note"], "ok")
        self.assertEqual(merged["SP-1"]["username"], "Alpha")  # B2-only extra preserved
        self.assertEqual(merged["SP-LEGACY"]["status"], "completed")

    async def test_c3_pg_only_order_survives_when_b2_mirror_lost_it(self):
        pg_rows = [
            {
                "id": "pg-2",
                "user_id": "u2",
                "plan_id": "all-1y",
                "order_id": "SP-2",
                "amount_paid": 99.0,
                "status": "pending_verification",
                "created_at": "2026-02-01T00:00:00+00:00",
                "metadata": {"order_id": "SP-2", "username": "Beta"},
            }
        ]
        with (
            patch("app.services.billing_store.pg_load_payments", AsyncMock(return_value=(pg_rows, True))),
            patch("app.services.billing_store._load_b2_orders_index", AsyncMock(return_value={})),
        ):
            merged = await billing_store.load_orders_index(fresh=True)
        self.assertIn("SP-2", merged)
        self.assertEqual(merged["SP-2"]["status"], "pending_verification")

    async def test_c3_effective_coupon_used_count_takes_max(self):
        cfg = billing_store.default_billing_config()
        cfg["coupons"][0]["used_count"] = 2  # B2 counter
        with patch("app.services.billing_store.pg_count_coupon_redemptions", AsyncMock(return_value=7)):
            self.assertEqual(await billing_store.effective_coupon_used_count(cfg, "sp2026"), 7)
        with patch("app.services.billing_store.pg_count_coupon_redemptions", AsyncMock(return_value=None)):
            self.assertEqual(await billing_store.effective_coupon_used_count(cfg, "SP2026"), 2)

    # -------------------------------------------------------- Audit fixes ---

    async def test_shared_manifest_part1_section_part3_is_blocked_for_free_user(self):
        from app.routers.quizzes import _load_manifest_checked
        from app.services.catalog_policy import enforce_effective_quiz_access

        man = {"meta": {"id": "RRB-SUB-25-TEST", "type": "free", "pkg": ["rrb"]}, "sections": {"PART-1": [], "PART-3": []}}
        access_map = {
            "rrb-sub-25-test-part-1": ("free", ["rrb"]),
            "rrb-sub-25-test-part-3": ("paid", ["rrb"]),
        }
        free_user = _make_user(is_paid=False)
        with patch("app.services.catalog_policy.get_catalog_access_index", AsyncMock(return_value=access_map)):
            with self.assertRaises(HTTPException) as ctx:
                await enforce_effective_quiz_access("RRB-SUB-25-TEST-part-1", man, free_user, resolved_section="PART-3")
            self.assertEqual(ctx.exception.status_code, 402)

        with patch("app.routers.quizzes.b2_storage.get_json", AsyncMock(side_effect=[FileNotFoundError(), man])):
            with self.assertRaises(HTTPException) as ctx_conflict:
                await _load_manifest_checked("RRB-SUB-25-TEST-part-1", free_user, section="PART-3")
            self.assertEqual(ctx_conflict.exception.status_code, 400)

    async def test_related_pyqs_requires_pass_or_attempt(self):
        from app.routers.ai import get_related_pyqs

        free_user = _make_user(uid="u-free-pyq", is_paid=False, active_pkgs=[])
        man_free = {"meta": {"id": "FREE-1", "type": "free", "pkg": ["ssc"]}, "pack_keys": ["packs/ssc-qb-001.json"], "sections": {"GK": [["L1", "Q1"]]}}
        with (
            patch("app.routers.ai.enforce_rate_limit", AsyncMock()),
            patch("app.routers.quizzes._load_manifest_checked", AsyncMock(return_value=("FREE-1", None, False, man_free))),
            patch("app.services.answer_access.get_answer_access", AsyncMock(return_value=answer_access.AnswerAccess())),
        ):
            with self.assertRaises(HTTPException) as ctx_no_att:
                await get_related_pyqs(quiz_id="FREE-1", topic="Physics", user=free_user)
            self.assertEqual(ctx_no_att.exception.status_code, 403)

            with self.assertRaises(HTTPException) as ctx_empty:
                await get_related_pyqs(quiz_id="", topic="Physics", user=free_user)
            self.assertEqual(ctx_empty.exception.status_code, 402)

    async def test_sectional_attempt_locks_parent_full_mock_from_ranked_at_no_1(self):
        from app.routers.attempts import _has_practice_lock

        with (
            patch("app.routers.attempts.is_key_marked", AsyncMock(return_value=False)),
            patch(
                "app.routers.attempts.db.select",
                AsyncMock(side_effect=[([], 0), ([], 0), ([{"id": "att-sec-1", "status": "completed", "resume_state": {}}], 1)]),
            ),
        ):
            self.assertTrue(await _has_practice_lock("u1", "CGL-2025-FULL", "cbt"))

    async def test_approve_payment_rolls_back_status_when_pass_grant_fails(self):
        from app.routers.billing_admin import VerifyOrderReq, admin_verify_upi_order

        admin = _make_user(uid="admin-1", is_paid=True, active_pkgs=["all"])
        admin.role = "admin"
        orders_map = {
            "ORD-FAIL-1": {
                "order_id": "ORD-FAIL-1",
                "user_id": "u-pay-err",
                "plan_id": "all-1y",
                "package_id": "all-access",
                "plan_name": "1 Year All Exams",
                "duration_days": 365,
                "final_amount": 99.0,
                "status": "pending_verification",
                "payment_id": "pay-uuid-1",
            }
        }
        mock_update = AsyncMock(return_value=[{"id": "pay-uuid-1"}])
        with (
            patch("app.routers.billing.load_orders_index", AsyncMock(return_value=orders_map)),
            patch("app.routers.billing.load_billing_config", AsyncMock(return_value=billing_store.default_billing_config())),
            patch("app.routers.billing.ensure_plan_in_supabase", AsyncMock()),
            patch("app.routers.billing.grant_or_extend_user_pass", AsyncMock(side_effect=RuntimeError("DB timeout"))),
            patch("app.routers.billing_admin.db.update", mock_update),
        ):
            with self.assertRaises(HTTPException) as ctx:
                await admin_verify_upi_order("ORD-FAIL-1", VerifyOrderReq(action="approve"), user=admin)
            self.assertEqual(ctx.exception.status_code, 503)

        self.assertEqual(mock_update.call_count, 2)
        self.assertEqual(mock_update.call_args_list[0].kwargs["payload"], {"status": "completed"})
        self.assertEqual(mock_update.call_args_list[1].kwargs["payload"], {"status": "pending_verification"})
