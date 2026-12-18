"""Planner API — mock scheduling (extends the planner design)."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.core.security import AuthUser, require_user
from app.services import planner_catalog

router = APIRouter(prefix="/api/planner", tags=["planner"])


class MockOptionsReq(BaseModel):
    exam: str = Field(default="", description="Exam filter (e.g. cgl)")
    board: str = Field(default="", description="Board filter (e.g. ssc)")


@router.get("/mock-options")
async def get_mock_options(
    exam: str = "",
    board: str = "",
    user: AuthUser = Depends(require_user),
) -> dict:
    if user is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    return await planner_catalog.build_mock_options(exam=exam, board=board)
