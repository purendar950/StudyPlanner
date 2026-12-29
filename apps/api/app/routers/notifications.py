"""Telegram Bot linking, webhook (commands + admin UPI verify), reminders & in-app notification feed."""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import hmac
import html
import secrets
from typing import Any, Literal
from types import SimpleNamespace
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Header, Query, Request, Response
from pydantic import BaseModel, Field

from app.core.config import get_settings
from app.core.logging_utils import get_logger
from app.core.rate_limit import enforce_rate_limit
from app.core.security import AuthUser, require_admin, require_user
from app.core.supabase_db import db
from app.services import admin_support, telegram_bot as tg

logger = get_logger("notifications")
router = APIRouter(prefix="/api/notifications", tags=["notifications"])
admin_router = APIRouter(prefix="/api/admin/telegram", tags=["admin-telegram"])


class TgPrefsReq(BaseModel):
    morning_digest: bool | None = None
    overdue_alerts: bool | None = None
    payment_alerts: bool | None = None
    mock_reminders: bool | None = None
    digest_hour_ist: int | None = Field(default=None, ge=0, le=23)


class MarkReadReq(BaseModel):
    ids: list[str] = Field(default_factory=list, max_length=200)
    all: bool = False


class MockReminderReq(BaseModel):
    quizId: str = Field(..., min_length=1, max_length=160)
    title: str = Field(..., min_length=1, max_length=200)
    testUrl: str = Field(default="/exams", max_length=300)
    startsAt: str = Field(..., min_length=10, max_length=64)


class WebhookSetupReq(BaseModel):
    webhookUrl: str = Field(..., min_length=12, max_length=300)


class BroadcastReq(BaseModel):
    text: str = Field(..., min_length=2, max_length=1800)


def _verify_secret(expected: str, provided: str | None) -> bool:
    if not expected:
        return False
    return hmac.compare_digest(expected, str(provided or ""))


@router.get("/support")
async def support_history(response: Response, x_support_account: str = Header(...),
                          before: int | None = Query(None, ge=1, le=9223372036854775807),
                          user: AuthUser = Depends(require_user)):
    if user.id != x_support_account:
        raise HTTPException(403, "Account changed. Reopen support.")
    response.headers["Cache-Control"] = "private, no-store"
    await enforce_rate_limit("support_read", user.id, limit=40, window_sec=60.0)
    return await admin_support.inbox(user, before)


@router.post("/support")
async def support_send(body: admin_support.SupportRequest, response: Response,
                       x_support_account: str = Header(...), user: AuthUser = Depends(require_user)):
    if user.id != x_support_account:
        raise HTTPException(403, "Account changed. Reopen support.")
    response.headers["Cache-Control"] = "private, no-store"
    return await admin_support.deliver(user, body)


@router.get("/telegram/status")
async def get_telegram_status(user: AuthUser = Depends(require_user)) -> dict[str, Any]:
    settings = get_settings()
    try:
        rows, _ = await db.select("telegram_links", filters={"user_id": f"eq.{user.id}"}, limit=1)
    except Exception:
        rows = []
    link = rows[0] if rows else None
    return {
        "configured": tg.is_configured(),
        "botUsername": settings.telegram_bot_username.strip().lstrip("@"),
        "linked": bool(link),
        "link": {
            "username": link.get("username") or "",
            "firstName": link.get("first_name") or "",
            "isAdmin": bool(link.get("is_admin")),
            "morningDigest": bool(link.get("morning_digest", True)),
            "overdueAlerts": bool(link.get("overdue_alerts", True)),
            "paymentAlerts": bool(link.get("payment_alerts", True)),
            "mockReminders": bool(link.get("mock_reminders", True)),
            "digestHourIst": int(link.get("digest_hour_ist", 7)),
        } if link else None,
    }


