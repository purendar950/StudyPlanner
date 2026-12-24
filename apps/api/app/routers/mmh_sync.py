"""Admin-driven MMH Sync.

Lets an admin sign into MockMatrixHub from the admin panel, check for newly
published mocks and import selected ones into StudyPlanner's catalog.
See docs/superpowers/specs/2026-12-20-mmh-admin-sync-design.md
"""
from __future__ import annotations

import hmac
import time

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel

from app.core.b2 import b2_storage
from app.core.config import get_settings
from app.core.security import AuthUser, require_admin
from app.routers.admin import _log_audit
from app.services import mmh_catalog, mmh_session, mmh_user_migrate
from app.services import telegram_bot as tg

mmh_router = APIRouter(prefix="/api/admin/mmh", tags=["mmh-sync"])

FEED_KEY = "catalog/mmh-new-mocks.json"
WHATS_NEW_STATE_KEY = "catalog/mmh-whats-new-state.json"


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
    await mmh_session.save_session(
        sess["access_token"],
        sess["expires_at"],
        sess["username"],
        refresh_token=str(sess.get("refresh_token") or ""),
    )
    await _log_audit(user, "mmh.login", "mmh", sess["username"])
    return {"ok": True, "username": sess["username"], "expires_at": sess["expires_at"]}


@mmh_router.get("/status")
async def mmh_status(user: AuthUser = Depends(require_admin)) -> dict:
    sess = await mmh_session.load_session()
    now = int(time.time())
    exp = int((sess or {}).get("expires_at") or 0)
    can_refresh = bool((sess or {}).get("refresh_token"))
    connected = bool(sess and (exp > now or can_refresh))
    state = await load_whats_new_state()
    return {
        "connected": connected,
        "expired": bool(sess and not connected),
        "can_refresh": can_refresh,
        "username": str((sess or {}).get("username") or ""),
        "expires_at": exp,
        "last_check_at": "",
        "last_whats_new_at": str(state.get("last_sync_at") or ""),
        "remaining_pending": int(state.get("remaining_pending") or 0),
    }


@mmh_router.post("/logout")
async def mmh_logout(user: AuthUser = Depends(require_admin)) -> dict:
    await mmh_session.clear_session()
    await _log_audit(user, "mmh.logout", "mmh", "")
    return {"ok": True}


def require_cron_secret(authorization: str = Header(default="")) -> None:
    """Cron guard: Bearer <CRON_SECRET>. An unset secret always rejects."""
    secret = get_settings().cron_secret
    if not secret or not hmac.compare_digest(authorization, f"Bearer {secret}"):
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


async def load_whats_new_state() -> dict:
    try:
        data = await b2_storage.get_json("private", WHATS_NEW_STATE_KEY, ttl=0)
        if isinstance(data, dict):
            return data
    except Exception:
        pass
    return {"last_sync_at": "", "entries": [], "remaining_pending": 0, "last_auth_alert_at": 0}


async def save_whats_new_state(state: dict) -> None:
    import json
    raw = json.dumps(state, ensure_ascii=False).encode("utf-8")
    await b2_storage.upload_bytes("private", WHATS_NEW_STATE_KEY, raw, "application/json")
    b2_storage.purge_cache(WHATS_NEW_STATE_KEY)


async def _notify_admins_telegram(text: str) -> int:
    """Send Telegram notification strictly to configured admin chat IDs."""
    if not tg.is_configured():
        return 0
    sent = 0
    try:
        admin_ids = await tg.get_all_admin_chat_ids()
    except Exception:
        admin_ids = tg.admin_chat_ids()
    for cid in admin_ids:
        try:
            if await tg.send_message(cid, text):
                sent += 1
        except Exception:
            continue
    return sent


async def _known_test_keys() -> set[str]:
    """Tests already in the catalog: manifest ids in the private bucket."""
    keys = await b2_storage.list_keys("private", "tests/", ttl=0)
    return {k.split("/")[-1][:-5] for k in keys if k.endswith(".json")}


async def run_check() -> dict:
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


