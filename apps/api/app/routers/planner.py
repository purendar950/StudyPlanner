"""Planner API — mock scheduling (extends the planner design)."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.core.security import AuthUser, require_user, require_fresh_user
from app.services import planner_catalog, planner_schedule
from app.core.supabase_db import db
from app.core.rate_limit import enforce_rate_limit

router = APIRouter(prefix="/api/planner", tags=["planner"])


class CompleteItemReq(BaseModel):
    event: str = Field(pattern="^(progress|submit)$")
    sessionId: str = ""
    atNo: int | None = None
    score: float | None = None

router = APIRouter(prefix="/api/planner", tags=["planner"])


class MockOptionsReq(BaseModel):
    exam: str = Field(default="", description="Exam filter (e.g. cgl)")
    board: str = Field(default="", description="Board filter (e.g. ssc)")


class GenerateMocksReq(BaseModel):
    planId: str
    startDate: str
    targetDate: str
    daysOfWeek: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4, 5, 6])
    mix: dict[str, int] = Field(default_factory=lambda: {"full": 0, "sectional": 0, "chapter": 0, "topic": 0})
    runMode: str = "cbt"
    interface: str = "ediquity"


def validate_generate_request(start: str, target: str, days: list[int], mix: dict) -> None:
    """Re-exported for tests; delegates to the pure schedule service."""
    planner_schedule.validate_generate_request(start, target, days, mix)


@router.get("/mock-options")
async def get_mock_options(
    exam: str = "",
    board: str = "",
    user: AuthUser = Depends(require_user),
) -> dict:
    if user is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    return await planner_catalog.build_mock_options(exam=exam, board=board)


@router.post("/plans/generate-mocks")
async def generate_mocks(body: GenerateMocksReq, user: AuthUser = Depends(require_user)) -> dict:
    """Generate a dated mock schedule for a plan owned by the caller."""
    if user is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    try:
        planner_schedule.validate_generate_request(body.startDate, body.targetDate, body.daysOfWeek, body.mix)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    rows, _ = await db.select("planner_plans", filters={"id": f"eq.{body.planId}", "user_id": f"eq.{user.id}"}, limit=1)
    plan = rows[0] if rows else None
    if not plan:
        raise HTTPException(status_code=404, detail="Plan not found")

    pool = await planner_catalog.build_mock_options(
        exam=str(plan.get("exam") or ""), board=str(plan.get("board") or "")
    )
    flat = [e for k in planner_schedule.KINDS for e in pool.get(k, [])]
    item_rows, _ = await db.select("planner_items", filters={"plan_id": f"eq.{body.planId}", "user_id": f"eq.{user.id}"})
    existing = [planner_schedule.identity(r) for r in item_rows]
    scheduled = planner_schedule.distribute(
        body.startDate, body.targetDate, body.daysOfWeek, body.mix, flat, existing
    )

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
        created_rows = await db.insert("planner_items", row)
        if created_rows:
            created = created_rows[0]
            updated = await db.update("planner_items", {"id": f"eq.{created['id']}"}, {
                "test_url": planner_schedule.with_pi(row["test_url"], created["id"])
            })
            items.append(updated[0] if updated else created)
        else:
            skipped.append({"reason": "duplicate or write failed", "id": e["id"]})
    return {"items": items, "skipped": skipped}


@router.post("/items/{item_id}/complete")
async def complete_item(item_id: str, body: CompleteItemReq, user: AuthUser = Depends(require_user)) -> dict:
    """Mark a scheduled mock in_progress (progress) or done (submit). Fire-and-forget safe."""
    if user is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    rows, _ = await db.select("planner_items", filters={
        "id": f"eq.{item_id}", "user_id": f"eq.{user.id}"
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

    # submit: link to a real attempt when a sessionId is supplied
    payload = {
        "status": "done",
        "completion_source": "attempt" if body.sessionId else "manual",
        "attempt_at_no": body.atNo,
        "attempt_score": body.score,
        "completed_at": "now()",
    }
    updated = await db.update("planner_items", {"id": f"eq.{item_id}"}, payload)
    return updated[0] if updated else row
