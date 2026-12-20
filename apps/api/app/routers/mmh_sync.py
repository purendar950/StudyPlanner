"""Admin-driven MMH Sync.

Lets an admin sign into MockMatrixHub from the admin panel, check for newly
published mocks and import selected ones into StudyPlanner's catalog.
See docs/superpowers/specs/2026-12-20-mmh-admin-sync-design.md
"""
from __future__ import annotations

import time

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel

from app.core.b2 import b2_storage
from app.core.config import get_settings
from app.core.security import AuthUser, require_admin
from app.routers.admin import _log_audit
from app.services import mmh_catalog, mmh_session

mmh_router = APIRouter(prefix="/api/admin/mmh", tags=["mmh-sync"])

FEED_KEY = "catalog/mmh-new-mocks.json"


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


async def load_feed() -> dict:
    try:
        data = await b2_storage.get_json("private", FEED_KEY, ttl=0)
    except Exception:      # missing file or B2 unavailable (cap, network)
        return {"last_check_at": "", "items": []}
    if not isinstance(data, dict):
        return {"last_check_at": "", "items": []}
    data.setdefault("items", [])
    return data


async def save_feed(feed: dict) -> None:
    import json
    raw = json.dumps(feed, ensure_ascii=False).encode("utf-8")
    await b2_storage.upload_bytes("private", FEED_KEY, raw, "application/json")
    b2_storage.purge_cache(FEED_KEY)


async def _known_test_keys() -> set[str]:
    """Tests already in the catalog: manifest ids in the private bucket."""
    keys = await b2_storage.list_keys("private", "tests/", ttl=0)
    return {k.split("/")[-1][:-5] for k in keys if k.endswith(".json")}


async def run_check() -> dict:
    import time
    known = await _known_test_keys()
    res = await mmh_catalog.check_for_new(known)
    feed = await load_feed()
    have = {(i.get("id"), i.get("section")): i for i in feed.get("items") or []}
    added = 0
    for it in res.get("items") or []:
        key = (it.get("id"), it.get("section"))
        if key in have:
            continue
        it["status"] = "new"
        it["checked_at"] = int(time.time())
        feed["items"].append(it)
        added += 1
    feed["last_check_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    await save_feed(feed)
    return {"items": feed["items"], "errors": res.get("errors") or [], "total_new": added}


@mmh_router.post("/check")
async def mmh_check(user: AuthUser = Depends(require_admin)) -> dict:
    out = await run_check()
    await _log_audit(user, "mmh.check", "mmh", "", {"total_new": out["total_new"]})
    return out


@mmh_router.post("/cron-check")
async def mmh_cron_check(_: None = Depends(require_cron_secret)) -> dict:
    return await run_check()


@mmh_router.get("/feed")
async def mmh_feed(user: AuthUser = Depends(require_admin)) -> dict:
    return await load_feed()
