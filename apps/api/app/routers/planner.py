"""Planner API — mock scheduling (extends the planner design)."""
from __future__ import annotations

import asyncio
import json
import re
from datetime import date, datetime, timezone
from urllib.parse import parse_qs, unquote, urlparse
from uuid import uuid4

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.core.rate_limit import enforce_rate_limit
from app.core.security import AuthUser, optional_user, require_user
from app.core.supabase_db import db
from app.services import planner_catalog, planner_schedule, planner_scope

router = APIRouter(prefix="/api/planner", tags=["planner"])


class CompleteItemReq(BaseModel):
    event: str = Field(pattern="^(progress|submit)$")
    sessionId: str = ""
    atNo: int | None = None
    score: float | None = None


class RescheduleOverdueReq(BaseModel):
    planId: str = ""
    startDate: str = ""
    perDay: int = Field(default=3, ge=1, le=15)


class PullForwardReq(BaseModel):
    dryRun: bool = False


class GenerateMocksReq(BaseModel):
    planId: str
    startDate: str
    targetDate: str
    daysOfWeek: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4, 5, 6])
    mix: dict[str, int] = Field(default_factory=lambda: {"full": 0, "sectional": 0, "chapter": 0, "topic": 0})
    runMode: str = "cbt"
    interface: str = "ediquity"
    exam: str = ""
    board: str = ""


class AddMocksReq(BaseModel):
    planId: str
    exam: str = ""
    board: str = ""
    path: str = ""
    kind: str = "full"
    section: str = ""
    count: int = 1
    startDate: str = ""
    perDay: int = 1
    runMode: str = "cbt"
    interface: str = "ediquity"
    byTopic: bool = False
    dryRun: bool = False


class SelectedMockItem(BaseModel):
    id: str = Field(..., min_length=1, max_length=160)
    kind: str = "full"
    section: str = ""
    exam: str = ""
    board: str = ""


class AddSelectedMocksReq(BaseModel):
    planId: str
    items: list[SelectedMockItem] = Field(..., min_length=1, max_length=200)
    exam: str = ""
    board: str = ""
    startDate: str = ""
    perDay: int = Field(default=1, ge=1, le=10)
    sameDay: bool = False
    daysOfWeek: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4, 5, 6])
    runMode: str = "cbt"


def validate_generate_request(start: str, target: str, days: list[int], mix: dict) -> None:
    """Re-exported for tests; delegates to the pure schedule service."""
    planner_schedule.validate_generate_request(start, target, days, mix)


@router.get("/plans")
async def list_plans(user: AuthUser = Depends(require_user)) -> list[dict]:
    """Minimal plan list for the mock scheduler UI (base planner plan extends this)."""
    if user is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    try:
        rows, _ = await db.select("planner_plans", filters={"user_id": f"eq.{user.id}"}, order="created_at.desc")
        return rows
    except Exception:
        return []  # base planner tables may not exist yet on this deployment


_AK_LABELS = {
    "cgl": "CGL", "chsl": "CHSL", "mts": "MTS", "steno": "Steno", "cpo": "CPO",
    "selection-post": "SSC Phase", "ssc-sub": "SSC PYQ", "exam-ssc-sub": "SSC PYQ",
    "ssc-sub-top": "SSC Top", "challenge-75": "75 Days",
    "group-d": "Group D", "ntpc": "NTPC", "ntpcg": "NTPC", "ntpc-ug": "NTPC UG",
    "alp": "ALP", "rrb-je": "RRB JE", "rrb-technician-gr1": "Tech Gr I",
    "rrb-technician-gr3": "Technician", "rrb-section-controller": "RRB",
    "rrb-sub": "RRB PYQ", "rrb-sci-chapter": "RRB Science", "rrb-gc-maths": "RRB Maths",
    "gd": "GD", "delhi-police": "Delhi Police", "dp-head-constable": "DP Head Constable",
    "cop": "UP Police COP",
}

_BOARD_LABELS = {
    "ssc": "SSC", "railway": "Railway", "ib": "IB", "dsssb": "DSSSB", "up-police": "UP Police",
}


def _exam_label_from_url(url: str) -> str:
    """Display exam label from a test URL's attempts key (?ak=...) or board (?b=...)."""
    try:
        qs = parse_qs(urlparse(url or "").query)
    except (TypeError, ValueError):
        return ""
    ak = (qs.get("ak", [""])[0] or "").strip().lower()
    if ak:
        return _AK_LABELS.get(ak) or ak.replace("-", " ").upper()
    board = (qs.get("b", [""])[0] or "").strip().lower()
    if board:
        return _BOARD_LABELS.get(board) or board.replace("-", " ").upper()
    return ""


def _effective_attempt_quiz_id(quiz_id: str, section: str = "") -> str:
    """Compute the attempts.quiz_id stored by test/page.tsx for a full or sectional mock."""
    qid = str(quiz_id or "").strip()
    sec = str(section or "").strip()
    if not qid or not sec or sec.startswith("{"):
        return qid
    slug = re.sub(r"\s+", "", sec).lower()
    return f"{qid}-{slug}" if slug else qid


def _like_prefix_filter(prefix: str) -> str:
    escaped = str(prefix).replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_").replace("*", "")
    return f"ilike.{escaped}*"