@router.post("/telegram/link-code")
async def create_telegram_link_code(user: AuthUser = Depends(require_user)) -> dict[str, Any]:
    await enforce_rate_limit("tg_link_code", user.id, limit=8, window_sec=300.0)
    code = secrets.token_urlsafe(6).replace("-", "").replace("_", "")[:10]
    exp_iso = (datetime.now(timezone.utc) + timedelta(minutes=15)).isoformat()
    await db.insert("telegram_link_codes", {"code": code, "user_id": user.id, "expires_at": exp_iso})
    bot_user = get_settings().telegram_bot_username.strip().lstrip("@")
    deep_link = f"https://t.me/{bot_user}?start={code}" if bot_user else ""
    return {
        "ok": True,
        "code": code,
        "expiresAt": exp_iso,
        "deepLink": deep_link,
        "botUsername": bot_user,
    }


@router.patch("/telegram/prefs")
async def update_telegram_prefs(body: TgPrefsReq, user: AuthUser = Depends(require_user)) -> dict[str, Any]:
    patch: dict[str, Any] = {k: v for k, v in body.model_dump().items() if v is not None}
    if not patch:
        raise HTTPException(status_code=400, detail="Nothing to update")
    patch["updated_at"] = datetime.now(timezone.utc).isoformat()
    updated = await db.update("telegram_links", {"user_id": f"eq.{user.id}"}, patch)
    if not updated:
        raise HTTPException(status_code=404, detail="Telegram account not linked yet.")
    return {"ok": True, "prefs": updated[0]}


@router.delete("/telegram/unlink")
async def unlink_telegram(user: AuthUser = Depends(require_user)) -> dict[str, Any]:
    await db.delete("telegram_links", {"user_id": f"eq.{user.id}"})
    return {"ok": True}


@router.post("/telegram/test")
async def send_test_telegram(user: AuthUser = Depends(require_user)) -> dict[str, Any]:
    await enforce_rate_limit("tg_test", user.id, limit=3, window_sec=60.0)
    if not tg.is_configured():
        raise HTTPException(status_code=503, detail="TELEGRAM_BOT_TOKEN is not configured on the server.")
    rows, _ = await db.select("telegram_links", filters={"user_id": f"eq.{user.id}"}, limit=1)
    if not rows:
        raise HTTPException(status_code=404, detail="Link your Telegram account first.")
    cid = str(rows[0]["chat_id"])
    text, markup = await _build_user_today_message(user.id, str(rows[0].get("first_name") or user.full_name or "Student"))
    res = await tg.send_message(cid, f"🧪 <b>Test Digest Connected!</b>\n\n{text}", reply_markup=markup)
    if not res:
        raise HTTPException(status_code=502, detail="Could not send message via Telegram Bot API.")
    return {"ok": True}


@router.get("/feed")
async def get_notification_feed(
    limit: int = Query(default=25, ge=1, le=60),
    user: AuthUser = Depends(require_user),
) -> dict[str, Any]:
    try:
        rows, _ = await db.select(
            "user_notifications",
            filters={"user_id": f"eq.{user.id}"},
            order="created_at.desc",
            limit=limit,
        )
    except Exception:
        rows = []
    unread = sum(1 for r in rows if not r.get("read"))
    return {"items": rows, "unread": unread}


@router.post("/feed/read")
async def mark_notifications_read(body: MarkReadReq, user: AuthUser = Depends(require_user)) -> dict[str, Any]:
    try:
        if body.all:
            await db.update("user_notifications", {"user_id": f"eq.{user.id}", "read": "eq.false"}, {"read": True})
        elif body.ids:
            for nid in body.ids[:50]:
                await db.update("user_notifications", {"id": f"eq.{nid}", "user_id": f"eq.{user.id}"}, {"read": True})
    except Exception:
        pass
    return {"ok": True}


