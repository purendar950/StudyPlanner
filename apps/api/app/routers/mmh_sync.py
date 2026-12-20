"""Admin-driven MMH Sync.

Lets an admin sign into MockMatrixHub from the admin panel, check for newly
published mocks and import selected ones into StudyPlanner's catalog.
See docs/superpowers/specs/2026-12-20-mmh-admin-sync-design.md
"""
from __future__ import annotations

import time

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel

from app.core.config import get_settings
from app.core.security import AuthUser, require_admin
from app.routers.admin import _log_audit
from app.services import mmh_session

mmh_router = APIRouter(prefix="/api/admin/mmh", tags=["mmh-sync"])


class LoginReq(BaseModel):
    email: str
    password: str


@mmh_router.post("/login")
async def mmh_login(body: LoginReq, user: AuthUser = Depends(require_admin)) -> dict:
    email = (body.email or "").strip()
    if not email or not body.password:
        raise HTTPException(status_code=400, detail="Email and password are required")
    try:
        sess = await mmh_session.mmh_password_login(email, body.password)
    except ValueError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    await mmh_session.save_session(sess["access_token"], sess["expires_at"], sess["username"])
    await _log_audit(user, "mmh.login", "mmh", sess["username"])
    return {"ok": True, "username": sess["username"], "expires_at": sess["expires_at"]}


@mmh_router.get("/status")
async def mmh_status(user: AuthUser = Depends(require_admin)) -> dict:
    sess = await mmh_session.load_session()
    now = int(time.time())
    exp = int((sess or {}).get("expires_at") or 0)
    connected = bool(sess and exp > now)
    return {
        "connected": connected,
        "expired": bool(sess and exp <= now),
        "username": str((sess or {}).get("username") or ""),
        "expires_at": exp,
        "last_check_at": "",
    }


@mmh_router.post("/logout")
async def mmh_logout(user: AuthUser = Depends(require_admin)) -> dict:
    await mmh_session.clear_session()
    await _log_audit(user, "mmh.logout", "mmh", "")
    return {"ok": True}


def require_cron_secret(authorization: str = Header(default="")) -> None:
    """Cron guard: Bearer <CRON_SECRET>. An unset secret always rejects."""
    secret = get_settings().cron_secret
    if not secret or authorization != f"Bearer {secret}":
        raise HTTPException(status_code=401, detail="Invalid cron secret")