async def run_auto_sync(
    batch_limit: int = 12,
    notify_telegram: bool = True,
    max_seconds: float = 35.0,
    sync_mode: str = "all",
    actor: AuthUser | None = None,
) -> dict:
    """Discover new mocks from MMH (full catalog and/or whats-new.json) and auto-import into Backblaze B2."""
    import html as html_lib
    from app.routers.mmh_import import ImportItem, import_mmh_items

    known = await _known_test_keys()
    wn_res = await mmh_catalog.check_whats_new(known)
    wn_items = list(wn_res.get("items") or [])
    wn_keys = {(i.get("id"), i.get("section")) for i in wn_items}
    errors = list(wn_res.get("errors") or [])

    discovered_items: list[dict] = list(wn_items)
    if sync_mode != "whats_new":
        full_res = await mmh_catalog.check_for_new(known)
        errors.extend(full_res.get("errors") or [])
        for it in full_res.get("items") or []:
            k = (it.get("id"), it.get("section"))
            if k not in wn_keys:
                discovered_items.append(it)

    feed = await load_feed()
    have = {(i.get("id"), i.get("section")): i for i in feed.get("items") or []}
    now_ts = int(time.time())
    discovered_new = 0

    # Sync any already-existing feed rows that were added to B2 outside this loop
    for row in feed.get("items") or []:
        if row.get("status") != "imported" and mmh_catalog._covered(row, known):
            row["status"] = "imported"
            row["error"] = ""

    for it in discovered_items:
        key = (it.get("id"), it.get("section"))
        existing = have.get(key)
        if existing is None:
            it["status"] = "new"
            it["checked_at"] = now_ts
            if it.get("whats_new"):
                feed["items"].insert(0, it)
            else:
                feed["items"].append(it)
            have[key] = it
            discovered_new += 1
        else:
            if it.get("whats_new"):
                existing["whats_new"] = True
                existing["whats_new_title"] = it.get("whats_new_title") or existing.get("whats_new_title") or ""
                existing["whats_new_date"] = it.get("whats_new_date") or existing.get("whats_new_date") or ""
            for fld in ("exam", "src_file", "list_key", "kind"):
                if it.get(fld) and not existing.get(fld):
                    existing[fld] = it[fld]
            if existing.get("status") == "failed" and "401" in str(existing.get("error") or ""):
                existing["status"] = "new"
                existing["error"] = ""

    feed["last_check_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    await save_feed(feed)

    def _is_pending(row: dict) -> bool:
        if row.get("status") != "new":
            return False
        if mmh_catalog._covered(row, known):
            return False
        if sync_mode == "whats_new":
            return bool(row.get("whats_new"))
        return True

    # Import prioritized What's New items first, then remaining new mocks from the full catalog
    pending_rows = [i for i in feed.get("items") or [] if _is_pending(i)]
    pending_rows.sort(key=lambda r: (0 if r.get("whats_new") else 1, -(int(r.get("checked_at") or 0))))
    total_pending = len(pending_rows)
    state = await load_whats_new_state()
    state["last_sync_at"] = feed["last_check_at"]
    state["sync_mode"] = sync_mode

    if not pending_rows:
        state["remaining_pending"] = 0
        await save_whats_new_state(state)
        return {
            "ok": True,
            "sync_mode": sync_mode,
            "discovered_new": discovered_new,
            "imported": 0,
            "failed": 0,
            "remaining_pending": 0,
            "errors": errors,
        }

    sess = await mmh_session.ensure_valid_session()
    if not sess:
        state["remaining_pending"] = total_pending
        last_alert = int(state.get("last_auth_alert_at") or 0)
        if notify_telegram and (now_ts - last_alert) >= 43200:
            await _notify_admins_telegram(
                "⚠️ <b>MMH Auto-Sync Paused</b>\n\n"
                f"Found <b>{total_pending}</b> new mock(s) waiting to import to Backblaze, "
                "but the MMH session token expired.\n"
                "Sign in once in <b>Admin → MMH Sync</b> so auto-import can resume."
            )
            state["last_auth_alert_at"] = now_ts
        await save_whats_new_state(state)
        return {
            "ok": False,
            "reason": "MMH_SESSION_EXPIRED",
            "sync_mode": sync_mode,
            "discovered_new": discovered_new,
            "imported": 0,
            "failed": 0,
            "remaining_pending": total_pending,
            "errors": errors,
        }

    slice_rows = pending_rows[:max(1, batch_limit)]
    req_items = [
        ImportItem(
            id=str(r.get("id") or ""),
            section=str(r.get("section") or ""),
            board=str(r.get("board") or "ssc"),
            exam=str(r.get("exam") or ""),
            src_file=str(r.get("src_file") or ""),
            list_key=str(r.get("list_key") or "full_mocks"),
            kind=str(r.get("kind") or "full"),
            type="",  # Auto: preserve MMH Free/Paid tag
        )
        for r in slice_rows
    ]
    imp_res = await import_mmh_items(
        req_items,
        token=str(sess["access_token"]),
        username=str(sess.get("username") or ""),
        user=actor,
        max_seconds=max_seconds,
    )

    updated_feed = await load_feed()
    remaining_after = sum(1 for i in updated_feed.get("items") or [] if _is_pending(i))
    state["remaining_pending"] = remaining_after
    state["last_imported"] = imp_res.get("imported", 0)
    state["last_failed"] = imp_res.get("failed", 0)
    await save_whats_new_state(state)

    imported_cnt = int(imp_res.get("imported") or 0)
    failed_cnt = int(imp_res.get("failed") or 0)
    if notify_telegram and (imported_cnt > 0 or failed_cnt > 0):
        ok_names = [
            html_lib.escape(str(r.get("title") or r.get("test_id") or r.get("id") or ""))
            for r in (imp_res.get("results") or [])
            if r.get("ok")
        ]
        sample_lines = "\n".join(f"• {name}" for name in ok_names[:6])
        if len(ok_names) > 6:
            sample_lines += f"\n• …and {len(ok_names) - 6} more"
        msg_lines = [
            "🆕 <b>MMH → Backblaze Auto-Sync</b>",
            f"✅ Imported: <b>{imported_cnt}</b> test(s)"
            + (f" · ❌ Failed: <b>{failed_cnt}</b>" if failed_cnt else "")
            + (f" · ⏳ Remaining: <b>{remaining_after}</b>" if remaining_after else ""),
        ]
        if sample_lines:
            msg_lines.append("")
            msg_lines.append(sample_lines)
        await _notify_admins_telegram("\n".join(msg_lines))

    return {
        "ok": True,
        "sync_mode": sync_mode,
        "discovered_new": discovered_new,
        "imported": imported_cnt,
        "skipped": int(imp_res.get("skipped") or 0),
        "failed": failed_cnt,
        "remaining_pending": remaining_after,
        "stopped_early": bool(imp_res.get("stopped_early")),
        "errors": errors,
    }


async def run_whats_new_sync(
    batch_limit: int = 12,
    notify_telegram: bool = True,
    max_seconds: float = 35.0,
    actor: AuthUser | None = None,
) -> dict:
    """Backward-compatible wrapper focusing on What's New items."""
    return await run_auto_sync(
        batch_limit=batch_limit,
        notify_telegram=notify_telegram,
        max_seconds=max_seconds,
        sync_mode="whats_new",
        actor=actor,
    )


@mmh_router.get("/whats-new")
async def mmh_whats_new(user: AuthUser = Depends(require_admin)) -> dict:
    state = await load_whats_new_state()
    return {
        "last_sync_at": state.get("last_sync_at") or "",
        "sync_mode": state.get("sync_mode") or "all",
        "remaining_pending": int(state.get("remaining_pending") or 0),
        "last_imported": int(state.get("last_imported") or 0),
    }


@mmh_router.post("/sync-whats-new")
async def mmh_sync_whats_new(
    batch: int = Query(default=15, ge=1, le=50),
    notify: bool = Query(default=True),
    mode: str = Query(default="all"),
    user: AuthUser = Depends(require_admin),
) -> dict:
    eff_mode = "whats_new" if mode == "whats_new" else "all"
    out = await run_auto_sync(batch_limit=batch, notify_telegram=notify, sync_mode=eff_mode, actor=user)
    await _log_audit(
        user,
        "mmh.auto_sync",
        "mmh",
        eff_mode,
        {"imported": out.get("imported", 0), "failed": out.get("failed", 0), "remaining": out.get("remaining_pending", 0)},
    )
    return out


@mmh_router.post("/check")
async def mmh_check(user: AuthUser = Depends(require_admin)) -> dict:
    out = await run_check()
    await _log_audit(user, "mmh.check", "mmh", "", {"total_new": out["total_new"]})
    return out


@mmh_router.api_route("/cron-check", methods=["GET", "POST"])
async def mmh_cron_check(
    batch: int = Query(default=12, ge=1, le=50),
    notify: bool = Query(default=True),
    mode: str = Query(default="all"),
    _: None = Depends(require_cron_secret),
) -> dict:
    eff_mode = "whats_new" if mode == "whats_new" else "all"
    sync_out = await run_auto_sync(batch_limit=batch, notify_telegram=notify, sync_mode=eff_mode)
    return {
        "ok": sync_out.get("ok", True),
        "sync": sync_out,
        "whats_new": sync_out,
        "remaining_pending": sync_out.get("remaining_pending", 0),
    }


@mmh_router.get("/feed")
async def mmh_feed(user: AuthUser = Depends(require_admin)) -> dict:
    return await load_feed()


class MigrateUserReq(BaseModel):
    target_email: str
    mmh_email: str = ""
    mmh_password: str = ""
    migrate_attempts: bool = True
    migrate_saved: bool = True


@mmh_router.post("/migrate-user")
async def mmh_migrate_user(body: MigrateUserReq, user: AuthUser = Depends(require_admin)) -> dict:
    """Admin-only one-click migration of a user's MMH attempts + saved questions."""
    out = await mmh_user_migrate.migrate_mmh_user_data(
        target_email=body.target_email,
        mmh_email=body.mmh_email,
        mmh_password=body.mmh_password,
        migrate_attempts=body.migrate_attempts,
        migrate_saved=body.migrate_saved,
    )
    await _log_audit(
        user,
        "mmh.migrate_user",
        "user",
        str(out.get("targetUserId") or ""),
        {
            "targetEmail": out.get("targetEmail"),
            "mmhUsername": out.get("mmhUsername"),
            "attemptsInserted": (out.get("attempts") or {}).get("inserted", 0),
            "attemptsSkipped": (out.get("attempts") or {}).get("skipped", 0),
            "savedInserted": (out.get("saved") or {}).get("inserted", 0),
            "savedSkipped": (out.get("saved") or {}).get("skipped", 0),
        },
    )
    return out