@router.post("/reminders")
async def create_mock_reminder(body: MockReminderReq, user: AuthUser = Depends(require_user)) -> dict[str, Any]:
    await enforce_rate_limit("mock_reminder", user.id, limit=20, window_sec=60.0)
    try:
        dt = datetime.fromisoformat(body.startsAt.replace("Z", "+00:00"))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="startsAt must be ISO timestamp") from exc
    row = {
        "user_id": user.id,
        "quiz_id": body.quizId,
        "title": body.title,
        "test_url": body.testUrl if body.testUrl.startswith("/") else "/exams",
        "starts_at": dt.astimezone(timezone.utc).isoformat(),
        "notified": False,
    }
    try:
        client = await db.get_client()
        res = await client.post(
            db._rest_url("live_mock_reminders"),
            headers=db._headers("resolution=merge-duplicates,return=representation"),
            params={"on_conflict": "user_id,quiz_id,starts_at"},
            json=row,
        )
        res.raise_for_status()
        return {"ok": True, "reminder": (res.json() or [row])[0]}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not save reminder: {exc}") from exc


async def _build_user_today_message(user_id: str, first_name: str) -> tuple[str, dict[str, Any]]:
    today_s = tg.today_ist().isoformat()
    items, _ = await db.select(
        "planner_items",
        select="title,status,scheduled_date",
        filters={"user_id": f"eq.{user_id}"},
        order="scheduled_date.asc",
        limit=1000,
    )
    today_tasks = [it for it in items if str(it.get("scheduled_date") or "")[:10] == today_s]
    streak = tg.compute_streak_from_items(items, ref_day=tg.today_ist())
    return tg.format_morning_digest(first_name, today_tasks, streak)


async def _resolve_admin_actor_for_chat(chat_id: str) -> AuthUser | None:
    """Return an AuthUser with admin role if chat_id is authorized to verify UPI orders."""
    allow_env = tg.admin_chat_ids()
    rows, _ = await db.select("telegram_links", filters={"chat_id": f"eq.{chat_id}"}, limit=1)
    if rows:
        uid = str(rows[0]["user_id"])
        profs, _ = await db.select("profiles", select="id,email,username,full_name,role", filters={"id": f"eq.{uid}"}, limit=1)
        if profs:
            p = profs[0]
            role = str(p.get("role") or "user").lower()
            if role in ("admin", "owner") or chat_id in allow_env:
                return AuthUser(
                    id=uid,
                    email=str(p.get("email") or ""),
                    username=str(p.get("username") or ""),
                    full_name=str(p.get("full_name") or ""),
                    role="admin" if role not in ("admin", "owner") else role,
                    is_paid=True,
                )
    if chat_id in allow_env:
        admins, _ = await db.select("profiles", select="id,email,username,full_name,role", filters={"role": "in.(admin,owner)"}, limit=1)
        if admins:
            p = admins[0]
            return AuthUser(
                id=str(p["id"]),
                email=str(p.get("email") or "telegram-admin"),
                username=str(p.get("username") or f"tg:{chat_id}"),
                full_name=str(p.get("full_name") or "Telegram Admin"),
                role=str(p.get("role") or "admin"),
                is_paid=True,
            )
    return None


