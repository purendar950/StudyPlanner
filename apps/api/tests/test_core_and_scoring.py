import asyncio
import base64
from copy import deepcopy
import json as _json
import time
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

from fastapi import BackgroundTasks, HTTPException
from cryptography.hazmat.primitives.asymmetric import ec
import httpx
import jwt
from jwt.algorithms import ECAlgorithm
from pydantic import ValidationError

from app.core.rate_limit import enforce_rate_limit, is_key_marked, mark_key_ttl
from app.core.security import AuthUser, _decode_supabase_jwt
from app.core.supabase_db import db
from app.routers.ai import AiChatRequest, ChatMessage, ai_chat
from app.routers.attempts import SaveAttemptReq, SaveProgressReq, _has_practice_lock, save_attempt, save_progress
from app.routers.auth import ForgotPasswordReq, LoginReq, _client_ip, _safe_redirect_url, forgot_password, login_with_identifier
from app.routers.billing import ApplyCouponReq, VerifyOrderReq, admin_verify_upi_order, apply_coupon, submit_upi_payment
from app.routers.builder import SaveCustomMockReq, _sign_builder_manifest, save_custom_mock
from app.routers.quizzes import CheckQuestionReq, check_single_question, get_quiz, get_quiz_solutions
from app.services import billing_store, catalog_policy, overrides
from app.services.attempt_scoring import (
    calc_percentile,
    compute_rank_and_toppers,
    enforce_quiz_access,
    resolve_scored_sections,
    safe_display_name,
    score_attempt_from_manifest,
)
from app.services.quiz_assembler import assemble_question_bank_v4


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


class PostgrestAndRateLimitTests(unittest.TestCase):
    def test_postgrest_filter_escaping(self):
        self.assertEqual(db.eq_("abc"), "eq.abc")
        self.assertEqual(db.ilike_exact("a%@example.com"), "ilike.a\\%@example.com")
        self.assertEqual(db.ilike_exact("foo_bar\\baz"), "ilike.foo\\_bar\\\\baz")
        self.assertEqual(db.in_(["a,b", "c(d)", "plain"]), 'in.("a,b","c(d)",plain)')
        self.assertEqual(db.in_([]), "in.()")

    def test_rate_limit_in_memory_window(self):
        async def run():
            for _ in range(3):
                await enforce_rate_limit("test_bucket", "k1", limit=3, window_sec=60.0)
            with self.assertRaises(HTTPException) as ctx:
                await enforce_rate_limit("test_bucket", "k1", limit=3, window_sec=60.0)
            self.assertEqual(ctx.exception.status_code, 429)

            await mark_key_ttl("done:u1:q1:s1", ttl_sec=60.0)
            self.assertTrue(await is_key_marked("done:u1:q1:s1"))
            self.assertFalse(await is_key_marked("done:u1:q1:other"))

        asyncio.run(run())


