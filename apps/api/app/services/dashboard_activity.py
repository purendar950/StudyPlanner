"""Private home summary. Only submitted attempts contribute to accuracy."""
import asyncio
from datetime import date, datetime, timedelta, timezone
from typing import Any

from app.core.supabase_db import db

_IST = timezone(timedelta(hours=5, minutes=30))
_DAY = timedelta(days=1)
_PAGE_SIZE = 500


async def _completed(user_id: str, today: date) -> dict[str, Any]:
    # /attempts/all ranks each quiz and merges reattempts. The dashboard needs
    # every submission in the last seven calendar days and the current streak.
    first = today - 6 * _DAY
    daily = {first + i * _DAY: 0 for i in range(7)}
    correct = 0
    streak = 0
    last = today
    gap = False
    offset = 0
    while True:
        rows, _ = await db.select(
            "attempts",
            select="created_at,correct,wrong",
            filters={"user_id": db.eq_(user_id), "status": "eq.completed"},
            order="created_at.desc,id.desc",
            offset=offset,
            limit=_PAGE_SIZE,
        )
        for row in rows:
            day = datetime.fromisoformat(row["created_at"].replace("Z", "+00:00")).astimezone(_IST).date()
            if day > today:
                continue
            right = int(row.get("correct") or 0)
            answered = right + int(row.get("wrong") or 0)
            if day < last - _DAY:
                gap = True
            if day < first and gap:
                break
            if not answered:
                continue
            if day >= first:
                daily[day] += answered
                correct += right
            # A streak can start today or yesterday, like My Attempts.
            if not gap and (not streak or day < last):
                streak += 1
                last = day
        else:
            if len(rows) == _PAGE_SIZE:
                offset += len(rows)
                continue
        break

    questions = sum(daily.values())
    return {
        "questions": questions,
        "accuracy": (100 * correct + questions // 2) // questions if questions else None,
        "streak": streak,
        "days": [
            {"date": day.isoformat(), "label": day.strftime("%a"), "questions": count}
            for day, count in daily.items()
        ],
    }


async def _paused(user_id: str) -> list[dict[str, Any]]:
    # On submission save_attempt updates/deletes the paused row. Never transfer
    # answers, session IDs, visited questions or arbitrary resume data to Home.
    rows, _ = await db.select(
        "attempts",
        select="quiz_id,attempts_key,created_at,resume_state",
        filters={"user_id": db.eq_(user_id), "status": "eq.in_progress"},
        order="created_at.desc,id.desc",
        limit=10,
    )
    paused: list[dict[str, Any]] = []
    seen: set[str] = set()
    for row in rows:
        quiz_id = row["quiz_id"]
        rs = row.get("resume_state")
        if not quiz_id or quiz_id in seen or not isinstance(rs, dict):
            continue
        seen.add(quiz_id)
        state = {
            k: rs[k] for k in ("answeredCount", "totalQuestions", "elapsed", "secondsLeft")
            if type(rs.get(k)) is int and rs[k] >= 0
        }
        for k in ("iface", "runMode"):
            if isinstance(rs.get(k), str):
                state[k] = rs[k][:32]
        if rs.get("secTimersLeft"):
            state["secondsLeft"] = None
        item = {
            "quizId": quiz_id,
            "quizTitle": str(rs.get("quizTitle") or "")[:200],
            "attemptsKey": str(row.get("attempts_key") or "default").lower(),
            "createdAt": row["created_at"],
            "resumeState": state,
        }
        if isinstance(rs.get("section"), str) and rs["section"]:
            item["section"] = rs["section"][:128]
        paused.append(item)
    return paused


async def dashboard_activity(user_id: str) -> dict[str, Any]:
    today = datetime.now(_IST).date()
    stats, paused = await asyncio.gather(_completed(user_id, today), _paused(user_id))
    return {"userId": user_id, **stats, "paused": paused}