@router.post("/telegram/webhook")
async def telegram_webhook(
    request: Request,
    x_telegram_bot_api_secret_token: str | None = Header(default=None),
) -> dict[str, Any]:
    """Receive Telegram Bot updates: /start link, /today, /overdue, /pending, and Admin UPI buttons."""
    settings = get_settings()
    if not _verify_secret(settings.telegram_webhook_secret, x_telegram_bot_api_secret_token):
        raise HTTPException(status_code=403, detail="Invalid Telegram webhook secret.")

    update = await request.json()
    if not isinstance(update, dict):
        return {"ok": True}

    # 1) Inline button callback (Admin Approve / Reject UPI order)
    cq = update.get("callback_query")
    if isinstance(cq, dict):
        cb_id = str(cq.get("id") or "")
        data = str(cq.get("data") or "")
        msg = cq.get("message") or {}
        chat_id = str((msg.get("chat") or {}).get("id") or "")
        msg_id = int(msg.get("message_id") or 0)
        is_photo = bool(msg.get("photo"))
        from_user = cq.get("from") or {}
        actor_label = from_user.get("username") or from_user.get("first_name") or chat_id

        if data.startswith("sphelp:"):
            answer = await admin_support.callback(cq)
            await tg.answer_callback_query(cb_id, answer)
            return {"ok": True}
        if data.startswith(("upi:approve:", "upi:reject:")):
            _, action, order_id = data.split(":", 2)
            admin_actor = await _resolve_admin_actor_for_chat(chat_id)
            if not admin_actor:
                await tg.answer_callback_query(cb_id, "⛔ Unauthorized: Admin only.", show_alert=True)
                return {"ok": True}
            from app.routers import billing_admin
            try:
                res = await billing_admin.admin_verify_upi_order(
                    order_id,
                    billing_admin.VerifyOrderReq(
                        action=action,  # type: ignore[arg-type]
                        note=f"Verified via Telegram by @{actor_label}",
                    ),
                    user=admin_actor,
                )
                order = res.get("order") or {}
                stamp = "✅ APPROVED" if action == "approve" else "❌ REJECTED"
                await tg.answer_callback_query(cb_id, f"{stamp}: {order_id}")
                new_txt = (
                    f"{stamp} by @{html.escape(str(actor_label))}\n"
                    f"Order: <code>{html.escape(order_id)}</code>\n"
                    f"Student: {html.escape(str(order.get('username') or order.get('user_email') or ''))}\n"
                    f"Amount: ₹{html.escape(str(order.get('final_amount') or ''))}\n"
                    f"UTR: <code>{html.escape(str(order.get('utr') or ''))}</code>"
                )
                await tg.edit_message_after_action(chat_id, msg_id, is_photo, new_txt)
            except HTTPException as exc:
                await tg.answer_callback_query(cb_id, f"⚠️ {exc.detail}"[:180], show_alert=True)
            except Exception as exc:
                logger.warning("Telegram callback verify failed: %s", exc)
                await tg.answer_callback_query(cb_id, "Failed to process order.", show_alert=True)
        else:
            await tg.answer_callback_query(cb_id, "Done")
        return {"ok": True}

    # 2) Text commands
    message = update.get("message")
    if not isinstance(message, dict):
        return {"ok": True}
    chat_id = str((message.get("chat") or {}).get("id") or "")
    text = str(message.get("text") or "").strip()
    from_u = message.get("from") or {}
    tg_user = str(from_u.get("username") or "")
    first_name = str(from_u.get("first_name") or "Student")

    if message.get("reply_to_message") and await admin_support.handle_reply(message):
        return {"ok": True}

    if not chat_id or not text:
        return {"ok": True}

    if text.startswith("/start"):
        parts = text.split(maxsplit=1)
        code = parts[1].strip() if len(parts) > 1 else ""
        if code:
            codes, _ = await db.select("telegram_link_codes", filters={"code": f"eq.{code}"}, limit=1)
            if not codes:
                await tg.send_message(chat_id, "⚠️ Invalid or expired link code. Generate a fresh code in StudyPlanner → Profile.")
                return {"ok": True}
            row = codes[0]
            exp_raw = str(row.get("expires_at") or "").replace("Z", "+00:00")
            try:
                if datetime.fromisoformat(exp_raw) < datetime.now(timezone.utc):
                    await db.delete("telegram_link_codes", {"code": f"eq.{code}"})
                    await tg.send_message(chat_id, "⚠️ That link code expired. Please generate a new one in Profile.")
                    return {"ok": True}
            except ValueError:
                pass
            uid = str(row["user_id"])
            profs, _ = await db.select("profiles", select="role", filters={"id": f"eq.{uid}"}, limit=1)
            role = str((profs[0].get("role") if profs else "user") or "user").lower()
            is_adm = role in ("admin", "owner") or chat_id in tg.admin_chat_ids()
            now_iso = datetime.now(timezone.utc).isoformat()
            client = await db.get_client()
            res = await client.post(
                db._rest_url("telegram_links"),
                headers=db._headers("resolution=merge-duplicates,return=representation"),
                params={"on_conflict": "user_id"},
                json={
                    "user_id": uid,
                    "chat_id": chat_id,
                    "username": tg_user,
                    "first_name": first_name,
                    "is_admin": is_adm,
                    "updated_at": now_iso,
                },
            )
            res.raise_for_status()
            await db.delete("telegram_link_codes", {"code": f"eq.{code}"})
            role_note = "\n🛡 <b>Admin UPI Verification Enabled!</b>" if is_adm else ""
            await tg.send_message(
                chat_id,
                f"✅ <b>Connected to StudyPlanner!</b>\n\nHi {first_name}, you'll receive:\n"
                "• ☀️ Morning Planner digests & streak updates\n"
                "• ⏰ Overdue task reminders\n"
                "• 💳 Instant UPI pass notifications"
                + role_note
                + "\n\nTry /today or /help anytime.",
            )
        else:
            await tg.send_message(
                chat_id,
                "👋 Welcome to <b>StudyPlanner Bot</b>!\n\n"
                "Go to <b>StudyPlanner → Profile → Telegram Reminders</b> and tap <b>Connect Telegram Bot</b> to link your account.",
            )
        return {"ok": True}

    if text.startswith("/today"):
        links, _ = await db.select("telegram_links", filters={"chat_id": f"eq.{chat_id}"}, limit=1)
        if not links:
            await tg.send_message(chat_id, "Link your account first in StudyPlanner → Profile.")
            return {"ok": True}
        msg_txt, markup = await _build_user_today_message(str(links[0]["user_id"]), first_name)
        await tg.send_message(chat_id, msg_txt, reply_markup=markup)
        return {"ok": True}

    if text.startswith("/overdue"):
        links, _ = await db.select("telegram_links", filters={"chat_id": f"eq.{chat_id}"}, limit=1)
        if not links:
            await tg.send_message(chat_id, "Link your account first in StudyPlanner → Profile.")
            return {"ok": True}
        today_s = tg.today_ist().isoformat()
        items, _ = await db.select(
            "planner_items",
            select="title,status,scheduled_date",
            filters={"user_id": f"eq.{links[0]['user_id']}"},
            order="scheduled_date.asc",
            limit=1000,
        )
        overdue = [it for it in items if str(it.get("status") or "") != "done" and str(it.get("scheduled_date") or "")[:10] < today_s]
        if not overdue:
            await tg.send_message(chat_id, "🎉 Zero overdue tasks! You're completely on track.")
        else:
            msg_txt, markup = tg.format_overdue_alert(first_name, overdue)
            await tg.send_message(chat_id, msg_txt, reply_markup=markup)
        return {"ok": True}

    if text.startswith("/pending"):
        admin_actor = await _resolve_admin_actor_for_chat(chat_id)
        if not admin_actor:
            await tg.send_message(chat_id, "⛔ Admin only command.")
            return {"ok": True}
        from app.services.billing_store import load_orders_index

        orders = await load_orders_index(fresh=True)
        pending = [o for o in orders.values() if o.get("status") == "pending_verification"]
        pending.sort(key=lambda x: str(x.get("created_at") or ""), reverse=True)
        if not pending:
            await tg.send_message(chat_id, "✅ Zero pending UPI verifications right now.")
            return {"ok": True}
        for order in pending[:8]:
            caption, markup = tg.format_admin_upi_card(order)
            await tg.send_message(chat_id, caption, reply_markup=markup)
        return {"ok": True}

    await tg.send_message(
        chat_id,
        "<b>StudyPlanner Bot Commands</b>\n"
        "/today — Today's Planner tasks & streak\n"
        "/overdue — Overdue tasks list\n"
        "/pending — Pending UPI orders (Admin only)\n"
        "/help — Show this menu",
    )
    return {"ok": True}


