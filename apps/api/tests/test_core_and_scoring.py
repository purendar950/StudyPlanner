import asyncio
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException
import httpx
from pydantic import ValidationError

from app.core.rate_limit import enforce_rate_limit, is_key_marked, mark_key_ttl
from app.core.security import AuthUser
from app.core.supabase_db import db
from app.routers.attempts import SaveAttemptReq, SaveProgressReq, save_progress
from app.routers.auth import ForgotPasswordReq, LoginReq, _safe_redirect_url, forgot_password, login_with_identifier
from app.routers.builder import SaveCustomMockReq, _sign_builder_manifest, save_custom_mock
from app.routers.quizzes import CheckQuestionReq, check_single_question, get_quiz, get_quiz_solutions
from app.services import overrides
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


if __name__ == "__main__":
    unittest.main()
