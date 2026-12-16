import asyncio
from collections import OrderedDict
from datetime import datetime, timezone
import json
import re
import time
from typing import Any
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator

from app.core.b2 import b2_storage
from app.core.security import AuthUser, require_user
from app.core.supabase_db import db
from app.routers.mistakes import _load_manifest_for_quiz
from app.services.overrides import load_overrides
from app.services.quiz_assembler import _fill_lang, parse_response_stream

router = APIRouter(prefix="/api/attempts", tags=["attempts"])

_COMPLETED_SESSIONS: OrderedDict[str, float] = OrderedDict()


def _mark_session_completed(user_id: str, quiz_id: str, session_id: str) -> None:
    if not session_id:
        return
    key = f"{user_id}:{quiz_id}:{session_id}"
    _COMPLETED_SESSIONS[key] = time.monotonic()
    _COMPLETED_SESSIONS.move_to_end(key)
    while len(_COMPLETED_SESSIONS) > 5000:
        _COMPLETED_SESSIONS.popitem(last=False)


def _is_session_completed(user_id: str, quiz_id: str, session_id: str) -> bool:
    if not session_id:
        return False
    key = f"{user_id}:{quiz_id}:{session_id}"
    ts = _COMPLETED_SESSIONS.get(key)
    if ts is None:
        return False
    if time.monotonic() - ts > 600.0:
        _COMPLETED_SESSIONS.pop(key, None)
        return False
    return True


