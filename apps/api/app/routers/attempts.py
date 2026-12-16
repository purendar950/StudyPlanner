from datetime import datetime, timezone
from typing import Any
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from app.core.security import AuthUser, require_user
from app.core.supabase_db import db

router = APIRouter(prefix="/api/attempts", tags=["attempts"])


class AttemptStatusReq(BaseModel):
    attempts_key: str


class SaveAttemptReq(BaseModel):
    quizId: str
    attemptsKey: str = "default"
    score: float
    totalMarks: float = 0
    correct: int
    wrong: int
    timeTaken: int
    responseStream: str
    sections: dict[str, Any] = {}
    qOutcomes: dict[str, str] = {}
    qDetails: dict[str, dict[str, Any]] = {}


class SaveProgressReq(BaseModel):
    quizId: str
    attemptsKey: str = "default"
    score: float = 0
    totalMarks: float = 0
    correct: int = 0
    wrong: int = 0
    timeTaken: int = 0
    responseStream: str = ""
    sections: dict[str, Any] = {}
    resumeState: dict[str, Any] = {}


class UpdateAttemptReq(BaseModel):
    quizId: str
    atNo: int
    score: float
    totalMarks: float = 0
    correct: int
    wrong: int
    sections: dict[str, Any] = {}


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


async def _compute_rank_and_toppers(quiz_id: str, score: float, time_taken: int, full_marks: float = 0) -> dict[str, Any]:
    _, total_count = await db.select(
        "attempts",
        select="id",
        filters={"quiz_id": f"eq.{quiz_id}", "status": "eq.completed"},
        limit=1,
        count_exact=True,
    )
    total = total_count or 0

    _, higher_score_count = await db.select(
        "attempts",
        select="id",
        filters={"quiz_id": f"eq.{quiz_id}", "status": "eq.completed", "score": f"gt.{score}"},
        limit=1,
        count_exact=True,
    )
    _, tie_faster_count = await db.select(
        "attempts",
        select="id",
        filters={"quiz_id": f"eq.{quiz_id}", "status": "eq.completed", "score": f"eq.{score}", "time_taken": f"lt.{time_taken}"},
        limit=1,
        count_exact=True,
    )
    rank = (higher_score_count or 0) + (tie_faster_count or 0) + 1 if total > 0 else 0
    percentile = _calc_percentile(rank, total)

    top_rows, _ = await db.select(
        "attempts",
        select="username,score,time_taken,correct,wrong,sections",
        filters={"quiz_id": f"eq.{quiz_id}", "status": "eq.completed"},
        order="score.desc,time_taken.asc",
        limit=10,
    )
    toppers = [
        {
            "name": r.get("username") or "Aspirant",
            "score": float(r.get("score") or 0),
            "timeTaken": int(r.get("time_taken") or 0),
            "correct": int(r.get("correct") or 0),
            "wrong": int(r.get("wrong") or 0),
            "sections": r.get("sections") or {},
        }
        for r in top_rows
    ]

    all_rows, _ = await db.select(
        "attempts",
        select="score,time_taken,correct,wrong",
        filters={"quiz_id": f"eq.{quiz_id}", "status": "eq.completed"},
        limit=2000,
    )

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

    q_stats_rows, _ = await db.select(
        "question_stats",
        select="local_id,correct_count,wrong_count,skip_count,opt1_count,opt2_count,opt3_count,opt4_count,total_time_sec,timed_count",
        filters={"quiz_id": f"eq.{quiz_id}"},
    )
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
    existing_paused, _ = await db.select(
        "attempts",
        select="id,at_no",
        filters={"user_id": f"eq.{user.id}", "quiz_id": f"eq.{body.quizId}", "status": "eq.in_progress"},
        order="at_no.desc",
        limit=1,
    )
    now_iso = datetime.now(timezone.utc).isoformat()
    payload = {
        "username": user.username,
        "attempts_key": body.attemptsKey.lower(),
        "status": "in_progress",
        "score": round(body.score, 2),
        "total_marks": round(body.totalMarks, 2),
        "correct": body.correct,
        "wrong": body.wrong,
        "time_taken": max(0, int(body.timeTaken)),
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
    existing_paused, _ = await db.select(
        "attempts",
        select="id,at_no",
        filters={"user_id": f"eq.{user.id}", "quiz_id": f"eq.{body.quizId}", "status": "eq.in_progress"},
        order="at_no.desc",
        limit=1,
    )
    now_iso = datetime.now(timezone.utc).isoformat()
    payload = {
        "username": user.username,
        "attempts_key": body.attemptsKey.lower(),
        "status": "completed",
        "score": round(body.score, 2),
        "total_marks": round(body.totalMarks, 2),
        "correct": body.correct,
        "wrong": body.wrong,
        "time_taken": body.timeTaken,
        "response_stream": body.responseStream,
        "sections": body.sections,
        "resume_state": {},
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
    detail_source: dict[str, dict[str, Any]] = {}
    if body.qDetails:
        detail_source = body.qDetails
    elif body.qOutcomes:
        detail_source = {lid: {"outcome": oc} for lid, oc in body.qOutcomes.items()}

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

    analytics = await _compute_rank_and_toppers(body.quizId, body.score, body.timeTaken, body.totalMarks)
    return {
        "atNo": row["at_no"],
        "createdAt": row["created_at"],
        **analytics,
    }


@router.put("/update")
async def update_attempt(body: UpdateAttemptReq, user: AuthUser = Depends(require_user)):
    rows = await db.update(
        "attempts",
        filters={"user_id": f"eq.{user.id}", "quiz_id": f"eq.{body.quizId}", "at_no": f"eq.{body.atNo}"},
        payload={
            "score": round(body.score, 2),
            "correct": body.correct,
            "wrong": body.wrong,
            "sections": body.sections,
        },
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Attempt not found")
    row = rows[0]
    return await _compute_rank_and_toppers(body.quizId, body.score, int(row["time_taken"]), body.totalMarks)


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
):
    return await _compute_rank_and_toppers(quiz_id, score, time_taken, total_marks)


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

    # Batch compute real rank, percentile & topper score across all completed attempts
    rank_pool: dict[str, list[tuple[float, int]]] = {}
    qids = list(completed_by_quiz.keys())[:100]
    if qids:
        try:
            in_expr = ",".join(qids)
            pool_rows, _ = await db.select(
                "attempts",
                select="quiz_id,score,time_taken",
                filters={"quiz_id": f"in.({in_expr})", "status": "eq.completed"},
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
        my_score = float(latest.get("score") or 0)
        my_time = int(latest.get("time_taken") or 0)

        pool = rank_pool.get(qid, [])
        tot_n = len(pool)
        rank = 0
        percentile = "0.00"
        top_score: float | None = None
        if tot_n > 0:
            higher = sum(1 for s, t in pool if s > my_score or (s == my_score and t < my_time))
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