@router.post("/cron/dispatch")
async def dispatch_scheduled_notifications(
    job: str = Query(default="all", pattern="^(all|morning|overdue|reminders)$"),
    x_cron_secret: str | None = Header(default=None),
) -> dict[str, Any]:
    """Scheduled cron entrypoint sending morning digests, overdue alerts & mock reminders."""
    if not _verify_secret(get_settings().cron_secret, x_cron_secret):
        raise HTTPException(status_code=403, detail="Invalid cron secret.")

    today_day = tg.today_ist()
    today_s = today_day.isoformat()
    sent_morning = 0
    sent_overdue = 0
    sent_reminders = 0
    if job in ("all","reminders"):
        try:
            await admin_support.remind_pending()
        except Exception:
            logger.warning("Support reminder unavailable")
    admin_sent = 0

    links, _ = await db.select("telegram_links", limit=1000)

    if job in ("all", "morning", "overdue"):
        due = [lk for lk in links if lk.get("chat_id") and lk.get("user_id") and (
            (job in ("all", "morning") and lk.get("morning_digest", True)
             and str(lk.get("last_digest_date") or "")[:10] != today_s)
            or (job in ("all", "overdue") and lk.get("overdue_alerts", True)
                and str(lk.get("last_overdue_date") or "")[:10] != today_s))]
        async for lk, items in _digest_batches(due):
            uid = str(lk.get("user_id") or "")
            cid = str(lk.get("chat_id") or "")
            fname = str(lk.get("first_name") or "Student")
            if not uid or not cid:
                continue
            if job in ("all", "morning") and lk.get("morning_digest", True) and str(lk.get("last_digest_date") or "")[:10] != today_s:
                today_tasks = [it for it in items if str(it.get("scheduled_date") or "")[:10] == today_s]
                streak = tg.compute_streak_from_items(items, ref_day=today_day)
                txt, markup = tg.format_morning_digest(fname, today_tasks, streak)
                if await tg.send_message(cid, txt, reply_markup=markup):
                    sent_morning += 1
                    await db.update("telegram_links", {"user_id": f"eq.{uid}"}, {"last_digest_date": today_s})
                await tg.create_user_notification(
                    uid,
                    "digest",
                    f"Today's Plan ({len(today_tasks)} tasks)",
                    f"Streak: {streak} days" + (f" · Next: {today_tasks[0].get('title')}" if today_tasks else ""),
                    "/planner",
                )

            if job in ("all", "overdue") and lk.get("overdue_alerts", True) and str(lk.get("last_overdue_date") or "")[:10] != today_s:
                overdue = [it for it in items if str(it.get("status") or "") != "done" and str(it.get("scheduled_date") or "")[:10] < today_s]
                if overdue:
                    txt, markup = tg.format_overdue_alert(fname, overdue)
                    if await tg.send_message(cid, txt, reply_markup=markup):
                        sent_overdue += 1
                        await db.update("telegram_links", {"user_id": f"eq.{uid}"}, {"last_overdue_date": today_s})
                    await tg.create_user_notification(
                        uid,
                        "overdue",
                        f"{len(overdue)} Overdue Task{'s' if len(overdue) != 1 else ''}",
                        f"Oldest: {overdue[0].get('title')}. Tap to reschedule from today.",
                        "/planner",
                    )

    if job in ("all", "morning"):
        try:
            from app.services.billing_store import load_orders_index

            orders = await load_orders_index(fresh=True)
            all_orders = list(orders.values())
            pending_cnt = sum(1 for o in all_orders if o.get("status") == "pending_verification")
            today_orders = [o for o in all_orders if str(o.get("created_at") or "").startswith(today_s)]
            rev_today = sum(
                float(o.get("final_amount") or 0)
                for o in all_orders
                if o.get("status") == "completed" and str(o.get("verified_at") or "").startswith(today_s)
            )
            txt, markup = tg.format_admin_daily_summary(pending_cnt, len(today_orders), rev_today)
            for acid in await tg.get_all_admin_chat_ids():
                if await tg.send_message(acid, txt, reply_markup=markup):
                    admin_sent += 1
        except Exception as exc:
            logger.warning("Admin morning summary skipped: %s", exc)

    if job in ("all", "reminders"):
        now_utc = datetime.now(timezone.utc)
        soon_iso = (now_utc + timedelta(minutes=20)).isoformat()
        try:
            rems, _ = await db.select(
                "live_mock_reminders",
                filters={"notified": "eq.false", "starts_at": f"lte.{soon_iso}"},
                limit=200,
            )
        except Exception:
            rems = []
        link_by_uid = {str(lk["user_id"]): lk for lk in (links or []) if lk.get("user_id")}
        for r in rems or []:
            uid = str(r.get("user_id") or "")
            title = str(r.get("title") or "Mock Test")
            turl = str(r.get("test_url") or "/exams")
            await tg.create_user_notification(uid, "mock_reminder", f"Starting Soon: {title}", "Tap to launch your scheduled mock test.", turl)
            lk = link_by_uid.get(uid)
            if lk and lk.get("mock_reminders", True) and lk.get("chat_id"):
                txt = f"🚀 <b>Mock Starting Soon!</b>\n\n<b>{title}</b>\nGet ready and launch on time."
                markup = {"inline_keyboard": [[{"text": "Launch Mock →", "url": tg.app_url(turl)}]]}
                await tg.send_message(str(lk["chat_id"]), txt, reply_markup=markup)
            await db.update("live_mock_reminders", {"id": f"eq.{r['id']}"}, {"notified": True})
            sent_reminders += 1

    return {
        "ok": True,
        "date": today_s,
        "morning": sent_morning,
        "overdue": sent_overdue,
        "reminders": sent_reminders,
        "adminSummary": admin_sent,
    }