def _check_json_limit(val: dict[str, Any], max_keys: int, max_bytes: int, field_name: str) -> dict[str, Any]:
    if len(val) > max_keys:
        raise ValueError(f"{field_name} exceeds maximum entry count ({max_keys})")
    encoded = json.dumps(val, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(encoded) > max_bytes:
        raise ValueError(f"{field_name} exceeds maximum size ({max_bytes} bytes)")
    return val


class AttemptStatusReq(BaseModel):
    attempts_key: str = Field(..., min_length=1, max_length=64)


class SaveAttemptReq(BaseModel):
    quizId: str = Field(..., min_length=1, max_length=128)
    attemptsKey: str = Field(default="default", max_length=64)
    sessionId: str = Field(default="", max_length=64)
    score: float = Field(default=0, ge=-10000, le=10000)
    totalMarks: float = Field(default=0, ge=0, le=10000)
    correct: int = Field(default=0, ge=0, le=2000)
    wrong: int = Field(default=0, ge=0, le=2000)
    timeTaken: int = Field(default=0, ge=0, le=86400)
    responseStream: str = Field(..., max_length=32768)
    sections: dict[str, Any] = Field(default_factory=dict)
    qOutcomes: dict[str, str] = Field(default_factory=dict)
    qDetails: dict[str, dict[str, Any]] = Field(default_factory=dict)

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


def _safe_display_name(raw: str | None) -> str:
    s = str(raw or "").strip()
    if not s or "@" in s:
        return "Aspirant"
    return s[:60]


def _num_out(val: float) -> int | float:
    r = round(val, 2)
    return int(r) if r == int(r) else r


def _enforce_quiz_access(man: dict[str, Any], user: AuthUser) -> None:
    meta = man.get("meta") or {}
    live_from_raw = meta.get("live_from")
    if live_from_raw:
        try:
            live_from = datetime.fromisoformat(str(live_from_raw).replace("Z", "+00:00"))
            if datetime.now(timezone.utc) < live_from:
                raise HTTPException(status_code=403, detail="This test is not live yet")
        except ValueError:
            pass

    if str(meta.get("type") or "").lower() == "paid":
        pkg_raw = meta.get("pkg")
        required_pkgs = (
            [str(pkg_raw)] if isinstance(pkg_raw, str) and pkg_raw
            else [str(p) for p in (pkg_raw or []) if p]
        )
        active = {str(p).lower() for p in user.active_pkgs}
        if "rrb" in active:
            active.add("railway")
        if "railway" in active:
            active.add("rrb")
        allowed = user.is_paid and (
            not required_pkgs
            or "all" in active
            or any(p.lower() in active for p in required_pkgs)
        )
        if not allowed:
            raise HTTPException(
                status_code=402,
                detail="Premium pass required",
                headers={"X-SP-Pkg": ",".join(required_pkgs)},
            )


def _resolve_scored_sections(
    man: dict[str, Any],
    sec_filter: str | None,
    client_sections: dict[str, Any] | None,
) -> list[str]:
    meta = man.get("meta") or {}
    raw_sections = man.get("sections") or {}
    order = list(meta.get("section_order") or [])
    all_names = [n for n in order if n in raw_sections] + [n for n in raw_sections if n not in order]

    if sec_filter:
        matched = [n for n in all_names if n.lower() == sec_filter.lower()]
        if not matched:
            raise HTTPException(status_code=404, detail="Section not found in quiz")
        return matched

    name_by_lower = {n.lower(): n for n in all_names}
    groups: list[list[str]] = []
    raw_groups = meta.get("optional_groups")
    if isinstance(raw_groups, list) and len(raw_groups) > 0:
        for grp in raw_groups:
            if not isinstance(grp, list):
                continue
            cleaned = [name_by_lower[str(g).strip().lower()] for g in grp if str(g).strip().lower() in name_by_lower]
            if len(cleaned) > 1:
                groups.append(cleaned)
    else:
        raw_opt = str(meta.get("optional_subject") or "").strip()
        if raw_opt:
            parts = [
                name_by_lower[s.strip().lower()]
                for s in re.split(r"[/,|]+", raw_opt)
                if s.strip().lower() in name_by_lower
            ]
            if len(parts) > 1:
                groups.append(parts)

    if not groups:
        return all_names

    cli_lower = {str(k).lower() for k in (client_sections or {}).keys()}
    hidden: set[str] = set()
    for grp in groups:
        chosen = next((c for c in grp if c.lower() in cli_lower), grp[0])
        for c in grp:
            if c != chosen:
                hidden.add(c)
    return [n for n in all_names if n not in hidden]


async def _load_question_bank_for_manifest(man: dict[str, Any], allow_missing: bool = False) -> dict[str, dict[str, Any]]:
    pack_keys = list(man.get("pack_keys") or [])
    question_bank: dict[str, dict[str, Any]] = {}
    if pack_keys:
        packs = await asyncio.gather(
            *[b2_storage.get_json("private", pk) for pk in pack_keys],
            return_exceptions=allow_missing,
        )
        for pack_data in packs:
            if isinstance(pack_data, dict):
                question_bank.update(pack_data)

    try:
        ov_doc = await load_overrides(fresh=False)
        if isinstance(ov_doc, dict) and ov_doc:
            for sec_val in (man.get("sections") or {}).values():
                pairs = sec_val.get("questions", []) if isinstance(sec_val, dict) else (sec_val or [])
                for pair in pairs:
                    if isinstance(pair, (list, tuple)) and len(pair) >= 2:
                        qid = str(pair[1])
                        if qid in ov_doc and isinstance(ov_doc[qid], dict) and isinstance(ov_doc[qid].get("patch"), dict):
                            base_q = dict(question_bank.get(qid) or {})
                            base_q.update(ov_doc[qid]["patch"])
                            question_bank[qid] = base_q
    except HTTPException:
        raise
    except Exception:
        pass

    return question_bank


async def _score_attempt_from_manifest(
    man: dict[str, Any],
    sec_filter: str | None,
    client_sections: dict[str, Any] | None,
    response_stream: str,
    client_time_taken: int | float | None,
    is_custom: bool = False,
) -> dict[str, Any]:
    meta = man.get("meta") or {}
    raw_sections = man.get("sections") or {}
    ordered_names = _resolve_scored_sections(man, sec_filter, client_sections)
    question_bank = await _load_question_bank_for_manifest(man, allow_missing=is_custom)
    parsed_tokens = parse_response_stream(response_stream)

    qual_set = {str(s).lower() for s in (meta.get("qualifying_sections") or [])}
    cli_sec_by_lower = {str(k).lower(): v for k, v in (client_sections or {}).items() if isinstance(v, dict)}

    total_correct = 0
    total_wrong = 0
    total_marks = 0.0
    max_total_marks = 0.0
    sum_token_time = 0
    sectional_data: dict[str, dict[str, Any]] = {}
    q_details: dict[str, dict[str, Any]] = {}
    solutions: dict[str, dict[str, Any]] = {}

    tok_idx = 0
    for s_name in ordered_names:
        sec_val = raw_sections.get(s_name)
        items = sec_val if isinstance(sec_val, list) else (sec_val or {}).get("questions", [])
        s_cor = 0
        s_wr = 0
        s_score = 0.0
        s_max = 0.0
        s_tok_time = 0
        counted_items = 0

        for entry in items:
            if not isinstance(entry, (list, tuple)) or len(entry) < 2:
                continue
            lid, quid = str(entry[0]), str(entry[1])
            raw_q = question_bank.get(quid)
            if not raw_q and is_custom:
                continue
            if not raw_q:
                raise HTTPException(status_code=503, detail=f"Question {quid} missing from question bank")

            counted_items += 1
            q_body = dict(raw_q)
            c_score = entry[2] if len(entry) >= 3 and entry[2] is not None else meta.get("correct_score", 2)
            n_score = entry[3] if len(entry) >= 4 and entry[3] is not None else meta.get("negative_score", 0.5)
            q_body["correct_score"] = c_score
            q_body["negative_score"] = n_score
            if len(entry) >= 5 and isinstance(entry[4], dict):
                for k, v in entry[4].items():
                    if v is None:
                        q_body.pop(k, None)
                    else:
                        q_body[k] = v

            cor = float(q_body.get("correct_score") if q_body.get("correct_score") is not None else 2)
            neg = float(q_body.get("negative_score") if q_body.get("negative_score") is not None else 0.5)
            ans_key = str(q_body.get("answer") or "").strip()

            ans, q_sec, _ = parsed_tokens[tok_idx] if tok_idx < len(parsed_tokens) else ("0", 0, False)
            tok_idx += 1
            q_sec = max(0, min(1800, int(q_sec or 0)))
            s_tok_time += q_sec
            sum_token_time += q_sec

            ans = str(ans or "0").strip()
            s_max += cor
            if ans and ans != "0":
                if ans_key and ans == ans_key:
                    s_cor += 1
                    s_score += cor
                    outcome = "right"
                else:
                    s_wr += 1
                    is_third = abs(neg - cor / 3.0) < 0.01
                    s_score -= (cor / 3.0) if is_third else neg
                    outcome = "wrong"
            else:
                ans = "0"
                outcome = "skip"

            q_details[lid] = {"outcome": outcome, "ans": ans, "time": q_sec}
            solutions[lid] = {
                "answer": ans_key,
                "solution_text": _fill_lang(q_body.get("solution_text")),
                "solution_image": q_body.get("solution_image") or "",
                "solution_video": q_body.get("solution_video") or "",
            }

        cli_sec = cli_sec_by_lower.get(s_name.lower())
        sec_time = s_tok_time
        if isinstance(cli_sec, dict) and cli_sec.get("timeTaken") is not None:
            try:
                sec_time = max(s_tok_time, min(86400, int(cli_sec.get("timeTaken") or 0)))
            except Exception:
                sec_time = s_tok_time

        s_score_r = round(s_score, 2)
        sectional_data[s_name] = {
            "score": s_score_r,
            "total": _num_out(s_max),
            "correct": s_cor,
            "wrong": s_wr,
            "unattempted": counted_items - (s_cor + s_wr),
            "timeTaken": sec_time,
        }

        if s_name.lower() not in qual_set:
            total_correct += s_cor
            total_wrong += s_wr
            total_marks += s_score
            max_total_marks += s_max

    try:
        raw_tt = max(0, min(86400, int(client_time_taken or 0)))
    except Exception:
        raw_tt = 0
    time_taken = min(86400, max(sum_token_time, raw_tt))

    return {
        "score": round(total_marks, 2),
        "totalMarks": _num_out(max_total_marks),
        "correct": total_correct,
        "wrong": total_wrong,
        "timeTaken": time_taken,
        "sections": sectional_data,
        "qDetails": q_details,
        "solutions": solutions,
    }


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


def _calc_percentile(rank: int, total: int) -> str:
    if total <= 0 or rank <= 0:
        return "0.00"
    if total == 1:
        return "100.00"
    return f"{(max(0, total - rank) / (total - 1) * 100):.2f}"


async def _compute_rank_and_toppers(
    quiz_id: str,
    score: float,
    time_taken: int,
    full_marks: float = 0,
    at_no: int = 1,
) -> dict[str, Any]:
    first_only_filter = {"quiz_id": f"eq.{quiz_id}", "status": "eq.completed", "at_no": "eq.1"}
    (
        (_, total_count),
        (_, higher_score_count),
        (_, tie_faster_count),
        (top_rows, _),
        (all_rows, _),
        (q_stats_rows, _),
    ) = await asyncio.gather(
        db.select(
            "attempts",
            select="id",
            filters=first_only_filter,
            limit=1,
            count_exact=True,
        ),
        db.select(
            "attempts",
            select="id",
            filters={**first_only_filter, "score": f"gt.{score}"},
            limit=1,
            count_exact=True,
        ),
        db.select(
            "attempts",
            select="id",
            filters={**first_only_filter, "score": f"eq.{score}", "time_taken": f"lt.{time_taken}"},
            limit=1,
            count_exact=True,
        ),
        db.select(
            "attempts",
            select="username,score,time_taken,correct,wrong,sections",
            filters=first_only_filter,
            order="score.desc,time_taken.asc",
            limit=10,
        ),
        db.select(
            "attempts",
            select="score,time_taken,correct,wrong",
            filters=first_only_filter,
            limit=2000,
        ),
        db.select(
            "question_stats",
            select="local_id,correct_count,wrong_count,skip_count,opt1_count,opt2_count,opt3_count,opt4_count,total_time_sec,timed_count",
            filters={"quiz_id": f"eq.{quiz_id}"},
        ),
    )

    total = total_count or 0
    is_first_attempt = int(at_no or 1) == 1
    standing_rank = (higher_score_count or 0) + (tie_faster_count or 0) + 1 if total > 0 else 0
    standing_pct = _calc_percentile(standing_rank, total)
    rank = standing_rank if is_first_attempt else 0
    percentile = standing_pct if is_first_attempt else "0.00"

    toppers = [
        {
            "name": _safe_display_name(r.get("username")),
            "score": float(r.get("score") or 0),
            "timeTaken": int(r.get("time_taken") or 0),
            "correct": int(r.get("correct") or 0),
            "wrong": int(r.get("wrong") or 0),
            "sections": r.get("sections") or {},
        }
        for r in top_rows
    ]

    threshold = full_marks * 0.25 if full_marks > 0 else float("-inf")
    serious_scores = [float(r["score"]) for r in all_rows if r.get("score") is not None and float(r["score"]) > threshold]
    if not serious_scores and all_rows:
        serious_scores = [float(r["score"]) for r in all_rows if r.get("score") is not None]
    avg_score = round(sum(serious_scores) / len(serious_scores), 2) if serious_scores else None

    times = [int(r.get("time_taken") or 0) for r in all_rows if int(r.get("time_taken") or 0) > 0]
    avg_time = round(sum(times) / len(times)) if times else None

    accs = []
    for r in all_rows:
        c = int(r.get("correct") or 0)
        w = int(r.get("wrong") or 0)
        if c + w > 0:
            accs.append(c / (c + w) * 100.0)
    avg_acc = round(sum(accs) / len(accs), 1) if accs else None

    buckets: list[dict[str, Any]] = []
    if full_marks > 0 and all_rows:
        labels = ["0–20%", "20–40%", "40–60%", "60–80%", "80–100%"]
        counts = [0, 0, 0, 0, 0]
        for r in all_rows:
            pct = max(0.0, min(100.0, float(r.get("score") or 0) / full_marks * 100.0))
            b_idx = min(4, int(pct // 20))
            counts[b_idx] += 1
        buckets = [{"label": lbl, "count": cnt} for lbl, cnt in zip(labels, counts)]

    question_stats = {
        r["local_id"]: {
            "correct": int(r.get("correct_count") or 0),
            "wrong": int(r.get("wrong_count") or 0),
            "skip": int(r.get("skip_count") or 0),
            "opt1": int(r.get("opt1_count") or 0),
            "opt2": int(r.get("opt2_count") or 0),
            "opt3": int(r.get("opt3_count") or 0),
            "opt4": int(r.get("opt4_count") or 0),
            "avgTime": (
                round(int(r.get("total_time_sec") or 0) / int(r.get("timed_count") or 1))
                if int(r.get("timed_count") or 0) > 0
                else None
            ),
        }
        for r in q_stats_rows
    }

    score_pool = sorted(
        [round(float(r["score"]), 2) for r in all_rows if r.get("score") is not None],
        reverse=True,
    )

    return {
        "rank": rank,
        "percentile": percentile,
        "isFirstAttempt": is_first_attempt,
        "projectedRank": standing_rank,
        "projectedPercentile": standing_pct,
        "total": total,
        "avgScore": avg_score,
        "avgTime": avg_time,
        "avgAcc": avg_acc,
        "topperScore": toppers[0]["score"] if toppers else float(score),
        "buckets": buckets,
        "scorePool": score_pool,
        "toppers": toppers,
        "questionStats": question_stats,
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
    req_sid = str((body.resumeState or {}).get("sessionId") or "").strip()
    if _is_session_completed(user.id, body.quizId, req_sid):
        raise HTTPException(status_code=409, detail="Attempt already submitted")

    man, _ = await _load_manifest_for_quiz(body.quizId, user.id)
    if not man:
        raise HTTPException(status_code=404, detail="Quiz not found")
    _enforce_quiz_access(man, user)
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
        "resume_state": body.resumeState,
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
        next_at_no = (int(max_rows[0]["at_no"]) + 1) if max_rows else 1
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


@router.post("/save")
async def save_attempt(body: SaveAttemptReq, user: AuthUser = Depends(require_user)):
    _mark_session_completed(user.id, body.quizId, body.sessionId.strip())
    man, sec_filter = await _load_manifest_for_quiz(body.quizId, user.id)
    if not man:
        raise HTTPException(status_code=404, detail="Quiz not found")
    _enforce_quiz_access(man, user)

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
        if paused_sid:
            _mark_session_completed(user.id, body.quizId, paused_sid)
    sid_to_store = body.sessionId.strip() or paused_sid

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
        "resume_state": {"sessionId": sid_to_store} if sid_to_store else {},
        "created_at": now_iso,
    }
    if existing_paused:
        rows = await db.update(
            "attempts",
            filters={"id": f"eq.{existing_paused[0]['id']}", "user_id": f"eq.{user.id}"},
            payload=payload,
        )
        row = rows[0]
    else:
        existing, _ = await db.select(
            "attempts",
            select="at_no",
            filters={"user_id": f"eq.{user.id}", "quiz_id": f"eq.{body.quizId}"},
            order="at_no.desc",
            limit=1,
        )
        next_at_no = (int(existing[0]["at_no"]) + 1) if existing else 1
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

    detail_source: dict[str, dict[str, Any]] = scored["qDetails"] if int(row["at_no"] or 1) == 1 else {}
    if detail_source:
        try:
            existing_qs, _ = await db.select(
                "question_stats",
                select="local_id,correct_count,wrong_count,skip_count,opt1_count,opt2_count,opt3_count,opt4_count,total_time_sec,timed_count",
                filters={"quiz_id": f"eq.{body.quizId}"},
                limit=500,
            )
            cur_map = {str(r["local_id"]): r for r in existing_qs}
            upsert_rows = []
            for lid, info in detail_source.items():
                outcome = str(info.get("outcome") or "")
                if outcome not in ("right", "wrong", "skip"):
                    continue
                ans_opt = str(info.get("ans") or "")
                q_sec = max(0, min(1800, int(info.get("time") or 0)))
                prev_row = cur_map.get(lid) or {}
                c = int(prev_row.get("correct_count") or 0) + (1 if outcome == "right" else 0)
                w = int(prev_row.get("wrong_count") or 0) + (1 if outcome == "wrong" else 0)
                s = int(prev_row.get("skip_count") or 0) + (1 if outcome == "skip" else 0)
                o1 = int(prev_row.get("opt1_count") or 0) + (1 if ans_opt == "1" else 0)
                o2 = int(prev_row.get("opt2_count") or 0) + (1 if ans_opt == "2" else 0)
                o3 = int(prev_row.get("opt3_count") or 0) + (1 if ans_opt == "3" else 0)
                o4 = int(prev_row.get("opt4_count") or 0) + (1 if ans_opt == "4" else 0)
                t_sum = int(prev_row.get("total_time_sec") or 0) + (q_sec if q_sec > 0 else 0)
                t_cnt = int(prev_row.get("timed_count") or 0) + (1 if q_sec > 0 else 0)
                upsert_rows.append(
                    {
                        "quiz_id": body.quizId,
                        "local_id": str(lid),
                        "correct_count": c,
                        "wrong_count": w,
                        "skip_count": s,
                        "opt1_count": o1,
                        "opt2_count": o2,
                        "opt3_count": o3,
                        "opt4_count": o4,
                        "total_time_sec": t_sum,
                        "timed_count": t_cnt,
                    }
                )
            if upsert_rows:
                await db.insert("question_stats", upsert_rows, upsert=True)
        except Exception:
            pass

    analytics = await _compute_rank_and_toppers(
        body.quizId,
        scored["score"],
        scored["timeTaken"],
        float(scored["totalMarks"]),
        at_no=int(row["at_no"] or 1),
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
        **analytics,
    }


@router.put("/update")
async def update_attempt(body: UpdateAttemptReq, user: AuthUser = Depends(require_user)):
    existing_rows, _ = await db.select(
        "attempts",
        select="id,at_no,status,time_taken,response_stream,sections",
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
    _enforce_quiz_access(man, user)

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
):
    return await _compute_rank_and_toppers(quiz_id, score, time_taken, total_marks, at_no=at_no)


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
    rank_pool: dict[str, list[tuple[float, int]]] = {}
    qids = list(completed_by_quiz.keys())[:100]
    if qids:
        try:
            in_expr = ",".join(qids)
            pool_rows, _ = await db.select(
                "attempts",
                select="quiz_id,score,time_taken",
                filters={"quiz_id": f"in.({in_expr})", "status": "eq.completed", "at_no": "eq.1"},
                limit=5000,
            )
            for pr in pool_rows:
                pqid = str(pr.get("quiz_id") or "")
                if pqid:
                    rank_pool.setdefault(pqid, []).append(
                        (float(pr.get("score") or 0), int(pr.get("time_taken") or 0))
                    )
        except Exception:
            pass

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