async def _attempted_markers(user_id: str) -> set[tuple[str, str]]:
    """Completed attempts, in the form planner_scope.is_scheduled understands."""
    try:
        rows, _ = await db.select(
            "attempts", select="quiz_id",
            filters={"user_id": f"eq.{user_id}", "status": "eq.completed"},
            order="created_at.desc", limit=5000,
        )
    except Exception:
        return set()
    return {("@attempted", str(r.get("quiz_id") or "").strip().lower()) for r in rows}


def _item_out(r: dict) -> dict:
    """Shape a planner_items row for the UI, including manual-task preferences.

    planner_items has no exam/time columns, so manual tasks keep those two
    preferences as a tiny JSON object in the free-text `section` column.
    """
    meta: dict = {}
    raw_section = r.get("section") or ""
    if isinstance(raw_section, str) and raw_section.startswith("{"):
        try:
            parsed = json.loads(raw_section)
            if isinstance(parsed, dict):
                meta = parsed
        except (TypeError, ValueError):
            meta = {}
    return {
        **r,
        "title": r.get("title") or r.get("task") or "Mock",
        "date": r.get("scheduled_date"),
        "duration": f"{r.get('duration_min')}m" if r.get("duration_min") else "",
        "exam": meta.get("exam") or r.get("exam") or r.get("category") or _exam_label_from_url(str(r.get("test_url") or "")) or "General",
        "time": meta.get("time") or r.get("time_slot") or r.get("time") or "Anytime",
    }


def _reconcile_rows_with_attempts(rows: list[dict], attempts: list[dict]) -> tuple[list[dict], list[tuple[str, dict]]]:
    """Attach completed attempt scores/at_no (including sectionals) to planner rows."""
    by_qid: dict[str, list[dict]] = {}
    for a in attempts or []:
        aq = str(a.get("quiz_id") or "").strip().lower()
        if aq:
            by_qid.setdefault(aq, []).append(a)
    # Newest completed attempt first per quiz_id
    for arr in by_qid.values():
        arr.sort(key=lambda a: (str(a.get("created_at") or ""), int(a.get("at_no") or 0)), reverse=True)

    out: list[dict] = []
    to_persist: list[tuple[str, dict]] = []
    for r in rows:
        row = dict(r)
        qid = str(row.get("quiz_id") or "").strip()
        if qid and not qid.startswith(("custom:", "yt:")):
            raw_sec = str(row.get("section") or "")
            sec = "" if raw_sec.startswith("{") else raw_sec
            expected = _effective_attempt_quiz_id(qid, sec).lower()
            candidates = by_qid.get(expected, [])
            if candidates:
                latest = candidates[0]
                try:
                    latest_score = float(latest.get("score") or 0)
                except (TypeError, ValueError):
                    latest_score = 0.0
                latest_at_no = int(latest.get("at_no") or 0) or None
                latest_rs = latest.get("resume_state") if isinstance(latest.get("resume_state"), dict) else {}
                latest_sid = str(latest_rs.get("sessionId") or "")
                item_created = str(row.get("created_at") or "")
                att_created = str(latest.get("created_at") or "")
                attempted_after_schedule = not item_created or not att_created or att_created >= item_created

                if row.get("attempt_score") is None and (attempted_after_schedule or row.get("status") == "done"):
                    patch = {
                        "status": "done",
                        "completion_source": "attempt",
                        "attempt_score": latest_score,
                        "attempt_at_no": latest_at_no,
                        "completed_at": att_created or datetime.now(timezone.utc).isoformat(),
                    }
                    if latest_sid:
                        patch["attempt_session_id"] = latest_sid
                    row.update(patch)
                    if row.get("id"):
                        to_persist.append((str(row["id"]), patch))
                elif row.get("attempt_score") is None:
                    # Attempt existed before adding to planner: expose latest score without auto-closing the new task
                    row["latest_attempt_score"] = latest_score
                    row["latest_attempt_at_no"] = latest_at_no
        out.append(_item_out(row))
    return out, to_persist


@router.get("/items")
async def list_items(planId: str = "", user: AuthUser = Depends(require_user)) -> list[dict]:
    if user is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    try:
        filters = {"user_id": f"eq.{user.id}"}
        if planId:
            filters["plan_id"] = f"eq.{planId}"
        rows, _ = await db.select("planner_items", filters=filters, order="scheduled_date.asc", limit=2000)
        needs_sync = any(
            str(r.get("quiz_id") or "")
            and not str(r.get("quiz_id") or "").startswith(("custom:", "yt:"))
            and (r.get("attempt_score") is None or r.get("status") != "done")
            for r in rows
        )
        attempts: list[dict] = []
        if needs_sync:
            try:
                attempts, _ = await db.select(
                    "attempts",
                    select="quiz_id,score,at_no,status,created_at,resume_state",
                    filters={"user_id": f"eq.{user.id}", "status": "eq.completed"},
                    order="created_at.desc",
                    limit=1000,
                )
            except Exception:
                attempts = []
        items, to_persist = _reconcile_rows_with_attempts(rows, attempts)
        if to_persist:
            async def _persist_one(item_id: str, patch: dict) -> None:
                try:
                    await db.update("planner_items", {"id": f"eq.{item_id}", "user_id": f"eq.{user.id}"}, patch)
                except Exception:
                    pass

            await asyncio.gather(*(_persist_one(iid, patch) for iid, patch in to_persist[:30]))
        # A paused test shows as In Progress (display only)
        if any(i.get("status") == "todo" for i in items):
            try:
                paused_rows, _ = await db.select(
                    "attempts", select="quiz_id,status",
                    filters={"user_id": f"eq.{user.id}", "status": "eq.in_progress"}, limit=500,
                )
            except Exception:
                paused_rows = []
            paused = {str(a.get("quiz_id") or "").lower() for a in paused_rows if a.get("status") == "in_progress"}
            for i in items:
                sec = str(i.get("section") or "")
                sec = "" if sec.startswith("{") else sec
                key = _effective_attempt_quiz_id(str(i.get("quiz_id") or ""), sec).lower()
                if i.get("status") == "todo" and key in paused:
                    i["status"] = "in_progress"
        return items
    except Exception:
        return []


