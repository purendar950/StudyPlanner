import asyncio
from datetime import datetime, timezone
import json
import re
from typing import Any, Literal
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Response
import httpx
from pydantic import BaseModel, Field, field_validator

from app.core.logging_utils import get_logger
from app.core.rate_limit import enforce_rate_limit, is_key_marked, mark_key_ttl
from app.core.security import AuthUser, require_user
from app.core.supabase_db import db
from app.routers.mistakes import _load_manifest_for_quiz
from app.services.dashboard_activity import dashboard_activity
from app.services.attempt_scoring import (
    calc_percentile as _calc_percentile,
    compute_rank_and_toppers as _compute_rank_and_toppers,
    safe_display_name as _safe_display_name,
    score_attempt_from_manifest as _score_attempt_from_manifest,
)
from app.services.catalog_policy import enforce_effective_quiz_access as _enforce_effective_quiz_access

router = APIRouter(prefix="/api/attempts", tags=["attempts"])
logger = get_logger("attempts")


async def _mark_session_completed(user_id: str, quiz_id: str, session_id: str) -> None:
    if not session_id:
        return
    await mark_key_ttl(f"done:{user_id}:{quiz_id}:{session_id}", ttl_sec=600.0)


async def _is_session_completed(user_id: str, quiz_id: str, session_id: str) -> bool:
    if not session_id:
        return False
    return await is_key_marked(f"done:{user_id}:{quiz_id}:{session_id}")