class ScoringAndAccessTests(unittest.IsolatedAsyncioTestCase):
    def test_safe_display_name_masks_email(self):
        self.assertEqual(safe_display_name("user@gmail.com"), "Aspirant")
        self.assertEqual(safe_display_name("   "), "Aspirant")
        self.assertEqual(safe_display_name("Ananya"), "Ananya")

    def test_access_gates_paid_and_railway_alias(self):
        manifest = {"meta": {"id": "m1", "type": "paid", "pkg": "railway"}}
        with self.assertRaises(HTTPException) as ctx:
            enforce_quiz_access(manifest, _make_user(is_paid=False, active_pkgs=[]))
        self.assertEqual(ctx.exception.status_code, 402)

        # rrb pass unlocks railway test
        enforce_quiz_access(manifest, _make_user(is_paid=True, active_pkgs=["rrb"]))
        # all pass unlocks everything
        enforce_quiz_access(manifest, _make_user(is_paid=True, active_pkgs=["all"]))

    def test_resolve_scored_sections_optional_dedup(self):
        manifest = {
            "meta": {"section_order": ["Maths", "English", "Hindi"], "optional_groups": [["English", "Hindi"]]},
            "sections": {"Maths": [], "English": [], "Hindi": []},
        }
        self.assertEqual(resolve_scored_sections(manifest, None, {"Maths": {}, "Hindi": {}}), ["Maths", "Hindi"])
        self.assertEqual(resolve_scored_sections(manifest, None, {}), ["Maths", "English"])

    async def test_score_attempt_from_manifest_and_qualifying(self):
        manifest = {
            "meta": {
                "id": "cgl-1",
                "correct_score": 2,
                "negative_score": 0.5,
                "section_order": ["Maths", "Computer"],
                "qualifying_sections": ["Computer"],
            },
            "pack_keys": ["p1"],
            "sections": {
                "Maths": [
                    ["L1", "Q1", 2, 0.5],
                    ["L2", "Q2", 3, 1.0],  # 1/3 negative
                ],
                "Computer": [
                    ["L3", "Q3", 3, 1.0],
                ],
            },
        }
        pack = {
            "Q1": {"answer": "1", "solution_text": {"en": "s1", "hi": ""}},
            "Q2": {"answer": "2", "solution_text": {"en": "s2", "hi": ""}},
            "Q3": {"answer": "4", "solution_text": {"en": "s3", "hi": ""}},
        }
        with (
            patch("app.services.attempt_scoring.b2_storage.get_json", AsyncMock(return_value=pack)),
            patch("app.services.attempt_scoring.load_overrides", AsyncMock(return_value={})),
        ):
            # L1 right (+2), L2 wrong (-1), L3 right (+3 but qualifying -> excluded from total)
            res = await score_attempt_from_manifest(
                manifest,
                sec_filter=None,
                client_sections={"Maths": {"timeTaken": 40}, "Computer": {"timeTaken": 15}},
                response_stream="1:12|4:20|4:10",
                client_time_taken=999999,
            )

        self.assertEqual(res["correct"], 1)
        self.assertEqual(res["wrong"], 1)
        self.assertEqual(res["score"], 1)
        self.assertEqual(res["totalMarks"], 5)
        self.assertEqual(res["timeTaken"], 86400)
        self.assertEqual(res["sections"]["Computer"]["score"], 3)
        self.assertEqual(res["qDetails"]["L2"]["outcome"], "wrong")
        self.assertIn("L1", res["solutions"])

    async def test_first_attempt_ranking_and_topper_email_masking(self):
        self.assertEqual(calc_percentile(1, 1), "100.00")
        self.assertEqual(calc_percentile(1, 5), "100.00")
        mock_select = AsyncMock(
            side_effect=[
                ([{"id": "1"}], 4),
                ([{"id": "2"}], 1),
                ([], 0),
                (
                    [
                        {"username": "secret@gmail.com", "score": 90, "time_taken": 100, "correct": 45, "wrong": 0, "sections": {}},
                        {"username": "Priya", "score": 70, "time_taken": 120, "correct": 35, "wrong": 0, "sections": {}},
                    ],
                    None,
                ),
                (
                    [{"score": 90, "time_taken": 100, "correct": 45, "wrong": 0}, {"score": 70, "time_taken": 120, "correct": 35, "wrong": 0}],
                    None,
                ),
                ([], None),
            ]
        )
        with patch("app.services.attempt_scoring.db.select", mock_select):
            ranked = await compute_rank_and_toppers("cgl-1", score=70, time_taken=120, full_marks=100, at_no=2)

        self.assertFalse(ranked["isFirstAttempt"])
        self.assertEqual(ranked["rank"], 0)
        self.assertEqual(ranked["percentile"], "0.00")
        self.assertEqual(ranked["projectedRank"], 2)
        self.assertEqual(ranked["toppers"][0]["name"], "Aspirant")
        self.assertEqual(ranked["toppers"][1]["name"], "Priya")