@admin_router.post("/setup-webhook")
async def admin_setup_telegram_webhook(body: WebhookSetupReq, user: AuthUser = Depends(require_admin)) -> dict[str, Any]:
    url = body.webhookUrl.strip()
    if not url.startswith("https://"):
        raise HTTPException(status_code=400, detail="Webhook URL must use HTTPS.")
    res = await tg.set_webhook(url, get_settings().telegram_webhook_secret)
    return {"ok": bool(res.get("ok")), "telegram": res}


@admin_router.post("/broadcast")
async def admin_telegram_broadcast(body: BroadcastReq, user: AuthUser = Depends(require_admin)) -> dict[str, Any]:
    await enforce_rate_limit("tg_broadcast", user.id, limit=3, window_sec=300.0)
    links, _ = await db.select("telegram_links", select="chat_id", limit=1000)
    cids = [str(r["chat_id"]) for r in (links or []) if r.get("chat_id")]
    sem = asyncio.Semaphore(10)
    sent = 0

    async def _send(cid: str) -> None:
        nonlocal sent
        async with sem:
            if await tg.send_message(cid, f"📢 <b>StudyPlanner Update</b>\n\n{body.text}"):
                sent += 1

    await asyncio.gather(*(_send(cid) for cid in cids))
    return {"ok": True, "sent": sent, "total": len(cids)}