def _clamp_duration(value: object) -> int:
    try:
        n = int(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return 60
    return max(5, min(480, n))


@router.post("/items")
async def create_item(body: dict, user: AuthUser = Depends(require_user)) -> dict:
    """Create a manual (non-mock) planner task on a plan owned by the caller."""
    if user is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    title = str(body.get("title") or "").strip()
    if not title:
        raise HTTPException(status_code=400, detail="Title is required")
    plan_id = str(body.get("planId") or body.get("plan_id") or "").strip()
    if not plan_id:
        raise HTTPException(status_code=400, detail="planId is required")
    await enforce_rate_limit("planner_item_create", user.id, limit=60, window_sec=60.0)
    plans, _ = await db.select("planner_plans", filters={"id": f"eq.{plan_id}", "user_id": f"eq.{user.id}"}, limit=1)
    if not plans:
        raise HTTPException(status_code=404, detail="Plan not found")
    status = str(body.get("status") or "todo")
    if status not in {"todo", "in_progress", "done"}:
        status = "todo"
    priority = str(body.get("priority") or "medium")
    if priority not in {"low", "medium", "high"}:
        priority = "medium"
    scheduled = str(body.get("date") or planner_schedule.today_ist().isoformat())[:10]
    if len(scheduled) != 10 or scheduled[4] != "-" or scheduled[7] != "-":
        scheduled = planner_schedule.today_ist().isoformat()
    exam = str(body.get("exam") or "").strip()[:20] or "General"
    time_slot = str(body.get("time") or "").strip()[:40] or "Anytime"
    row = {
        "plan_id": plan_id,
        "user_id": user.id,
        "quiz_id": f"custom:{uuid4()}",
        "section": json.dumps({"exam": exam, "time": time_slot}),
        "title": title[:200],
        "test_url": "",
        "scheduled_date": scheduled,
        "status": status,
        "priority": priority,
        "duration_min": _clamp_duration(body.get("durationMin")),
        "notes": str(body.get("notes") or "")[:2000],
        "source": "manual",
        "mock_kind": "custom",
    }
    created = await db.insert("planner_items", row)
    return _item_out(created[0]) if created else _item_out(row)


async def _sync_course_video_completion(user_id: str, row: dict, completed: bool) -> None:
    """2-way sync: marking a scheduled YouTube lecture done/todo in Planner updates course_videos."""
    qid = str(row.get("quiz_id") or "")
    test_url = str(row.get("test_url") or "")
    if not (qid.startswith("yt:") or row.get("source") == "course"):
        return
    m = re.search(r"/courses/([^/?#]+)\?.*?\bvideo=([^&#]+)", test_url)
    if not m:
        return
    enroll_id, vid = unquote(m.group(1)), unquote(m.group(2))
    now_iso = datetime.now(timezone.utc).isoformat()
    try:
        await db.update(
            "course_videos",
            {
                "enrollment_id": f"eq.{enroll_id}",
                "user_id": f"eq.{user_id}",
                "youtube_video_id": f"eq.{vid}",
            },
            {"completed": completed, "completed_at": now_iso if completed else None},
        )
    except Exception:
        pass


@router.patch("/items/{item_id}")
async def patch_item(item_id: str, body: dict, user: AuthUser = Depends(require_user)) -> dict:
    if user is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    allowed: dict = {}
    if "status" in body:
        st = str(body["status"] or "")
        if st not in {"todo", "in_progress", "done"}:
            raise HTTPException(status_code=400, detail="Invalid status")
        allowed["status"] = st
        allowed["completed_at"] = datetime.now(timezone.utc).isoformat() if st == "done" else None
    if "priority" in body:
        pr = str(body["priority"] or "")
        if pr not in {"low", "medium", "high"}:
            raise HTTPException(status_code=400, detail="Invalid priority")
        allowed["priority"] = pr
    if "scheduled_date" in body:
        sd = str(body["scheduled_date"] or "")[:10]
        if len(sd) != 10 or sd[4] != "-" or sd[7] != "-":
            raise HTTPException(status_code=400, detail="scheduled_date must be YYYY-MM-DD")
        allowed["scheduled_date"] = sd
    if "title" in body:
        t = str(body["title"] or "").strip()[:200]
        if not t:
            raise HTTPException(status_code=400, detail="Title cannot be empty")
        allowed["title"] = t
    if "notes" in body:
        allowed["notes"] = str(body["notes"] or "")[:2000]
    if "duration_min" in body:
        allowed["duration_min"] = _clamp_duration(body["duration_min"])
    if "sort_order" in body:
        try:
            allowed["sort_order"] = int(body["sort_order"])
        except (TypeError, ValueError):
            pass
    if not allowed:
        raise HTTPException(status_code=400, detail="Nothing to update")
    rows, _ = await db.select("planner_items", filters={"id": f"eq.{item_id}", "user_id": f"eq.{user.id}"}, limit=1)
    if not rows:
        raise HTTPException(status_code=404, detail="Item not found")
    updated = await db.update("planner_items", {"id": f"eq.{item_id}"}, allowed)
    if "status" in allowed:
        await _sync_course_video_completion(user.id, rows[0], allowed["status"] == "done")
    return _item_out(updated[0]) if updated else _item_out({**rows[0], **allowed})


@router.post("/items/{item_id}/pull-forward")
async def pull_forward(item_id: str, body: PullForwardReq, user: AuthUser = Depends(require_user)) -> dict:
    """After an early finish, slide the rest of that series into the freed slot."""
    own = {"user_id": f"eq.{user.id}"}
    rows, _ = await db.select("planner_items", filters={"id": f"eq.{item_id}", **own}, limit=1)
    if not rows:
        raise HTTPException(status_code=404, detail="Item not found")
    item = rows[0]
    today = planner_schedule.today_ist().isoformat()
    planned = str(item.get("scheduled_date") or "")[:10]
    if item.get("status") != "done" or planned <= today:
        return {"moves": []}
    siblings, _ = await db.select(
        "planner_items", filters={"plan_id": f"eq.{item.get('plan_id')}", **own}, limit=5000
    )
    position: dict[str, int] = {}
    course = re.search(r"/courses/([^/?#]+)", str(item.get("test_url") or ""))
    if course:
        videos, _ = await db.select(
            "course_videos", select="youtube_video_id,position",
            filters={"enrollment_id": f"eq.{course.group(1)}", **own}, limit=500,
        )
        position = {str(v["youtube_video_id"]): int(v.get("position") or 0) for v in videos}
    moves = planner_schedule.plan_pull_forward(item, siblings, position)
    if body.dryRun or not moves:
        return {"moves": moves}
    await enforce_rate_limit("planner_reschedule", user.id, limit=15, window_sec=60.0)
    # The finished item takes today's date, so a repeat call cannot shift the series twice
    moves = moves + [{"id": item_id, "from": planned, "to": today}]
    for m in moves:
        await db.update("planner_items", {"id": f"eq.{m['id']}", **own}, {"scheduled_date": m["to"]})
    return {"moves": moves}


@router.post("/reschedule-overdue")
async def reschedule_overdue(body: RescheduleOverdueReq, user: AuthUser = Depends(require_user)) -> dict:
    """Shift overdue todo/in_progress tasks forward from today (or startDate) respecting daily load."""
    if user is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    await enforce_rate_limit("planner_reschedule", user.id, limit=15, window_sec=60.0)
    try:
        start_raw = str(body.startDate or "").strip()[:10] or planner_schedule.today_ist().isoformat()
        start_dt = max(date.fromisoformat(start_raw), planner_schedule.today_ist())
    except ValueError:
        raise HTTPException(status_code=400, detail="startDate must be YYYY-MM-DD") from None

    filters = {"user_id": f"eq.{user.id}"}
    if body.planId:
        filters["plan_id"] = f"eq.{body.planId}"
    rows, _ = await db.select("planner_items", filters=filters, order="scheduled_date.asc", limit=2000)
    moves = planner_schedule.plan_overdue_reschedule(rows, start_date=start_dt, per_day=body.perDay)
    if not moves:
        return {"ok": True, "moved": 0, "startDate": start_dt.isoformat()}

    sem = asyncio.Semaphore(8)

    async def _move_one(iid: str, new_date: str) -> None:
        async with sem:
            await db.update(
                "planner_items",
                {"id": f"eq.{iid}", "user_id": f"eq.{user.id}"},
                {"scheduled_date": new_date},
            )

    await asyncio.gather(*(_move_one(iid, new_date) for iid, new_date in moves))
    return {"ok": True, "moved": len(moves), "startDate": start_dt.isoformat()}


@router.delete("/items/{item_id}")
async def delete_item(item_id: str, user: AuthUser = Depends(require_user)) -> dict:
    if user is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    rows, _ = await db.select("planner_items", filters={"id": f"eq.{item_id}", "user_id": f"eq.{user.id}"}, limit=1)
    if not rows:
        raise HTTPException(status_code=404, detail="Item not found")
    await db.delete("planner_items", {"id": f"eq.{item_id}"})
    return {"deleted": item_id}


@router.post("/plans")
async def create_plan(body: dict, user: AuthUser = Depends(require_user)) -> dict:
    """Create a minimal study plan for the mock scheduler."""
    if user is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    await enforce_rate_limit("planner_create", user.id, limit=10, window_sec=60.0)
    row = {
        "user_id": user.id,
        "title": str(body.get("title") or "My Study Plan"),
        "exam": str(body.get("exam") or "cgl"),
        "board": str(body.get("board") or "ssc"),
        "attempts_key": str(body.get("attemptsKey") or "default"),
        "start_date": str(body.get("startDate") or planner_schedule.today_ist().isoformat()),
        "target_date": body.get("targetDate") or None,
        "tests_per_day": 1,
        "status": "active",
    }
    rows = await db.insert("planner_plans", row)
    return rows[0] if rows else {}


@router.get("/mock-options")
async def get_mock_options(
    exam: str = "",
    board: str = "",
    user: AuthUser = Depends(require_user),
) -> dict:
    if user is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    return await planner_catalog.build_mock_options(exam=exam, board=board, user=user)


@router.post("/plans/preview-mocks")
async def preview_mocks(body: GenerateMocksReq, user: AuthUser = Depends(require_user)) -> dict:
    """Dry-run of generate-mocks: the exact same pool, exclusions and dates, no writes."""
    if user is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    await enforce_rate_limit("planner_generate", user.id, limit=12, window_sec=60.0)
    try:
        planner_schedule.validate_generate_request(body.startDate, body.targetDate, body.daysOfWeek, body.mix)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    rows, _ = await db.select("planner_plans", filters={"id": f"eq.{body.planId}", "user_id": f"eq.{user.id}"}, limit=1)
    if not rows:
        raise HTTPException(status_code=404, detail="Plan not found")
    plan = rows[0]
    exam = body.exam or str(plan.get("exam") or "")
    board = body.board or str(plan.get("board") or "")
    pool = await planner_catalog.build_mock_options(exam=exam, board=board, user=user)
    flat = [e for k in planner_schedule.KINDS for e in pool.get(k, [])]
    for e in flat:
        e["run"] = body.runMode or e.get("run", "cbt")
        e["testUrl"] = planner_catalog.build_test_url(e)
    item_rows, _ = await db.select("planner_items", filters={"user_id": f"eq.{user.id}"}, limit=5000)
    existing = [planner_schedule.identity_from_row(r) for r in item_rows]
    attempted = (set(), await _attempted_markers(user.id))
    flat = [e for e in flat if not planner_scope.is_scheduled(e, attempted)]
    today = planner_schedule.today_ist().isoformat()
    start = max(body.startDate, today)
    scheduled = planner_schedule.distribute(start, body.targetDate, body.daysOfWeek, body.mix, flat, existing)[:200]
    return {"items": [{"date": s["date"], "title": s["entry"].get("title", ""), "kind": s["entry"].get("kind", ""),
                       "id": s["entry"].get("id", ""), "section": s["entry"].get("section", "")} for s in scheduled]}


@router.post("/plans/generate-mocks")
async def generate_mocks(body: GenerateMocksReq, user: AuthUser = Depends(require_user)) -> dict:
    """Generate a dated mock schedule for a plan owned by the caller."""
    if user is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    await enforce_rate_limit("planner_generate", user.id, limit=12, window_sec=60.0)
    try:
        planner_schedule.validate_generate_request(body.startDate, body.targetDate, body.daysOfWeek, body.mix)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    rows, _ = await db.select("planner_plans", filters={"id": f"eq.{body.planId}", "user_id": f"eq.{user.id}"}, limit=1)
    plan = rows[0] if rows else None
    if not plan:
        raise HTTPException(status_code=404, detail="Plan not found")

    # I6: UI-supplied exam/board win, so preview and generated schedule use the same catalog.
    exam = body.exam or str(plan.get("exam") or "")
    board = body.board or str(plan.get("board") or "")
    pool = await planner_catalog.build_mock_options(exam=exam, board=board, user=user)
    flat = [e for k in planner_schedule.KINDS for e in pool.get(k, [])]
    for e in flat:
        e["run"] = body.runMode or e.get("run", "cbt")
        e["testUrl"] = planner_catalog.build_test_url(e)

    item_rows, _ = await db.select("planner_items", filters={"user_id": f"eq.{user.id}"}, limit=5000)
    existing = [planner_schedule.identity_from_row(r) for r in item_rows]
    attempted = (set(), await _attempted_markers(user.id))
    flat = [e for e in flat if not planner_scope.is_scheduled(e, attempted)]
    # I4: never write into the past; cap total items at a sane limit
    today = planner_schedule.today_ist().isoformat()
    start = max(body.startDate, today)
    scheduled = planner_schedule.distribute(start, body.targetDate, body.daysOfWeek, body.mix, flat, existing)
    scheduled = scheduled[:200]

    items: list[dict] = []
    skipped: list[dict] = []
    for s in scheduled:
        e = s["entry"]
        if not e.get("id"):
            skipped.append({"reason": "no quiz id", "id": e.get("title", "")})
            continue
        row = {
            "plan_id": body.planId,
            "user_id": user.id,
            "quiz_id": e["id"],
            "section": e.get("section", ""),
            "title": e.get("title", "Mock"),
            "test_url": e.get("testUrl", ""),
            "scheduled_date": s["date"],
            "status": "todo",
            "priority": "medium",
            "source": "test",
            "mock_kind": e.get("kind", "full"),
            "catalog_path": e.get("catalogPath", ""),
        }
        try:
            created_rows = await db.insert("planner_items", row)
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code == 409:  # unique (plan_id, quiz_id, section, date)
                skipped.append({"reason": "duplicate on this date", "id": e["id"]})
                continue
            raise
        if created_rows:
            created = created_rows[0]
            updated = await db.update("planner_items", {"id": f"eq.{created['id']}"}, {
                "test_url": planner_schedule.with_pi(row["test_url"], created["id"])
            })
            items.append(updated[0] if updated else created)
        else:
            skipped.append({"reason": "write failed", "id": e["id"]})
    return {"items": items, "skipped": skipped}


@router.get("/catalog-scope")
async def get_catalog_scope(
    exam: str = "",
    board: str = "",
    path: str = "",
    user: AuthUser | None = Depends(optional_user),
) -> dict:
    """Test types + availability inside a mocks-page catalog folder or series."""
    exam_l = str(exam or "").strip().lower()
    board_l = str(board or "").strip().lower() or "ssc"
    if not exam_l:
        raise HTTPException(status_code=400, detail="exam is required")
    await enforce_rate_limit(
        "planner_scope", user.id if user else "anonymous", limit=240, window_sec=60.0
    )
    path_ids = [seg.strip() for seg in str(path or "").split("/") if seg.strip()]
    try:
        scope = await planner_scope.load_scope(exam_l, board_l, path_ids)
    except planner_scope.ScopeNotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    existing_rows: list[dict] = []
    if user is not None:
        try:
            rows, _ = await db.select(
                "planner_items", filters={"user_id": f"eq.{user.id}"}, limit=5000
            )
            existing_rows = rows
        except Exception:
            existing_rows = []
    existing = planner_scope.existing_index(existing_rows)
    if user is not None:
        existing[1].update(await _attempted_markers(user.id))
    return planner_scope.scope_payload(
        scope, exam=exam_l, board=board_l, user=user, existing=existing
    )


async def _insert_mock_rows(rows: list[dict]) -> tuple[list[dict], list[dict]]:
    """Insert scheduled rows in one batch; fall back to per-row inserts on a 409."""
    skipped: list[dict] = []
    if not rows:
        return [], skipped
    try:
        created = await db.insert("planner_items", rows)
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code != 409:
            raise
        created = None
    if isinstance(created, list) and len(created) == len(rows):
        return created, skipped

    created = []
    for row in rows:
        try:
            got = await db.insert("planner_items", row)
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code == 409:  # unique (plan_id, quiz_id, section, date)
                skipped.append({
                    "reason": "duplicate on this date", "id": row["quiz_id"], "title": row.get("title", ""),
                })
                continue
            raise
        if got:
            created.append(got[0])
        else:
            skipped.append({"reason": "write failed", "id": row["quiz_id"], "title": row.get("title", "")})
    return created, skipped


async def _attach_plan_item_urls(created: list[dict], rows: list[dict]) -> list[dict]:
    """Append pi=<planner item id> to each inserted row's test URL."""
    if not created:
        return []
    base_by_key = {
        (str(r["quiz_id"]), str(r.get("section") or ""), str(r["scheduled_date"])): str(r.get("test_url") or "")
        for r in rows
    }
    pairs: list[tuple[dict, str]] = []
    for c in created:
        key = (str(c.get("quiz_id") or ""), str(c.get("section") or ""), str(c.get("scheduled_date") or ""))
        base = base_by_key.get(key) or str(c.get("test_url") or "")
        item_id = str(c.get("id") or "")
        url = planner_schedule.with_pi(base, item_id) if base and item_id else base
        pairs.append((c, url))

    sem = asyncio.Semaphore(8)

    async def update_one(row: dict, url: str) -> dict:
        item_id = str(row.get("id") or "")
        if not item_id or url == str(row.get("test_url") or ""):
            return {**row, "test_url": url}
        try:
            async with sem:
                updated = await db.update("planner_items", {"id": f"eq.{item_id}"}, {"test_url": url})
            return updated[0] if updated else {**row, "test_url": url}
        except Exception:
            return {**row, "test_url": url}

    return list(await asyncio.gather(*(update_one(c, url) for c, url in pairs)))


@router.post("/plans/add-mocks")
async def add_mocks(body: AddMocksReq, user: AuthUser = Depends(require_user)) -> dict:
    """Add mocks from a catalog folder/series to a plan, starting on a chosen day."""
    if user is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    await enforce_rate_limit(
        "planner_scope" if body.dryRun else "planner_add_mocks",
        user.id, limit=240 if body.dryRun else 20, window_sec=60.0,
    )
    plan_id = str(body.planId or "").strip()
    if not plan_id:
        raise HTTPException(status_code=400, detail="planId is required")
    kind = str(body.kind or "full").strip().lower()
    if kind not in planner_schedule.KINDS:
        raise HTTPException(status_code=400, detail="Unknown mock kind")
    count = int(body.count)
    if count < 1 or count > planner_scope.MAX_SCHEDULE_COUNT:
        raise HTTPException(
            status_code=400,
            detail=f"count must be between 1 and {planner_scope.MAX_SCHEDULE_COUNT}",
        )
    per_day = max(1, min(int(body.perDay or 1), planner_scope.MAX_PER_DAY))
    try:
        start_raw = str(body.startDate or "").strip()[:10] or planner_schedule.today_ist().isoformat()
        start = max(date.fromisoformat(start_raw), planner_schedule.today_ist())  # never schedule into the past
    except ValueError:
        raise HTTPException(status_code=400, detail="startDate must be YYYY-MM-DD") from None

    rows, _ = await db.select(
        "planner_plans", filters={"id": f"eq.{plan_id}", "user_id": f"eq.{user.id}"}, limit=1
    )
    plan = rows[0] if rows else None
    if not plan:
        raise HTTPException(status_code=404, detail="Plan not found")

    exam = str(body.exam or plan.get("exam") or "").strip().lower()
    board = str(body.board or plan.get("board") or "").strip().lower() or "ssc"
    if not exam:
        raise HTTPException(status_code=400, detail="exam is required")
    path_ids = [seg.strip() for seg in str(body.path or "").split("/") if seg.strip()]
    try:
        scope = await planner_scope.load_scope(exam, board, path_ids)
    except planner_scope.ScopeNotFound as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    entries = planner_scope.collect_entries(scope)
    item_rows, _ = await db.select(
        "planner_items", filters={"user_id": f"eq.{user.id}"}, limit=5000
    )
    existing = planner_scope.existing_index(item_rows)
    existing[1].update(await _attempted_markers(user.id))
    candidates = planner_scope.available_entries(
        entries, kind=kind, section=body.section, existing=existing
    )
    picked = candidates[:count]
    if body.byTopic:
        picked = planner_scope.drop_mixed(candidates)[:planner_scope.MAX_SCHEDULE_COUNT]
    if not picked:
        return {
            "items": [], "skipped": [], "requested": count,
            "available": len(candidates), "scheduled": 0,
        }

    if body.byTopic:
        dates = planner_schedule.schedule_by_topic(start, picked, per_day)
    else:
        dates = planner_scope.schedule_dates(start, len(picked), per_day)
    if body.dryRun:
        return {
            "items": [{"date": d, "title": e.get("title", "")} for d, e in zip(dates, picked)],
            "skipped": [], "requested": count, "available": len(candidates), "scheduled": 0,
        }
    new_rows = planner_scope.build_item_rows(
        plan_id=plan_id,
        user_id=user.id,
        scheduled=list(zip(dates, picked)),
        run_mode=body.runMode or "cbt",
    )
    created, skipped = await _insert_mock_rows(new_rows)
    final = await _attach_plan_item_urls(created, new_rows)
    return {
        "items": [_item_out(r) for r in final],
        "skipped": skipped,
        "requested": count,
        "available": len(candidates),
        "scheduled": len(final),
    }


@router.post("/plans/add-selected")
async def add_selected_mocks(body: AddSelectedMocksReq, user: AuthUser = Depends(require_user)) -> dict:
    """Add exact user-selected catalog mocks to a plan (server-verified against catalog)."""
    if user is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    await enforce_rate_limit("planner_add_selected", user.id, limit=20, window_sec=60.0)
    plan_id = str(body.planId or "").strip()
    if not plan_id:
        raise HTTPException(status_code=400, detail="planId is required")
    rows, _ = await db.select(
        "planner_plans", filters={"id": f"eq.{plan_id}", "user_id": f"eq.{user.id}"}, limit=1
    )
    plan = rows[0] if rows else None
    if not plan:
        raise HTTPException(status_code=404, detail="Plan not found")

    try:
        start_raw = str(body.startDate or "").strip()[:10] or planner_schedule.today_ist().isoformat()
        start = max(date.fromisoformat(start_raw), planner_schedule.today_ist())
    except ValueError:
        raise HTTPException(status_code=400, detail="startDate must be YYYY-MM-DD") from None

    default_exam = str(body.exam or plan.get("exam") or "cgl").strip().lower()
    default_board = str(body.board or plan.get("board") or "ssc").strip().lower()

    # Load authoritative catalog entries once per unique (exam, board) pair
    pairs = {
        (str(it.exam or default_exam).strip().lower(), str(it.board or default_board).strip().lower())
        for it in body.items
    }
    catalog_by_pair: dict[tuple[str, str], dict[tuple[str, str, str], dict]] = {}
    for ex, bd in pairs:
        pool = await planner_catalog.build_mock_options(exam=ex, board=bd, user=user)
        idx: dict[tuple[str, str, str], dict] = {}
        for kind_name in planner_schedule.KINDS:
            for e in pool.get(kind_name, []):
                k = (str(e.get("id") or ""), kind_name, str(e.get("section") or "").strip().lower())
                idx.setdefault(k, e)
                # Fallback lookup ignoring kind if caller passed slightly different kind label
                idx.setdefault((str(e.get("id") or ""), "", str(e.get("section") or "").strip().lower()), e)
        catalog_by_pair[(ex, bd)] = idx

    item_rows, _ = await db.select("planner_items", filters={"user_id": f"eq.{user.id}"}, limit=5000)
    used_pairs = {
        (str(r.get("quiz_id") or ""), str(r.get("section") or "").strip().lower())
        for r in item_rows
        if r.get("quiz_id")
    }

    picked: list[dict] = []
    skipped: list[dict] = []
    seen_req: set[tuple[str, str]] = set()
    for it in body.items:
        ex = str(it.exam or default_exam).strip().lower()
        bd = str(it.board or default_board).strip().lower()
        kind_l = str(it.kind or "full").strip().lower()
        sec_l = str(it.section or "").strip().lower()
        idx = catalog_by_pair.get((ex, bd), {})
        entry = idx.get((it.id, kind_l, sec_l)) or idx.get((it.id, "", sec_l))
        if not entry:
            skipped.append({"reason": "not found in catalog", "id": it.id})
            continue
        pk = (str(entry["id"]), str(entry.get("section") or "").strip().lower())
        if pk in seen_req or pk in used_pairs:
            skipped.append({"reason": "already scheduled", "id": entry["id"], "title": entry.get("title", "")})
            continue
        seen_req.add(pk)
        picked.append({**entry, "run": body.runMode or entry.get("run", "cbt")})

    if not picked:
        return {"items": [], "skipped": skipped, "requested": len(body.items), "scheduled": 0}

    dates = planner_schedule.assign_selected_dates(
        count=len(picked),
        start_date=start,
        per_day=body.perDay,
        days_of_week=body.daysOfWeek,
        same_day=body.sameDay,
    )
    new_rows = [
        {
            "plan_id": plan_id,
            "user_id": user.id,
            "quiz_id": e["id"],
            "section": e.get("section", ""),
            "title": str(e.get("title") or "Mock")[:200],
            "test_url": planner_catalog.build_test_url(e),
            "scheduled_date": sched_d,
            "status": "todo",
            "priority": "medium",
            "source": "test",
            "mock_kind": e.get("kind", "full"),
            "catalog_path": e.get("catalogPath", ""),
        }
        for sched_d, e in zip(dates, picked)
    ]
    created, insert_skipped = await _insert_mock_rows(new_rows)
    final = await _attach_plan_item_urls(created, new_rows)
    return {
        "items": [_item_out(r) for r in final],
        "skipped": skipped + insert_skipped,
        "requested": len(body.items),
        "scheduled": len(final),
    }


@router.post("/items/{item_id}/complete")
async def complete_item(item_id: str, body: CompleteItemReq, user: AuthUser = Depends(require_user)) -> dict:
    """Mark a scheduled mock in_progress (progress) or done (submit). Fire-and-forget safe."""
    if user is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    rows, _ = await db.select("planner_items", filters={
        "id": f"eq.{unquote(item_id)}", "user_id": f"eq.{user.id}"
    }, limit=1)
    if not rows:
        raise HTTPException(status_code=404, detail="Item not found")
    row = rows[0]
    await enforce_rate_limit("planner_complete", f"{user.id}:{item_id}", limit=30, window_sec=60.0)

    if body.event == "progress":
        if row.get("status") == "todo":
            updated = await db.update("planner_items", {"id": f"eq.{item_id}"}, {"status": "in_progress"})
            return updated[0] if updated else row
        return row

    # I5: verify a real completed attempt for this user + effective quiz id before
    # granting an attempt-linked completion. Client-supplied score is never trusted.
    matched = None
    row_quiz = str(row.get("quiz_id") or "").strip()
    raw_sec = str(row.get("section") or "")
    row_sec = "" if raw_sec.startswith("{") else raw_sec.strip()
    expected_quiz = _effective_attempt_quiz_id(row_quiz, row_sec).lower()
    if row_quiz and (body.sessionId or body.atNo is not None):
        # Sectional attempts are stored as "<base quiz id>-<section slug>".
        attempts, _ = await db.select(
            "attempts",
            filters={
                "user_id": f"eq.{user.id}",
                "quiz_id": _like_prefix_filter(row_quiz),
                "status": "eq.completed",
            },
            order="created_at.desc",
            limit=200,
        )
        matching_attempts = [
            a
            for a in attempts
            if str(a.get("quiz_id") or "").strip().lower() == expected_quiz
        ]
        if body.sessionId:
            for a in matching_attempts:
                rs = a.get("resume_state")
                if isinstance(rs, dict) and str(rs.get("sessionId") or "") == body.sessionId:
                    matched = a
                    break
        if matched is None and body.atNo is not None:
            for a in matching_attempts:
                if int(a.get("at_no") or 0) == int(body.atNo):
                    matched = a
                    break
    now_iso = datetime.now(timezone.utc).isoformat()
    if matched is None:
        # Still allow a manual done state (user can mark a mock done themselves).
        payload = {"status": "done", "completion_source": "manual", "completed_at": now_iso}
    else:
        try:
            real_score = float(matched.get("score") or 0)
        except (TypeError, ValueError):
            real_score = 0.0
        payload = {
            "status": "done",
            "completion_source": "attempt",
            "attempt_session_id": body.sessionId or str((matched.get("resume_state") or {}).get("sessionId") or ""),
            "attempt_at_no": int(matched.get("at_no") or 0) or None,
            "attempt_score": real_score,
            "completed_at": now_iso,
        }
    updated = await db.update("planner_items", {"id": f"eq.{item_id}"}, payload)
    return updated[0] if updated else {**row, **payload}