class SecurityAndOverridesTests(unittest.IsolatedAsyncioTestCase):
    def test_assembler_withholds_answers_when_requested(self):
        man = {"meta": {"id": "q1"}, "sections": {"GK": [["L1", "Q1"]]}}
        bank = {"Q1": {"question": {"en": "Hi"}, "option_1": {"en": "A"}, "answer": "1", "solution_text": {"en": "Ans"}}}
        stripped = assemble_question_bank_v4(man, bank, include_answers=False)
        q_stripped = stripped["sections"]["GK"][0]
        self.assertEqual(q_stripped["answer"], "")
        self.assertEqual(q_stripped["solution_text"], {"en": "", "hi": ""})

        full = assemble_question_bank_v4(man, bank, include_answers=True)
        self.assertEqual(full["sections"]["GK"][0]["answer"], "1")

    async def test_overrides_fail_closed_on_storage_error(self):
        req = httpx.Request("GET", "https://example.supabase.co/rest/v1/question_overrides")
        resp = httpx.Response(404, request=req, text='{"code":"PGRST205"}')
        err_404 = httpx.HTTPStatusError("missing", request=req, response=resp)

        with (
            patch("app.services.overrides.db.select", AsyncMock(side_effect=err_404)),
            patch("app.services.overrides.b2_storage.get_json", AsyncMock(side_effect=RuntimeError("B2 timeout"))),
        ):
            with self.assertRaises(HTTPException) as ctx:
                await overrides.load_overrides(fresh=True)
            self.assertEqual(ctx.exception.status_code, 503)

    async def test_cbt_check_and_solutions_gating(self):
        user = _make_user(is_paid=True, active_pkgs=["all"])
        with self.assertRaises(HTTPException) as ctx:
            await check_single_question("cgl-1", CheckQuestionReq(lid="L1", runMode="cbt"), section=None, user=user)
        self.assertEqual(ctx.exception.status_code, 403)

        man = {"meta": {"id": "cgl-1", "type": "free"}, "sections": {"GK": [["L1", "Q1"]]}}
        with (
            patch("app.routers.quizzes._load_manifest_checked", AsyncMock(return_value=("cgl-1", None, False, man))),
            patch("app.routers.quizzes.db.select", AsyncMock(return_value=([], None))),
        ):
            with self.assertRaises(HTTPException) as ctx2:
                await get_quiz_solutions("cgl-1", section=None, user=user)
            self.assertEqual(ctx2.exception.status_code, 403)

    def test_attempt_payload_bounds(self):
        huge_details = {f"L{i}": {"ans": "1"} for i in range(501)}
        with self.assertRaises(ValidationError):
            SaveAttemptReq(quizId="cgl-1", responseStream="1:1", qDetails=huge_details)

        with self.assertRaises(ValidationError):
            SaveAttemptReq(quizId="cgl-1", responseStream="1:1", timeTaken=-5)

    async def test_late_progress_sync_rejected_after_completion(self):
        user = _make_user()
        await mark_key_ttl(f"done:{user.id}:cgl-1:sess-done", ttl_sec=60.0)
        body = SaveProgressReq(quizId="cgl-1", responseStream="1:5", resumeState={"sessionId": "sess-done"})
        with self.assertRaises(HTTPException) as ctx:
            await save_progress(body, user=user)
        self.assertEqual(ctx.exception.status_code, 409)

    async def test_auth_safe_redirect_and_non_leaky_responses(self):
        settings = SimpleNamespace(
            cors_origin_list=["https://study-planner-sepia.vercel.app"],
            supabase_url="https://example.supabase.co",
            supabase_anon_key="anon-key",
        )
        self.assertEqual(
            _safe_redirect_url("https://study-planner-sepia.vercel.app/reset-password?x=1", settings),
            "https://study-planner-sepia.vercel.app/reset-password",
        )
        self.assertIsNone(_safe_redirect_url("https://evil.example.com/steal", settings))

        req = SimpleNamespace(headers={}, client=SimpleNamespace(host="127.0.0.1"))
        with (
            patch("app.routers.auth.get_settings", return_value=settings),
            patch("app.routers.auth._resolve_email_by_identifier", AsyncMock(return_value=None)),
        ):
            with self.assertRaises(HTTPException) as ctx:
                await login_with_identifier(LoginReq(identifier="unknown_user", password="secret"), req)
            self.assertEqual(ctx.exception.status_code, 401)
            self.assertEqual(ctx.exception.detail, "Invalid login credentials.")

            res = await forgot_password(ForgotPasswordReq(identifier="unknown_user"), req)
            self.assertTrue(res["ok"])
            self.assertNotIn("@", res["message"])

    def test_cors_policy_not_wildcard(self):
        from app.main import CORS_ALLOW_HEADERS, CORS_ALLOW_METHODS

        self.assertNotIn("*", CORS_ALLOW_METHODS)
        self.assertNotIn("*", CORS_ALLOW_HEADERS)
        self.assertIn("Authorization", CORS_ALLOW_HEADERS)
        self.assertIn("Content-Type", CORS_ALLOW_HEADERS)
        self.assertIn("POST", CORS_ALLOW_METHODS)

    async def test_standalone_qualifying_section_counts_score(self):
        manifest = {
            "meta": {
                "id": "cgl-t2",
                "correct_score": 3,
                "negative_score": 1,
                "section_order": ["Maths", "Computer"],
                "qualifying_sections": ["Computer"],
            },
            "pack_keys": ["p1"],
            "sections": {
                "Maths": [["L1", "Q1", 3, 1]],
                "Computer": [["L2", "Q2", 3, 1]],
            },
        }
        pack = {"Q1": {"answer": "1"}, "Q2": {"answer": "2"}}
        with (
            patch("app.services.attempt_scoring.b2_storage.get_json", AsyncMock(return_value=pack)),
            patch("app.services.attempt_scoring.load_overrides", AsyncMock(return_value={})),
        ):
            res = await score_attempt_from_manifest(
                manifest,
                sec_filter="Computer",
                client_sections=None,
                response_stream="2:10",
                client_time_taken=10,
            )
        self.assertEqual(res["score"], 3)
        self.assertEqual(res["totalMarks"], 3)
        self.assertEqual(res["correct"], 1)

    async def test_direct_sectional_quiz_slug_resolves_base_manifest(self):
        user = _make_user(is_paid=False)
        man = {
            "meta": {"id": "CGL-1", "title": "CGL", "type": "free", "attemptsKey": "cgl"},
            "pack_keys": ["p1"],
            "sections": {
                "MATHS": [["M1", "Q1", 2, 0.5]],
                "ENGLISH": [["E1", "Q2", 2, 0.5]],
            },
        }
        pack = {
            "Q1": {"question": {"en": "1+1?"}, "option_1": {"en": "2"}, "answer": "1"},
            "Q2": {"question": {"en": "Hi"}, "option_1": {"en": "A"}, "answer": "1"},
        }

        async def fake_b2(_bucket: str, key: str, ttl: int = 0):
            if key == "tests/CGL-1.json":
                return man
            if key == "p1":
                return pack
            raise FileNotFoundError(key)

        class DummyResp:
            def __init__(self):
                self.headers: dict[str, str] = {}

        with (
            patch("app.routers.quizzes.b2_storage.get_json", AsyncMock(side_effect=fake_b2)),
            patch("app.routers.quizzes.load_overrides", AsyncMock(return_value={})),
            patch("app.routers.quizzes.db.select", AsyncMock(return_value=([], None))),
        ):
            out = await get_quiz("CGL-1-maths", response=DummyResp(), section=None, user=user)
        self.assertEqual(list(out["sections"].keys()), ["MATHS"])

    async def test_builder_save_rejects_tampered_or_unpaid_manifest(self):
        free_user = _make_user(uid="u-free", is_paid=False, active_pkgs=[])
        other_user = _make_user(uid="u-other", is_paid=True, active_pkgs=["all"])
        forged_man = {
            "meta": {"type": "free", "pkg": [], "attemptsKey": "ai-builder"},
            "pack_keys": ["qb/packs/paid-cgl.json"],
            "sections": {"Maths": [["ab-1-1", "Q1", 2, 0.5]]},
        }
        req_forged = SaveCustomMockReq(title="Tampered", blueprint={}, manifest=forged_man, totalQuestions=1)
        with self.assertRaises(HTTPException) as ctx1:
            await save_custom_mock(req_forged, user=free_user)
        self.assertEqual(ctx1.exception.status_code, 403)

        # Signed for other_user, submitted by free_user -> rejected
        forged_man["meta"]["_builder_sig"] = _sign_builder_manifest(other_user.id, forged_man)
        with self.assertRaises(HTTPException) as ctx2:
            await save_custom_mock(req_forged, user=free_user)
        self.assertEqual(ctx2.exception.status_code, 403)