async def _digest_batches(links):
    for start in range(0, len(links), 40):
        group = links[start:start + 40]
        tasks = {str(lk["user_id"]): [] for lk in group}
        try:
            rows = await db.select_all(
                "planner_items", select="id,user_id,title,status,scheduled_date",
                filters={"user_id": db.in_(tasks)}, order="scheduled_date.asc,id.asc",
            )
        except Exception:
            logger.warning("Could not load planner items for digest batch")
            continue
        for row in rows:
            uid = str(row["user_id"])
            if uid in tasks and len(tasks[uid]) < 1000:
                tasks[uid].append(row)
        for lk in group:
            yield lk, tasks[str(lk["user_id"])]


@router.post("/support/read/{latest}")
async def support_read(latest: int, x_support_account: str = Header(...), user: AuthUser = Depends(require_user)):
    if user.id != x_support_account:
        raise HTTPException(403, "Account changed.")
    await enforce_rate_limit("support_read", user.id, limit=40, window_sec=60.0)
    await db.update(admin_support.CASES, {"user_id":db.eq_(user.id), "latest":db.eq_(latest),
                                        "unread":"gt.0"}, {"unread":0})
    return {"ok":True}


@router.get("/support/photo/{mid}")
async def support_image(mid: int, x_support_account: str = Header(...), user: AuthUser = Depends(require_user)):
    if user.id != x_support_account:
        raise HTTPException(403,"Account changed.")
    await enforce_rate_limit("support_photo", user.id, limit=20, window_sec=60.0)
    return await admin_support.screenshot(mid,user.id)