def _check_json_limit(val: dict[str, Any], max_keys: int, max_bytes: int, field_name: str) -> dict[str, Any]:
    if len(val) > max_keys:
        raise ValueError(f"{field_name} exceeds maximum entry count ({max_keys})")
    encoded = json.dumps(val, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(encoded) > max_bytes:
        raise ValueError(f"{field_name} exceeds maximum size ({max_bytes} bytes)")
    return val


class AttemptStatusReq(BaseModel):
    attempts_key: str = Field(..., min_length=1, max_length=64)


_SESSION_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def _clean_session_id(raw: str) -> str:
    s = str(raw or "").strip()
    if not s:
        return ""
    if not _SESSION_ID_RE.fullmatch(s):
        raise ValueError("Invalid sessionId format")
    return s


async def _find_completed_attempt_by_session(
    user_id: str, quiz_id: str, session_id: str
) -> dict[str, Any] | None:
    """DB-backed idempotency check: has this client session already been saved?"""
    if not session_id:
        return None
    rows, _ = await db.select(
        "attempts",
        select="at_no,score,total_marks,correct,wrong,time_taken,sections,response_stream,created_at,status",
        filters={
            "user_id": db.eq_(user_id),
            "quiz_id": db.eq_(quiz_id),
            "status": "eq.completed",
            "resume_state->>sessionId": db.eq_(session_id),
        },
        order="at_no.asc",
        limit=1,
    )
    return rows[0] if rows else None


async def _has_practice_lock(user_id: str, quiz_id: str, run_mode: str = "cbt") -> bool:
    if run_mode != "cbt":
        return True
    if await is_key_marked(f"pchk:{user_id}:{quiz_id}"):
        return True
    try:
        rows, _ = await db.select(
            "quiz_practice_locks",
            select="quiz_id",
            filters={"user_id": db.eq_(user_id), "quiz_id": db.eq_(quiz_id)},
            limit=1,
        )
        if rows:
            return True
        # Guard against sectional-blank answer farming: if a completed or practice
        # sectional/part attempt exists for this parent mock before the full mock
        # has ever been completed, treat the full mock as practice-locked.
        own_comp, _ = await db.select(
            "attempts",
            select="id",
            filters={"user_id": db.eq_(user_id), "quiz_id": db.eq_(quiz_id), "status": "eq.completed"},
            limit=1,
        )
        if not own_comp:
            sec_rows, _ = await db.select(
                "attempts",
                select="id,status,resume_state",
                filters={"user_id": db.eq_(user_id), "quiz_id": f"like.{quiz_id}-%"},
                limit=10,
            )
            for sr in sec_rows:
                st = str(sr.get("status") or "")
                rs = sr.get("resume_state") if isinstance(sr.get("resume_state"), dict) else {}
                rm = str(rs.get("runMode") or "").lower()
                if st == "completed" or (st == "in_progress" and rm.startswith("practice")):
                    return True
        return False
    except Exception:
        return False


async def _lock_parent_full_mock_if_sectional(
    user_id: str,
    quiz_id: str,
    manifest: dict[str, Any],
    sec_filter: str | None,
) -> None:
    """Submitting/practicing a sectional must prevent a later ranked at_no=1 on the parent mock."""
    if not sec_filter:
        return
    base_id = str((manifest.get("meta") or {}).get("id") or "").strip()
    if not base_id or base_id.lower() == quiz_id.lower():
        return
    try:
        comp_rows, _ = await db.select(
            "attempts",
            select="id",
            filters={"user_id": db.eq_(user_id), "quiz_id": db.eq_(base_id), "status": "eq.completed"},
            limit=1,
        )
        if not comp_rows:
            await mark_key_ttl(f"pchk:{user_id}:{base_id}", ttl_sec=86400.0)
            await db.insert(
                "quiz_practice_locks",
                {"user_id": user_id, "quiz_id": base_id},
                upsert=True,
            )
    except Exception as exc:
        logger.warning("Failed to lock parent full mock %s after sectional %s: %s", base_id, quiz_id, exc)


async def _record_question_stats(quiz_id: str, detail_source: dict[str, dict[str, Any]]) -> None:
    if not detail_source:
        return
    delta_rows: list[dict[str, Any]] = []
    for lid, info in detail_source.items():
        outcome = str(info.get("outcome") or "")
        if outcome not in ("right", "wrong", "skip"):
            continue
        ans_opt = str(info.get("ans") or "")
        q_sec = max(0, min(1800, int(info.get("time") or 0)))
        delta_rows.append(
            {
                "quiz_id": quiz_id,
                "local_id": str(lid),
                "correct_count": 1 if outcome == "right" else 0,
                "wrong_count": 1 if outcome == "wrong" else 0,
                "skip_count": 1 if outcome == "skip" else 0,
                "opt1_count": 1 if ans_opt == "1" else 0,
                "opt2_count": 1 if ans_opt == "2" else 0,
                "opt3_count": 1 if ans_opt == "3" else 0,
                "opt4_count": 1 if ans_opt == "4" else 0,
                "total_time_sec": q_sec if q_sec > 0 else 0,
                "timed_count": 1 if q_sec > 0 else 0,
            }
        )
    if not delta_rows:
        return

    try:
        await db.rpc("increment_question_stats", {"p_rows": delta_rows})
        return
    except httpx.HTTPStatusError as exc:
        if exc.response is None or exc.response.status_code not in (404, 400):
            logger.warning("Failed RPC increment_question_stats for quiz=%s: %s", quiz_id, exc)
            return
    except Exception as exc:
        logger.warning("RPC increment_question_stats unavailable for quiz=%s: %s", quiz_id, exc)

    # Graceful fallback for environments where SQL RPC isn't provisioned yet
    try:
        existing_qs, _ = await db.select(
            "question_stats",
            select="local_id,correct_count,wrong_count,skip_count,opt1_count,opt2_count,opt3_count,opt4_count,total_time_sec,timed_count",
            filters={"quiz_id": db.eq_(quiz_id)},
            limit=500,
        )
        cur_map = {str(r["local_id"]): r for r in existing_qs}
        upsert_rows = []
        for d in delta_rows:
            prev_row = cur_map.get(d["local_id"]) or {}
            upsert_rows.append(
                {
                    "quiz_id": quiz_id,
                    "local_id": d["local_id"],
                    "correct_count": int(prev_row.get("correct_count") or 0) + d["correct_count"],
                    "wrong_count": int(prev_row.get("wrong_count") or 0) + d["wrong_count"],
                    "skip_count": int(prev_row.get("skip_count") or 0) + d["skip_count"],
                    "opt1_count": int(prev_row.get("opt1_count") or 0) + d["opt1_count"],
                    "opt2_count": int(prev_row.get("opt2_count") or 0) + d["opt2_count"],
                    "opt3_count": int(prev_row.get("opt3_count") or 0) + d["opt3_count"],
                    "opt4_count": int(prev_row.get("opt4_count") or 0) + d["opt4_count"],
                    "total_time_sec": int(prev_row.get("total_time_sec") or 0) + d["total_time_sec"],
                    "timed_count": int(prev_row.get("timed_count") or 0) + d["timed_count"],
                }
            )
        await db.insert("question_stats", upsert_rows, upsert=True)
    except Exception as exc:
        logger.warning("Failed fallback question_stats update for quiz=%s: %s", quiz_id, exc)


class SaveAttemptReq(BaseModel):
    quizId: str = Field(..., min_length=1, max_length=128)
    attemptsKey: str = Field(default="default", max_length=64)
    sessionId: str = Field(default="", max_length=64)
    runMode: Literal["cbt", "practice", "practice_notimer"] = "cbt"
    score: float = Field(default=0, ge=-10000, le=10000)
    totalMarks: float = Field(default=0, ge=0, le=10000)
    correct: int = Field(default=0, ge=0, le=2000)
    wrong: int = Field(default=0, ge=0, le=2000)
    timeTaken: int = Field(default=0, ge=0, le=86400)
    responseStream: str = Field(..., max_length=32768)
    sections: dict[str, Any] = Field(default_factory=dict)
    qOutcomes: dict[str, str] = Field(default_factory=dict)
    qDetails: dict[str, dict[str, Any]] = Field(default_factory=dict)
    # Local-first clients set this so rank/topper stats are computed by the
    # separate /rank-and-toppers call instead of blocking the submit request.
    fast: bool = False

    @field_validator("sessionId")
    @classmethod
    def _v_session_id(cls, v: str) -> str:
        return _clean_session_id(v)

    @field_validator("sections")
    @classmethod
    def _v_sections(cls, v: dict[str, Any]) -> dict[str, Any]:
        return _check_json_limit(v, 50, 32768, "sections")

    @field_validator("qOutcomes")
    @classmethod
    def _v_outcomes(cls, v: dict[str, str]) -> dict[str, str]:
        return _check_json_limit(v, 500, 16384, "qOutcomes")

    @field_validator("qDetails")
    @classmethod
    def _v_details(cls, v: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
        return _check_json_limit(v, 500, 65536, "qDetails")


class SaveProgressReq(BaseModel):
    quizId: str = Field(..., min_length=1, max_length=128)
    attemptsKey: str = Field(default="default", max_length=64)
    score: float = Field(default=0, ge=-10000, le=10000)
    totalMarks: float = Field(default=0, ge=0, le=10000)
    correct: int = Field(default=0, ge=0, le=2000)
    wrong: int = Field(default=0, ge=0, le=2000)
    timeTaken: int = Field(default=0, ge=0, le=86400)
    responseStream: str = Field(default="", max_length=32768)
    sections: dict[str, Any] = Field(default_factory=dict)
    resumeState: dict[str, Any] = Field(default_factory=dict)

    @field_validator("sections")
    @classmethod
    def _v_sections(cls, v: dict[str, Any]) -> dict[str, Any]:
        return _check_json_limit(v, 50, 32768, "sections")

    @field_validator("resumeState")
    @classmethod
    def _v_resume(cls, v: dict[str, Any]) -> dict[str, Any]:
        return _check_json_limit(v, 40, 32768, "resumeState")


class UpdateAttemptReq(BaseModel):
    quizId: str = Field(..., min_length=1, max_length=128)
    atNo: int = Field(..., ge=1, le=10000)
    score: float = Field(default=0, ge=-10000, le=10000)
    totalMarks: float = Field(default=0, ge=0, le=10000)
    correct: int = Field(default=0, ge=0, le=2000)
    wrong: int = Field(default=0, ge=0, le=2000)
    sections: dict[str, Any] = Field(default_factory=dict)

    @field_validator("sections")
    @classmethod
    def _v_sections(cls, v: dict[str, Any]) -> dict[str, Any]:
        return _check_json_limit(v, 50, 32768, "sections")


def _format_attempt_detail(r: dict[str, Any]) -> dict[str, Any]:
    return {
        "found": True,
        "status": str(r.get("status") or "completed"),
        "atNo": r["at_no"],
        "score": float(r["score"]),
        "correct": r["correct"],
        "wrong": r["wrong"],
        "timeTaken": r["time_taken"],
        "responseStream": r["response_stream"],
        "sections": r["sections"],
        "resumeState": r.get("resume_state") or {},
        "createdAt": r["created_at"],
    }


@router.post("/status")
async def get_attempted_status(body: AttemptStatusReq, user: AuthUser = Depends(require_user)):
    rows, _ = await db.select(
        "attempts",
        select="quiz_id,score,correct,wrong,created_at,at_no,status,resume_state",
        filters={"user_id": f"eq.{user.id}", "attempts_key": f"eq.{body.attempts_key.lower()}"},
        order="at_no.desc",
        limit=1000,
    )
    results: dict[str, dict[str, Any]] = {}
    for r in rows:
        qid = r["quiz_id"]
        st = str(r.get("status") or "completed")
        cur = results.get(qid)
        if st == "in_progress":
            rs = r.get("resume_state") or {}
            answered = int(rs.get("answeredCount") if rs.get("answeredCount") is not None else int(r.get("correct") or 0) + int(r.get("wrong") or 0))
            if not cur or cur.get("status") != "in_progress":
                results[qid] = {
                    "status": "in_progress",
                    "score": float(r["score"]),
                    "answered": answered,
                    "totalQuestions": int(rs.get("totalQuestions") or 0),
                    "completedScore": cur.get("score") if cur else None,
                    "resumeState": rs,
                    "createdAt": r["created_at"],
                    "atNo": r["at_no"],
                }
        else:
            if not cur:
                results[qid] = {
                    "status": "completed",
                    "score": float(r["score"]),
                    "createdAt": r["created_at"],
                    "atNo": r["at_no"],
                }
            elif cur.get("status") == "in_progress" and cur.get("completedScore") is None:
                cur["completedScore"] = float(r["score"])
    return {"results": results}


@router.post("/progress")
async def save_progress(body: SaveProgressReq, user: AuthUser = Depends(require_user)):
    # Rate-limit progress syncs: a client can spam in_progress rows per quiz.
    await enforce_rate_limit("attempts_progress", f"{user.id}:{body.quizId}", limit=30, window_sec=60.0)
    req_sid = str((body.resumeState or {}).get("sessionId") or "").strip()
    if await _is_session_completed(user.id, body.quizId, req_sid):
        raise HTTPException(status_code=409, detail="Attempt already submitted")

    man, sec_filter = await _load_manifest_for_quiz(body.quizId, user.id)
    if not man:
        raise HTTPException(status_code=404, detail="Quiz not found")
    await _enforce_effective_quiz_access(body.quizId, man, user, resolved_section=sec_filter)
    meta_ak = str((man.get("meta") or {}).get("attemptsKey") or body.attemptsKey or "default").lower()

    existing_paused, _ = await db.select(
        "attempts",
        select="id,at_no",
        filters={"user_id": f"eq.{user.id}", "quiz_id": f"eq.{body.quizId}", "status": "eq.in_progress"},
        order="at_no.desc",
        limit=1,
    )
    now_dt = datetime.now(timezone.utc)
    now_iso = now_dt.isoformat()
    if not existing_paused:
        latest_rows, _ = await db.select(
            "attempts",
            select="at_no,status,time_taken,resume_state,created_at",
            filters={"user_id": f"eq.{user.id}", "quiz_id": f"eq.{body.quizId}"},
            order="at_no.desc",
            limit=1,
        )
        if latest_rows and str(latest_rows[0].get("status") or "completed") == "completed":
            last_rs = latest_rows[0].get("resume_state") or {}
            last_sid = str(last_rs.get("sessionId") or "").strip() if isinstance(last_rs, dict) else ""
            if req_sid and last_sid and req_sid == last_sid:
                raise HTTPException(status_code=409, detail="Attempt already submitted")
            if not req_sid and latest_rows[0].get("created_at"):
                try:
                    c_dt = datetime.fromisoformat(str(latest_rows[0]["created_at"]).replace("Z", "+00:00"))
                    if (now_dt - c_dt).total_seconds() < 10 and int(body.timeTaken or 0) <= int(latest_rows[0].get("time_taken") or 0) + 5:
                        raise HTTPException(status_code=409, detail="Late progress sync ignored after submission")
                except HTTPException:
                    raise
                except Exception:
                    pass
    payload = {
        "username": _safe_display_name(user.username),
        "attempts_key": meta_ak,
        "status": "in_progress",
        "score": round(body.score, 2),
        "total_marks": round(body.totalMarks, 2),
        "correct": body.correct,
        "wrong": body.wrong,
        "time_taken": max(0, min(86400, int(body.timeTaken))),
        "response_stream": body.responseStream,
        "sections": body.sections,
        "resume_state": {
            **body.resumeState,
            "quizTitle": str((man.get("meta") or {}).get("title") or "")[:200],
            "section": sec_filter,
        },
        "created_at": now_iso,
    }
    if existing_paused:
        rows = await db.update(
            "attempts",
            filters={"id": f"eq.{existing_paused[0]['id']}", "user_id": f"eq.{user.id}"},
            payload=payload,
        )
        row = rows[0] if rows else {"at_no": existing_paused[0]["at_no"], "created_at": now_iso}
    else:
        max_rows, _ = await db.select(
            "attempts",
            select="at_no",
            filters={"user_id": f"eq.{user.id}", "quiz_id": f"eq.{body.quizId}"},
            order="at_no.desc",
            limit=1,
        )
        run_mode = str((body.resumeState or {}).get("runMode") or "cbt")
        practice_locked = await _has_practice_lock(user.id, body.quizId, run_mode)
        next_at_no = (int(max_rows[0]["at_no"]) + 1) if max_rows else (2 if practice_locked else 1)
        inserted = await db.insert(
            "attempts",
            {
                "user_id": user.id,
                "quiz_id": body.quizId,
                "at_no": next_at_no,
                **payload,
            },
        )
        row = inserted[0]
    return {
        "ok": True,
        "status": "in_progress",
        "atNo": row["at_no"],
        "createdAt": row.get("created_at") or now_iso,
    }


@router.delete("/progress")
async def discard_progress(quiz_id: str = Query(...), user: AuthUser = Depends(require_user)):
    await db.delete(
        "attempts",
        filters={"user_id": f"eq.{user.id}", "quiz_id": f"eq.{quiz_id}", "status": "eq.in_progress"},
    )
    return {"ok": True}


def _pending_analytics() -> dict[str, Any]:
    """Placeholder analytics for fast saves: the client fills them in via /rank-and-toppers."""
    return {
        "rank": 0,
        "percentile": "0.00",
        "isFirstAttempt": False,
        "projectedRank": 0,
        "projectedPercentile": "0.00",
        "total": 0,
        "stateName": None,
        "stateRank": None,
        "stateProjectedRank": None,
        "stateTotal": None,
        "statePercentile": None,
        "avgScore": None,
        "avgTime": None,
        "avgAcc": None,
        "topperScore": None,
        "buckets": [],
        "scorePool": [],
        "toppers": [],
        "questionStats": {},
        "analyticsPending": True,
    }


@router.post("/save")
async def save_attempt(body: SaveAttemptReq, background: BackgroundTasks, user: AuthUser = Depends(require_user)):
    # Rate-limit attempt saves: prevents spamming completed attempts per quiz.
    await enforce_rate_limit("attempts_save", f"{user.id}:{body.quizId}", limit=30, window_sec=60.0)
    sid = body.sessionId
    prior = await _find_completed_attempt_by_session(user.id, body.quizId, sid)
    if prior is not None:
        man, sec_filter = await _load_manifest_for_quiz(body.quizId, user.id)
        if not man:
            raise HTTPException(status_code=404, detail="Quiz not found")
        replay_solutions: dict[str, Any] = {}
        try:
            hydrated = await _score_attempt_from_manifest(
                man,
                sec_filter,
                prior.get("sections") if isinstance(prior.get("sections"), dict) else body.sections,
                str(prior.get("response_stream") or body.responseStream),
                int(prior.get("time_taken") or body.timeTaken),
                is_custom=body.quizId.startswith("CUSTOM-"),
            )
            replay_solutions = hydrated.get("solutions") or {}
        except Exception as exc:
            logger.warning("Failed hydrating solutions during idempotent replay for %s: %s", body.quizId, exc)
        analytics = (
            _pending_analytics()
            if body.fast
            else await _compute_rank_and_toppers(
                body.quizId,
                float(prior.get("score") or 0),
                int(prior.get("time_taken") or 0),
                float(prior.get("total_marks") or 0),
                at_no=int(prior.get("at_no") or 1),
            )
        )
        await _mark_session_completed(user.id, body.quizId, sid)
        return {
            "atNo": prior["at_no"],
            "createdAt": prior.get("created_at"),
            "score": float(prior.get("score") or 0),
            "totalMarks": float(prior.get("total_marks") or 0),
            "correct": int(prior.get("correct") or 0),
            "wrong": int(prior.get("wrong") or 0),
            "timeTaken": int(prior.get("time_taken") or 0),
            "sections": prior.get("sections") or {},
            "solutions": replay_solutions,
            **analytics,
        }

    man, sec_filter = await _load_manifest_for_quiz(body.quizId, user.id)
    if not man:
        raise HTTPException(status_code=404, detail="Quiz not found")
    await _enforce_effective_quiz_access(body.quizId, man, user, resolved_section=sec_filter)

    scored = await _score_attempt_from_manifest(
        man,
        sec_filter,
        body.sections,
        body.responseStream,
        body.timeTaken,
        is_custom=body.quizId.startswith("CUSTOM-"),
    )
    meta_ak = str((man.get("meta") or {}).get("attemptsKey") or body.attemptsKey or "default").lower()

    existing_paused, _ = await db.select(
        "attempts",
        select="id,at_no,resume_state",
        filters={"user_id": f"eq.{user.id}", "quiz_id": f"eq.{body.quizId}", "status": "eq.in_progress"},
        order="at_no.desc",
        limit=1,
    )
    paused_sid = ""
    if existing_paused and isinstance(existing_paused[0].get("resume_state"), dict):
        paused_sid = str(existing_paused[0]["resume_state"].get("sessionId") or "").strip()
    sid_to_store = sid or paused_sid
    practice_locked = await _has_practice_lock(user.id, body.quizId, body.runMode)

    now_iso = datetime.now(timezone.utc).isoformat()
    payload = {
        "username": _safe_display_name(user.username),
        "attempts_key": meta_ak,
        "status": "completed",
        "score": scored["score"],
        "total_marks": round(float(scored["totalMarks"]), 2),
        "correct": scored["correct"],
        "wrong": scored["wrong"],
        "time_taken": scored["timeTaken"],
        "response_stream": body.responseStream,
        "sections": scored["sections"],
        "resume_state": {**({"sessionId": sid_to_store} if sid_to_store else {}),
                         "topicCounts": scored.get("topicCounts", {})},
        "created_at": now_iso,
    }
    if existing_paused and not (practice_locked and int(existing_paused[0]["at_no"] or 1) == 1):
        rows = await db.update(
            "attempts",
            filters={"id": f"eq.{existing_paused[0]['id']}", "user_id": f"eq.{user.id}"},
            payload=payload,
        )
        row = rows[0]
    else:
        if existing_paused:
            await db.delete(
                "attempts",
                filters={"id": f"eq.{existing_paused[0]['id']}", "user_id": f"eq.{user.id}"},
            )
        existing, _ = await db.select(
            "attempts",
            select="at_no",
            filters={"user_id": f"eq.{user.id}", "quiz_id": f"eq.{body.quizId}"},
            order="at_no.desc",
            limit=1,
        )
        next_at_no = (int(existing[0]["at_no"]) + 1) if existing else (2 if practice_locked else 1)
        inserted = await db.insert(
            "attempts",
            {
                "user_id": user.id,
                "quiz_id": body.quizId,
                "at_no": next_at_no,
                **payload,
            },
        )
        row = inserted[0]

    # Mark sessions completed only AFTER DB write succeeds (#11)
    if sid:
        await _mark_session_completed(user.id, body.quizId, sid)
    if paused_sid and paused_sid != sid:
        await _mark_session_completed(user.id, body.quizId, paused_sid)

    if user.role not in ("admin", "owner"):
        await _lock_parent_full_mock_if_sectional(user.id, body.quizId, man, sec_filter)

    if int(row["at_no"] or 1) == 1 and not practice_locked:
        if body.fast:
            background.add_task(_record_question_stats, body.quizId, scored["qDetails"])
        else:
            await _record_question_stats(body.quizId, scored["qDetails"])

    analytics = (
        _pending_analytics()
        if body.fast
        else await _compute_rank_and_toppers(
            body.quizId,
            scored["score"],
            scored["timeTaken"],
            float(scored["totalMarks"]),
            at_no=int(row["at_no"] or 1),
            user_id=user.id,
        )
    )
    return {
        "atNo": row["at_no"],
        "createdAt": row["created_at"],
        "score": scored["score"],
        "totalMarks": scored["totalMarks"],
        "correct": scored["correct"],
        "wrong": scored["wrong"],
        "timeTaken": scored["timeTaken"],
        "sections": scored["sections"],
        "solutions": scored["solutions"],
        "isRanked": int(row["at_no"] or 1) == 1 and not practice_locked,
        **analytics,
    }


@router.put("/update")
async def update_attempt(body: UpdateAttemptReq, user: AuthUser = Depends(require_user)):
    # Rate-limit attempt rescoring: prevents spam rescores per quiz.
    await enforce_rate_limit("attempts_update", f"{user.id}:{body.quizId}", limit=30, window_sec=60.0)
    existing_rows, _ = await db.select(
        "attempts",
        select="id,at_no,status,time_taken,response_stream,sections,resume_state",
        filters={"user_id": f"eq.{user.id}", "quiz_id": f"eq.{body.quizId}", "at_no": f"eq.{body.atNo}"},
        limit=1,
    )
    if not existing_rows:
        raise HTTPException(status_code=404, detail="Attempt not found")
    prev = existing_rows[0]
    if str(prev.get("status") or "completed") != "completed":
        raise HTTPException(status_code=400, detail="Only completed attempts can be rescored")

    man, sec_filter = await _load_manifest_for_quiz(body.quizId, user.id)
    if not man:
        raise HTTPException(status_code=404, detail="Quiz not found")
    await _enforce_effective_quiz_access(body.quizId, man, user, resolved_section=sec_filter)

    saved_sections = prev.get("sections") if isinstance(prev.get("sections"), dict) and prev.get("sections") else body.sections
    scored = await _score_attempt_from_manifest(
        man,
        sec_filter,
        saved_sections,
        str(prev.get("response_stream") or ""),
        int(prev.get("time_taken") or 0),
        is_custom=body.quizId.startswith("CUSTOM-"),
    )

    rows = await db.update(
        "attempts",
        filters={"id": f"eq.{prev['id']}", "user_id": f"eq.{user.id}"},
        payload={
            "score": scored["score"],
            "total_marks": round(float(scored["totalMarks"]), 2),
            "correct": scored["correct"],
            "wrong": scored["wrong"],
            "time_taken": scored["timeTaken"],
            "sections": scored["sections"],
            "resume_state": {**(prev.get("resume_state") or {}), "topicCounts": scored.get("topicCounts", {})},
        },
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Attempt not found")
    analytics = await _compute_rank_and_toppers(
        body.quizId,
        scored["score"],
        scored["timeTaken"],
        float(scored["totalMarks"]),
        at_no=int(prev["at_no"] or 1),
        user_id=user.id,
    )
    return {
        "score": scored["score"],
        "totalMarks": scored["totalMarks"],
        "correct": scored["correct"],
        "wrong": scored["wrong"],
        "timeTaken": scored["timeTaken"],
        "sections": scored["sections"],
        "solutions": scored["solutions"],
        **analytics,
    }


@router.get("/latest")
async def get_latest_attempt(
    quiz_id: str = Query(...),
    completed_only: bool = Query(False),
    user: AuthUser = Depends(require_user),
):
    select_cols = "at_no,status,score,correct,wrong,time_taken,response_stream,sections,resume_state,created_at"
    if not completed_only:
        paused_rows, _ = await db.select(
            "attempts",
            select=select_cols,
            filters={"user_id": f"eq.{user.id}", "quiz_id": f"eq.{quiz_id}", "status": "eq.in_progress"},
            order="at_no.desc",
            limit=1,
        )
        if paused_rows:
            return _format_attempt_detail(paused_rows[0])

    filters: dict[str, str] = {"user_id": f"eq.{user.id}", "quiz_id": f"eq.{quiz_id}"}
    if completed_only:
        filters["status"] = "eq.completed"
    rows, _ = await db.select(
        "attempts",
        select=select_cols,
        filters=filters,
        order="at_no.desc",
        limit=1,
    )
    if not rows:
        return {"found": False}
    return _format_attempt_detail(rows[0])


@router.get("/by-no")
async def get_attempt_by_no(quiz_id: str = Query(...), at_no: int = Query(...), user: AuthUser = Depends(require_user)):
    rows, _ = await db.select(
        "attempts",
        select="at_no,status,score,correct,wrong,time_taken,response_stream,sections,resume_state,created_at",
        filters={"user_id": f"eq.{user.id}", "quiz_id": f"eq.{quiz_id}", "at_no": f"eq.{at_no}"},
        limit=1,
    )
    if not rows:
        return {"found": False}
    return _format_attempt_detail(rows[0])


@router.get("/list")
async def list_attempts(quiz_id: str = Query(...), user: AuthUser = Depends(require_user)):
    rows, _ = await db.select(
        "attempts",
        select="at_no,score,time_taken,created_at",
        filters={"user_id": f"eq.{user.id}", "quiz_id": f"eq.{quiz_id}", "status": "eq.completed"},
        order="at_no.desc",
        limit=50,
    )
    return {
        "attempts": [
            {
                "atNo": r["at_no"],
                "score": float(r["score"]),
                "timeTaken": r["time_taken"],
                "createdAt": r["created_at"],
            }
            for r in rows
        ]
    }


@router.get("/rank-and-toppers")
async def rank_and_toppers(
    quiz_id: str = Query(...),
    score: float = Query(...),
    time_taken: int = Query(0),
    total_marks: float = Query(0),
    at_no: int = Query(1, ge=1, le=10000),
    user: AuthUser = Depends(require_user),
):
    # I1: rate-limit rank probing like every other write-heavy endpoint.
    await enforce_rate_limit("attempts_rank", user.id, limit=30, window_sec=60.0)

    # I2: use server-stored score/time_taken (authoritative), never client-supplied.
    # The saved attempt's score/time_taken were computed server-side in save_attempt.
    rows, _ = await db.select(
        "attempts",
        select="score,time_taken,total_marks,at_no",
        filters={
            "user_id": f"eq.{user.id}",
            "quiz_id": f"eq.{quiz_id}",
            "status": "eq.completed",
            "at_no": "eq.1",
        },
        limit=1,
    )
    if rows:
        server_score = float(rows[0].get("score") or 0)
        server_time_taken = int(rows[0].get("time_taken") or 0)
        server_total_marks = float(rows[0].get("total_marks") or 0) or total_marks
        server_at_no = int(rows[0].get("at_no") or 1)
    else:
        # Fall back to client-supplied values when no stored attempt exists yet.
        server_score = float(score or 0)
        server_time_taken = max(0, int(time_taken or 0))
        server_total_marks = float(total_marks or 0)
        server_at_no = max(1, int(at_no or 1))

    return await _compute_rank_and_toppers(
        quiz_id,
        server_score,
        server_time_taken,
        server_total_marks,
        at_no=server_at_no,
        user_id=user.id,
    )


@router.get("/dashboard")
async def get_dashboard_activity(response: Response, user: AuthUser = Depends(require_user)):
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["Vary"] = "Authorization"
    return await dashboard_activity(user.id)


@router.get("/all")
async def get_all_user_attempts(user: AuthUser = Depends(require_user)):
    rows, _ = await db.select(
        "attempts",
        select="quiz_id,attempts_key,at_no,status,score,total_marks,correct,wrong,time_taken,sections,resume_state,created_at",
        filters={"user_id": f"eq.{user.id}"},
        order="created_at.desc,at_no.desc",
        limit=1500,
    )

    completed_by_quiz: dict[str, list[dict[str, Any]]] = {}
    paused_by_quiz: dict[str, dict[str, Any]] = {}
    for r in rows:
        qid = str(r.get("quiz_id") or "")
        if not qid:
            continue
        if str(r.get("status") or "completed") == "in_progress":
            if qid not in paused_by_quiz:
                paused_by_quiz[qid] = r
        else:
            completed_by_quiz.setdefault(qid, []).append(r)

    # Batch compute real rank, percentile & topper score across first completed attempts only
    # Chunk by 10 quizzes concurrently so 5,000-row PostgREST page caps cannot truncate later quizzes
    rank_pool: dict[str, list[tuple[float, int]]] = {}
    qids = list(completed_by_quiz.keys())[:100]
    if qids:
        try:
            chunks = [qids[i:i + 10] for i in range(0, len(qids), 10)]
            batch_res = await asyncio.gather(
                *[
                    db.select(
                        "attempts",
                        select="quiz_id,score,time_taken",
                        filters={"quiz_id": db.in_(chunk), "status": "eq.completed", "at_no": "eq.1"},
                        limit=5000,
                    )
                    for chunk in chunks
                ],
                return_exceptions=True,
            )
            for item in batch_res:
                if isinstance(item, tuple):
                    pool_rows, _ = item
                    for pr in pool_rows:
                        pqid = str(pr.get("quiz_id") or "")
                        if pqid:
                            rank_pool.setdefault(pqid, []).append(
                                (float(pr.get("score") or 0), int(pr.get("time_taken") or 0))
                            )
        except Exception as exc:
            logger.warning("Failed loading rank_pool for /attempts/all: %s", exc)

    # Lookup custom_mocks titles so AI-generated CUSTOM-* mocks show real names in /attempts
    custom_titles: dict[str, str] = {}
    has_custom = any(str(r.get("quiz_id") or "").startswith("CUSTOM-") for r in rows)
    if has_custom:
        try:
            cm_rows, _ = await db.select(
                "custom_mocks",
                select="id,title",
                filters={"user_id": f"eq.{user.id}"},
                limit=200,
            )
            custom_titles = {str(cr["id"]): str(cr.get("title") or cr["id"]) for cr in cm_rows}
        except Exception:
            pass

    items: list[dict[str, Any]] = []
    for qid, r in paused_by_quiz.items():
        rs = r.get("resume_state") or {}
        items.append(
            {
                "quizId": qid,
                "quizTitle": custom_titles.get(qid, ""),
                "attemptsKey": str(r.get("attempts_key") or "default").lower(),
                "atNo": int(r.get("at_no") or 1),
                "attemptCount": 1,
                "status": "in_progress",
                "score": float(r.get("score") or 0),
                "prevScore": None,
                "totalMarks": float(r.get("total_marks") or 0),
                "correct": int(r.get("correct") or 0),
                "wrong": int(r.get("wrong") or 0),
                "timeTaken": int(r.get("time_taken") or 0),
                "sections": r.get("sections") or {},
                "resumeState": rs,
                "createdAt": r.get("created_at"),
                "rank": 0,
                "totalAttempts": 0,
                "percentile": "0.00",
                "topScore": None,
            }
        )

    for qid, q_rows in completed_by_quiz.items():
        latest = q_rows[0]
        prev = q_rows[1] if len(q_rows) > 1 else None
        first_att = next((r for r in q_rows if int(r.get("at_no") or 1) == 1), q_rows[-1])
        my_score = float(latest.get("score") or 0)
        my_time = int(latest.get("time_taken") or 0)
        rank_score = float(first_att.get("score") or 0)
        rank_time = int(first_att.get("time_taken") or 0)

        pool = rank_pool.get(qid, [])
        tot_n = len(pool)
        rank = 0
        percentile = "0.00"
        top_score: float | None = None
        if tot_n > 0:
            if int(first_att.get("at_no") or 1) == 1:
                higher = sum(1 for s, t in pool if s > rank_score or (s == rank_score and t < rank_time))
                rank = higher + 1
                percentile = _calc_percentile(rank, tot_n)
            top_score = max(s for s, _ in pool)

        items.append(
            {
                "quizId": qid,
                "quizTitle": custom_titles.get(qid, ""),
                "attemptsKey": str(latest.get("attempts_key") or "default").lower(),
                "atNo": int(latest.get("at_no") or 1),
                "attemptCount": len(q_rows),
                "status": "completed",
                "score": my_score,
                "prevScore": float(prev["score"]) if prev and prev.get("score") is not None else None,
                "totalMarks": float(latest.get("total_marks") or 0),
                "correct": int(latest.get("correct") or 0),
                "wrong": int(latest.get("wrong") or 0),
                "timeTaken": my_time,
                "sections": latest.get("sections") or {},
                "createdAt": latest.get("created_at"),
                "rank": rank,
                "totalAttempts": tot_n,
                "percentile": percentile,
                "topScore": top_score,
            }
        )

    items.sort(key=lambda x: str(x.get("createdAt") or ""), reverse=True)
    return {"ok": True, "attempts": items}