class BillingUpiTests(unittest.IsolatedAsyncioTestCase):
    def test_sp2026_coupon_and_utr_validation(self):
        cfg = billing_store.default_billing_config()
        plan = cfg["plans"][0]
        coupon = cfg["coupons"][0]

        quote = billing_store.evaluate_plan_coupon(plan, coupon)
        self.assertEqual(quote["originalAmount"], 149.0)
        self.assertEqual(quote["discountAmount"], 50.0)
        self.assertEqual(quote["finalAmount"], 99.0)
        self.assertEqual(quote["couponCode"], "SP2026")

        # Expired / max-uses coupon rejection
        expired = {**coupon, "expires_at": "2020-01-01T00:00:00+00:00"}
        with self.assertRaises(HTTPException) as ctx_exp:
            billing_store.evaluate_plan_coupon(plan, expired)
        self.assertEqual(ctx_exp.exception.status_code, 400)

        capped = {**coupon, "max_uses": 5, "used_count": 5}
        with self.assertRaises(HTTPException) as ctx_cap:
            billing_store.evaluate_plan_coupon(plan, capped)
        self.assertEqual(ctx_cap.exception.status_code, 400)

        # UTR sanitization & validation
        self.assertEqual(billing_store.normalize_utr(" 4351-8902 3412 "), "435189023412")
        with self.assertRaises(HTTPException) as ctx_utr:
            billing_store.normalize_utr("1234")
        self.assertEqual(ctx_utr.exception.status_code, 400)

    async def test_upi_submit_duplicate_utr_and_admin_verify_flow(self):
        student = _make_user(uid="u-pay-1", username="Priya", is_paid=False)
        admin = AuthUser(
            id="adm-1",
            email="admin@studyplanner.in",
            username="admin",
            full_name="Admin",
            role="admin",
            is_paid=True,
            passes=[],
            active_pkgs={"all"},
        )
        cfg_state = billing_store.default_billing_config()
        orders_state: dict[str, dict] = {}

        async def fake_save_cfg(new_cfg: dict) -> dict:
            snap = deepcopy(new_cfg)
            cfg_state.clear()
            cfg_state.update(snap)
            return deepcopy(cfg_state)

        async def fake_save_orders(new_orders: dict) -> None:
            snap = deepcopy(new_orders)
            orders_state.clear()
            orders_state.update(snap)

        with (
            patch("app.routers.billing.load_billing_config", AsyncMock(side_effect=lambda fresh=False: deepcopy(cfg_state))),
            patch("app.routers.billing.save_billing_config", AsyncMock(side_effect=fake_save_cfg)),
            patch("app.routers.billing.load_orders_index", AsyncMock(side_effect=lambda fresh=True: deepcopy(orders_state))),
            patch("app.routers.billing.save_orders_index", AsyncMock(side_effect=fake_save_orders)),
            patch("app.routers.billing.pg_find_active_utr", AsyncMock(return_value=False)),
            patch("app.routers.billing.ensure_plan_in_supabase", AsyncMock()),
            patch("app.routers.billing.db.insert", AsyncMock(return_value=[{"id": "pay-uuid-1"}])),
            patch("app.routers.billing.db.update", AsyncMock(return_value=[{"id": "pay-uuid-1"}])),
            patch("app.routers.billing.grant_or_extend_user_pass", AsyncMock(return_value="2027-12-17T00:00:00+00:00")) as mock_grant,
            patch("app.routers.billing.invalidate_user_cache") as mock_inv,
        ):
            quote = await apply_coupon(ApplyCouponReq(planId="all-1y", couponCode="sp2026"), user=student)
            self.assertEqual(quote["finalAmount"], 99.0)

            res1 = await submit_upi_payment(
                planId="all-1y",
                utr="435189023412",
                couponCode="SP2026",
                note="Paid via PhonePe",
                file=None,
                user=student,
            )
            order_id = res1["order"]["order_id"]
            self.assertEqual(res1["order"]["final_amount"], 99.0)
            self.assertEqual(res1["order"]["status"], "pending_verification")

            # Duplicate UTR blocked with 409
            with self.assertRaises(HTTPException) as ctx_dup:
                await submit_upi_payment(
                    planId="all-1y",
                    utr="435189023412",
                    couponCode="SP2026",
                    note="",
                    file=None,
                    user=student,
                )
            self.assertEqual(ctx_dup.exception.status_code, 409)

            # Admin approves order -> activates pass & increments coupon usage
            res_ok = await admin_verify_upi_order(order_id, VerifyOrderReq(action="approve", note="Verified in PhonePe"), user=admin)
            self.assertTrue(res_ok["ok"])
            self.assertEqual(orders_state[order_id]["status"], "completed")
            self.assertEqual(cfg_state["coupons"][0]["used_count"], 1)
            mock_grant.assert_awaited_once()
            mock_inv.assert_called_once_with("u-pay-1")

            # Re-verifying already completed order fails with 400 idempotency guard
            with self.assertRaises(HTTPException) as ctx_reverify:
                await admin_verify_upi_order(order_id, VerifyOrderReq(action="approve", note=""), user=admin)
            self.assertEqual(ctx_reverify.exception.status_code, 400)

            # Reject path test on a fresh pending order
            res2 = await submit_upi_payment(
                planId="all-1y",
                utr="998877665544",
                couponCode="",
                note="",
                file=None,
                user=student,
            )
            order_id_2 = res2["order"]["order_id"]
            res_rej = await admin_verify_upi_order(order_id_2, VerifyOrderReq(action="reject", note="Invalid UTR"), user=admin)
            self.assertTrue(res_rej["ok"])
            self.assertEqual(orders_state[order_id_2]["status"], "rejected")
            self.assertEqual(orders_state[order_id_2]["admin_note"], "Invalid UTR")

    async def test_paid_series_two_free_demos_policy_and_exemptions(self):
        # Compact series: 2 free demos + rest paid; Vocab remains exempt (all free)
        raw_maths = {
            "id": "rrb-gc-maths",
            "pkg": "rrb",
            "items": {"id": "RRB-GC-PERCENTAGE", "title": "Percentage", "parts": [25, 25, 25, 25], "type": "free"},
        }
        pol_maths = catalog_policy.apply_paid_series_policy(raw_maths, "rrb-gc-maths-data.json")
        self.assertEqual(pol_maths["items"]["freeParts"], 2)

        raw_vocab = {
            "id": "vocab",
            "items": {"id": "SSC-VOCAB-SYN", "title": "Synonyms", "parts": [25, 25, 25, 25], "type": "free"},
        }
        pol_vocab = catalog_policy.apply_paid_series_policy(raw_vocab, "vocab-data.json")
        self.assertNotIn("freeParts", pol_vocab["items"])

        free_user = _make_user(uid="u-free", is_paid=False, active_pkgs=[])
        ssc_paid_user = _make_user(uid="u-ssc", is_paid=True, active_pkgs=["ssc"])
        cop_paid_user = _make_user(uid="u-cop", is_paid=True, active_pkgs=["cop"])

        man_part = {"meta": {"id": "RRB-GC-PERCENTAGE", "type": "paid", "pkg": "rrb"}}
        man_vocab = {"meta": {"id": "SSC-VOCAB-SYN", "type": "free"}}
        man_cop = {"meta": {"id": "COP-SEC-1", "type": "free", "pkg": "cop"}}
        fake_index = {
            "rrb-gc-percentage-part-1": ("free", ["rrb"]),
            "rrb-gc-percentage-part-2": ("free", ["rrb"]),
            "rrb-gc-percentage-part-3": ("paid", ["rrb"]),
            "cop-sec-1": ("paid", ["cop"]),
            "ssc-vocab-syn-part-4": ("free", []),
        }
        with patch("app.services.catalog_policy.get_catalog_access_index", AsyncMock(return_value=fake_index)):
            # Parts 1 and 2 allowed for free user even if base manifest says paid
            await catalog_policy.enforce_effective_quiz_access("RRB-GC-PERCENTAGE-part-1", man_part, free_user, "PART-1")
            await catalog_policy.enforce_effective_quiz_access("RRB-GC-PERCENTAGE-part-2", man_part, free_user, "PART-2")

            # Part 3 locked for free user & ssc-only user -> 402
            with self.assertRaises(HTTPException) as ctx_p3:
                await catalog_policy.enforce_effective_quiz_access("RRB-GC-PERCENTAGE-part-3", man_part, free_user, "PART-3")
            self.assertEqual(ctx_p3.exception.status_code, 402)

            with self.assertRaises(HTTPException) as ctx_wrong_pkg:
                await catalog_policy.enforce_effective_quiz_access("COP-SEC-1", man_cop, ssc_paid_user)
            self.assertEqual(ctx_wrong_pkg.exception.status_code, 402)

            # Matching pass unlocks paid item
            await catalog_policy.enforce_effective_quiz_access("COP-SEC-1", man_cop, cop_paid_user)

            # Exempt Vocab part 4 stays free
            await catalog_policy.enforce_effective_quiz_access("SSC-VOCAB-SYN-part-4", man_vocab, free_user, "PART-4")

    async def test_overrides_ram_cache_and_invalidation(self):
        overrides.invalidate_overrides_cache()
        mock_pg = AsyncMock(return_value=([], 0))
        mock_b2 = AsyncMock(return_value={"Q1": {"patch": {"answer": "2"}}})
        with (
            patch("app.services.overrides.db.select", mock_pg),
            patch("app.services.overrides.b2_storage.get_json", mock_b2),
        ):
            first = await overrides.load_overrides(fresh=False)
            second = await overrides.load_overrides(fresh=False)
            self.assertEqual(first, second)
            self.assertEqual(first["Q1"]["patch"]["answer"], "2")
            self.assertEqual(mock_pg.call_count, 1)
            self.assertEqual(mock_b2.call_count, 1)

            overrides.invalidate_overrides_cache()
            await overrides.load_overrides(fresh=False)
            self.assertEqual(mock_pg.call_count, 2)
            self.assertEqual(mock_b2.call_count, 2)
        overrides.invalidate_overrides_cache()

    async def test_save_attempt_idempotent_replay_and_post_write_mark(self):
        user = _make_user(uid="u-idem-1", is_paid=True, active_pkgs=["all"])
        man = {
            "meta": {"id": "cgl-idem", "attemptsKey": "cgl", "correct_score": 2, "negative_score": 0.5},
            "sections": {"GK": [["L1", "Q1"]]},
        }
        prior_row = {
            "at_no": 1,
            "score": 2.0,
            "total_marks": 2.0,
            "correct": 1,
            "wrong": 0,
            "time_taken": 12,
            "sections": {"GK": {"score": 2.0, "total": 2, "correct": 1, "wrong": 0, "unattempted": 0, "timeTaken": 12}},
            "response_stream": "1:12",
            "created_at": "2026-12-18T00:00:00+00:00",
            "status": "completed",
        }
        scored_fake = {
            "score": 2.0,
            "totalMarks": 2.0,
            "correct": 1,
            "wrong": 0,
            "timeTaken": 12,
            "sections": prior_row["sections"],
            "qDetails": {"L1": {"outcome": "right", "ans": "1", "time": 12}},
            "solutions": {"L1": {"answer": "1", "solution_text": {"en": "Ok", "hi": ""}, "solution_image": "", "solution_video": ""}},
        }
        mock_insert = AsyncMock()
        with (
            patch("app.routers.attempts._find_completed_attempt_by_session", AsyncMock(return_value=prior_row)),
            patch("app.routers.attempts._load_manifest_for_quiz", AsyncMock(return_value=(man, None))),
            patch("app.routers.attempts._score_attempt_from_manifest", AsyncMock(return_value=scored_fake)),
            patch("app.routers.attempts._compute_rank_and_toppers", AsyncMock(return_value={"rank": 1, "percentile": "100.00"})),
            patch("app.routers.attempts.db.insert", mock_insert),
        ):
            res = await save_attempt(
                SaveAttemptReq(
                    quizId="cgl-idem",
                    sessionId="sess_replay_1",
                    responseStream="1:12",
                ),
                background=BackgroundTasks(),
                user=user,
            )
        mock_insert.assert_not_awaited()
        self.assertEqual(res["atNo"], 1)
        self.assertIn("L1", res["solutions"])

        # Bug #11: failure during scoring must NOT lock session in done mark
        fail_sid = "sess_fail_1"
        with (
            patch("app.routers.attempts._find_completed_attempt_by_session", AsyncMock(return_value=None)),
            patch("app.routers.attempts._load_manifest_for_quiz", AsyncMock(return_value=(man, None))),
            patch("app.routers.attempts._enforce_effective_quiz_access", AsyncMock()),
            patch(
                "app.routers.attempts._score_attempt_from_manifest",
                AsyncMock(side_effect=HTTPException(status_code=503, detail="B2 down")),
            ),
        ):
            with self.assertRaises(HTTPException) as ctx_fail:
                await save_attempt(
                    SaveAttemptReq(quizId="cgl-idem", sessionId=fail_sid, responseStream="1:12"),
                    background=BackgroundTasks(),
                    user=user,
                )
            self.assertEqual(ctx_fail.exception.status_code, 503)
        self.assertFalse(await is_key_marked(f"done:{user.id}:cgl-idem:{fail_sid}"))

    async def test_ai_chat_rate_limit(self):
        user = _make_user(uid="u-ai-limit")
        req = AiChatRequest(messages=[ChatMessage(role="user", content="Explain Q1")])
        with patch(
            "app.routers.ai.enforce_rate_limit",
            AsyncMock(side_effect=HTTPException(status_code=429, detail="Too many AI requests.")),
        ) as mock_rl:
            with self.assertRaises(HTTPException) as ctx:
                await ai_chat(req, user=user)
            self.assertEqual(ctx.exception.status_code, 429)
            mock_rl.assert_awaited_once()

    async def test_billing_config_fail_closed_and_lkg(self):
        billing_store._last_good_config = {"upi": {"upi_id": "saved@ybl"}, "plans": [{"id": "all-1y"}], "coupons": [], "updated_at": "now"}
        with patch("app.services.billing_store.b2_storage.get_json", AsyncMock(side_effect=RuntimeError("B2 offline"))):
            lkg = await billing_store.load_billing_config(fresh=False)
            self.assertEqual(lkg["upi"]["upi_id"], "saved@ybl")
            with self.assertRaises(HTTPException) as ctx_fresh:
                await billing_store.load_billing_config(fresh=True)
            self.assertEqual(ctx_fresh.exception.status_code, 503)
        billing_store._last_good_config = None

    async def test_client_ip_and_asymmetric_jwt_fallback(self):
        req = SimpleNamespace(
            headers={"x-forwarded-for": "1.2.3.4, 5.6.7.8", "x-vercel-forwarded-for": "9.9.9.9"},
            client=SimpleNamespace(host="127.0.0.1"),
        )
        self.assertEqual(_client_ip(req), "9.9.9.9")
        req2 = SimpleNamespace(headers={"x-forwarded-for": "1.2.3.4, 5.6.7.8"}, client=SimpleNamespace(host="127.0.0.1"))
        self.assertEqual(_client_ip(req2), "5.6.7.8")

        hdr = base64.urlsafe_b64encode(_json.dumps({"alg": "ES256", "typ": "JWT"}).encode()).rstrip(b"=").decode()
        pay = base64.urlsafe_b64encode(_json.dumps({"sub": "u-es"}).encode()).rstrip(b"=").decode()
        fake_es_token = f"{hdr}.{pay}.sig"
        with (
            patch("app.core.security.get_settings", return_value=SimpleNamespace(supabase_jwt_secret="hs-secret")),
            patch("app.core.security.db.verify_token_remote", AsyncMock(return_value={"id": "u-es-remote"})),
        ):
            uid = await _decode_supabase_jwt(fake_es_token)
            self.assertEqual(uid, "u-es-remote")

    async def test_session_is_verified_with_public_key_without_remote_call(self):
        key = ec.generate_private_key(ec.SECP256R1())
        jwk = {**_json.loads(ECAlgorithm.to_jwk(key.public_key())), "kid": "k1", "alg": "ES256"}
        claims = {"sub": "u-1", "aud": "authenticated", "iss": "https://p.supabase.co/auth/v1", "exp": time.time() + 60}

        def sign(signer=key, **over):
            return jwt.encode({**claims, **over}, signer, algorithm="ES256", headers={"kid": "k1"})

        remote = AsyncMock(return_value=None)
        jwks = AsyncMock(return_value=[jwk])
        settings = SimpleNamespace(supabase_jwt_secret="", supabase_url="https://p.supabase.co")
        with (
            patch("app.core.security.get_settings", return_value=settings),
            patch("app.core.security._jwks", {}),
            patch("app.core.security._jwks_fetched_at", float("-inf")),
            patch("app.core.security.db.fetch_jwks", jwks),
            patch("app.core.security.db.verify_token_remote", remote),
        ):
            self.assertEqual(await _decode_supabase_jwt(sign()), "u-1")
            other_key = ec.generate_private_key(ec.SECP256R1())
            for bad in (sign(exp=time.time() - 60), sign(iss="https://evil"), sign(aud="anon"), sign(other_key)):
                with self.assertRaises(HTTPException) as ctx:
                    await _decode_supabase_jwt(bad)
                self.assertEqual(ctx.exception.status_code, 401)
            jwks.assert_awaited_once()
            remote.assert_not_awaited()

    async def test_practice_check_locks_first_ranked_slot(self):
        user = _make_user(uid="u-farm-1", is_paid=True, active_pkgs=["all"])
        man = {"meta": {"id": "cgl-farm", "type": "free"}, "sections": {"GK": [["L1", "Q1"]]}}
        bank = {"Q1": {"answer": "2", "solution_text": {"en": "Two", "hi": ""}}}
        with (
            patch("app.routers.quizzes._load_manifest_checked", AsyncMock(return_value=("cgl-farm", None, False, man))),
            patch("app.routers.quizzes.db.select", AsyncMock(return_value=([], None))),
            patch("app.routers.quizzes.db.insert", AsyncMock(return_value=[])),
            patch("app.routers.quizzes.enforce_rate_limit", AsyncMock()),
            patch("app.routers.quizzes._load_question_bank", AsyncMock(return_value=bank)),
        ):
            out = await check_single_question("cgl-farm", CheckQuestionReq(lid="L1", runMode="practice"), section=None, user=user)
            self.assertEqual(out["answer"], "2")
        self.assertTrue(await _has_practice_lock(user.id, "cgl-farm", "cbt"))


if __name__ == "__main__":
    unittest.main()