@admin_router.get("/support/photo/{mid}")
async def admin_image(mid: int, user: AuthUser = Depends(require_admin)):
    return await admin_support.screenshot(mid)


class SupportAction(BaseModel):
    action: Literal["reply","urgent","normal","pending","working","resolved","blocked","seen"]
    text: str = Field(default="",max_length=3000)
    clientId: UUID


@admin_router.get("/support")
async def support_queue(response: Response, offset: int = Query(default=0,ge=0),
                        state: Literal["all","pending","working","resolved","urgent","blocked"]="all",
                        user: AuthUser = Depends(require_admin)):
    response.headers["Cache-Control"]="private, no-store"
    filters={} if state=="all" else ({"urgent":"eq.true"} if state=="urgent" else {"state":db.eq_(state)})
    (rows,total),mode,(counts,_)=await asyncio.gather(
        db.select(admin_support.CASES,filters=filters,order="urgent.desc,updated_at.desc",limit=25,
                  offset=offset,count_exact=True),admin_support.presence(),db.select("support_counts",limit=1))
    return {"items":rows,"total":total,"mode":mode,"counts":counts[0]}


@admin_router.post("/support/presence/{mode}")
async def admin_presence(mode: Literal["Online","Away","Offline"], user: AuthUser = Depends(require_admin)):
    await db.insert(admin_support.PRESENCE,dict(id=1,mode=mode,updated_at=datetime.now(timezone.utc).isoformat()),
                    upsert=True,on_conflict="id")
    return {"ok":True}


@admin_router.get("/support/thread/{mid}")
async def admin_thread(mid: int, response: Response, before: int | None = Query(default=None,gt=0),
                       user: AuthUser = Depends(require_admin)):
    response.headers["Cache-Control"]="private, no-store"
    row=await admin_support.find_message(mid)
    uid=row["user_id"]
    from app.core.security import load_user_with_passes
    case,student=await asyncio.gather(admin_support.case_for(uid),load_user_with_passes(uid))
    if not case:
        raise HTTPException(404,"Conversation not found.")
    page=await admin_support.inbox(SimpleNamespace(id=uid),before,case=case)
    return {**page,"case":case,"profile":{"full_name":student.full_name,"username":student.username},"paid":student.is_paid}


@admin_router.post("/support/thread/{mid}")
async def admin_action(mid: int, body: SupportAction, user: AuthUser = Depends(require_admin)):
    await enforce_rate_limit("staff_support",user.id,limit=60,window_sec=60.0)
    row=await admin_support.find_message(mid)
    uid=row["user_id"]
    if body.action=="reply":
        await admin_support.web_reply(uid,body.text,str(body.clientId))
    elif body.action=="seen":
        if row["sender"]!="student":
            raise HTTPException(400,"Choose a student message.")
        await admin_support.mark_seen(uid,mid)
    else:
        await admin_support.change_case(uid,mid,body.action)
    return {"ok":True}
