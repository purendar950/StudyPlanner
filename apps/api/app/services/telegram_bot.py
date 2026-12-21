"""Telegram Bot API helper & notification formatters (zero extra deps — pure httpx)."""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import html
from typing import Any

from app.core.b2 import b2_storage
from app.core.config import get_settings
from app.core.logging_utils import get_logger
from app.core.supabase_db import db

logger = get_logger("telegram")
IST = timezone(timedelta(hours=5, minutes=30))


def is_configured() -> bool:
    return bool(get_settings().telegram_bot_token.strip())


def admin_chat_ids() -> set[str]:
    raw = get_settings().telegram_admin_chat_ids or ""
    return {x.strip() for x in raw.split(",") if x.strip()}


def app_url(path: str = "/") -> str:
    base = (get_settings().frontend_url or "https://study-planner-sepia.vercel.app").rstrip("/")
    rel = path if path.startswith("/") else f"/{path}"
    return f"{base}{rel}"


def _tg_api_url(method: str) -> str:
    return f"https://api.telegram.org/bot{get_settings().telegram_bot_token.strip()}/{method}"


def today_ist() -> date:
    return datetime.now(IST).date()


def compute_streak_from_items(items: list[dict[str, Any]], ref_day: date | None = None) -> int:
    """Compute real consecutive daily study streak ending today (or yesterday if none done today yet)."""
    done_days: set[str] = set()
    for it in items or []:
        if str(it.get("status") or "") == "done":
            sd = str(it.get("scheduled_date") or it.get("date") or "")[:10]
            if len(sd) == 10:
                done_days.add(sd)
    if not done_days:
        return 0
    cursor = ref_day or today_ist()
    if cursor.isoformat() not in done_days:
        cursor -= timedelta(days=1)
        if cursor.isoformat() not in done_days:
            return 0
    streak = 0
    while cursor.isoformat() in done_days:
        streak += 1
        cursor -= timedelta(days=1)
    return streak


def format_morning_digest(
    first_name: str,
    today_tasks: list[dict[str, Any]],
    streak_days: int,
    planner_url: str = "",
) -> tuple[str, dict[str, Any]]:
    """Build Morning Planner Digest HTML + inline keyboard."""
    name = html.escape((first_name or "Student").strip()[:40])
    pending = [t for t in today_tasks if str(t.get("status") or "") != "done"]
    titles = [str(t.get("title") or "Task").strip() for t in pending[:3]]
    extra = max(0, len(pending) - len(titles))

    if pending:
        joined = " + ".join(html.escape(t[:48]) for t in titles)
        if extra:
            joined += f" (+{extra} more)"
        body = f"<b>Today:</b> {joined}"
    else:
        body = "No tasks scheduled for today yet — pick a mock or YouTube lecture to keep momentum!"

    streak_line = (
        f"🔥 <b>{streak_days}-day streak</b> — keep it going!"
        if streak_days > 0
        else "🎯 Complete 1 task today to start a new streak."
    )
    text = f"☀️ <b>Good morning, {name}!</b>\n\n{body}\n{streak_line}"
    markup = {
        "inline_keyboard": [[{"text": "Open Planner →", "url": planner_url or app_url("/planner")}]]
    }
    return text, markup


def format_overdue_alert(
    first_name: str,
    overdue_tasks: list[dict[str, Any]],
    planner_url: str = "",
) -> tuple[str, dict[str, Any]]:
    name = html.escape((first_name or "Student").strip()[:40])
    count = len(overdue_tasks)
    lines = [f"• {html.escape(str(t.get('title') or 'Task')[:52])}" for t in overdue_tasks[:3]]
    if count > 3:
        lines.append(f"• <i>...and {count - 3} more</i>")
    text = (
        f"⏰ <b>Hey {name}, you have {count} overdue task{'s' if count != 1 else ''}:</b>\n\n"
        + "\n".join(lines)
        + "\n\nOpen Planner and tap <b>Reschedule from Today</b> to catch up cleanly."
    )
    markup = {
        "inline_keyboard": [[{"text": "Reschedule Now →", "url": planner_url or app_url("/planner")}]]
    }
    return text, markup


def format_admin_upi_card(order: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    """Build Admin UPI verification Telegram card with Approve/Reject inline buttons."""
    oid = str(order.get("order_id") or "")
    amt = order.get("final_amount") or 0
    coupon = str(order.get("coupon_code") or "").strip()
    utr = str(order.get("utr") or "—").strip()
    payer = str(order.get("username") or order.get("user_email") or order.get("user_id") or "Student")
    email = str(order.get("user_email") or "")
    plan_name = str(order.get("plan_name") or "1 Year All Exams Pass")
    note = str(order.get("payer_note") or "").strip()

    lines = [
        "💳 <b>New UPI Payment Pending Verification</b>",
        "",
        f"<b>Order:</b> <code>{html.escape(oid)}</code>",
        f"<b>Student:</b> {html.escape(payer[:60])}",
    ]
    if email and email != payer:
        lines.append(f"<b>Email:</b> {html.escape(email[:80])}")
    lines.extend([
        f"<b>Plan:</b> {html.escape(plan_name[:60])}",
        f"<b>Amount:</b> ₹{html.escape(str(amt))}" + (f" (Coupon: <code>{html.escape(coupon)}</code>)" if coupon else ""),
        f"<b>UTR / Ref:</b> <code>{html.escape(utr[:60])}</code>",
    ])
    if note:
        lines.append(f"<b>Note:</b> {html.escape(note[:120])}")

    markup = {
        "inline_keyboard": [
            [
                {"text": f"✅ Approve ₹{amt}", "callback_data": f"upi:approve:{oid}"},
                {"text": "❌ Reject", "callback_data": f"upi:reject:{oid}"},
            ],
            [{"text": "Open Admin Billing →", "url": app_url("/admin")}],
        ]
    }
    return "\n".join(lines), markup


def format_user_payment_result(
    order: dict[str, Any],
    approved: bool,
    pass_exp: str = "",
    note: str = "",
) -> tuple[str, dict[str, Any]]:
    oid = html.escape(str(order.get("order_id") or ""))
    plan_name = html.escape(str(order.get("plan_name") or "1 Year Complete Pass"))
    amt = html.escape(str(order.get("final_amount") or ""))

    if approved:
        exp_str = f"\n<b>Valid Until:</b> {html.escape(pass_exp[:10])}" if pass_exp else ""
        text = (
            "🎉 <b>Payment Verified — Pro Pass Activated!</b>\n\n"
            f"<b>Plan:</b> {plan_name}\n"
            f"<b>Amount Paid:</b> ₹{amt}\n"
            f"<b>Order ID:</b> <code>{oid}</code>{exp_str}\n\n"
            "All paid SSC & Railway mocks, AI Tutor, Complete Notes, and Video Quizzes are now unlocked!"
        )
        btn = {"text": "Start Practicing →", "url": app_url("/exams?b=ssc")}
    else:
        reason = html.escape((note or "UTR could not be matched with our UPI statement.")[:180])
        text = (
            "❌ <b>UPI Payment Could Not Be Verified</b>\n\n"
            f"<b>Order ID:</b> <code>{oid}</code>\n"
            f"<b>Reason:</b> {reason}\n\n"
            "Please double-check your UTR/screenshot and resubmit or contact support."
        )
        btn = {"text": "Open My Passes →", "url": app_url("/my-passes")}

    return text, {"inline_keyboard": [[btn]]}


def format_admin_daily_summary(
    pending_count: int,
    orders_today: int,
    revenue_today: float,
) -> tuple[str, dict[str, Any]]:
    text = (
        "📊 <b>StudyPlanner Admin Morning Summary</b>\n\n"
        f"• Pending UPI verifications: <b>{pending_count}</b>\n"
        f"• Orders submitted today: <b>{orders_today}</b>\n"
        f"• Verified revenue today: <b>₹{round(revenue_today, 2)}</b>"
    )
    markup = {
        "inline_keyboard": [[{"text": "Review Pending Orders →", "url": app_url("/admin")}]]
    }
    return text, markup


async def send_message(
    chat_id: str,
    text: str,
    reply_markup: dict[str, Any] | None = None,
    parse_mode: str = "HTML",
) -> dict[str, Any] | None:
    if not is_configured() or not chat_id:
        return None
    payload: dict[str, Any] = {
        "chat_id": str(chat_id),
        "text": text[:4096],
        "parse_mode": parse_mode,
        "disable_web_page_preview": True,
    }
    if reply_markup:
        payload["reply_markup"] = reply_markup
    try:
        client = await db.get_client()
        res = await client.post(_tg_api_url("sendMessage"), json=payload, timeout=12.0)
        if res.status_code >= 400:
            logger.warning("Telegram sendMessage failed (%s): %s", res.status_code, res.text[:240])
            return None
        return res.json()
    except Exception as exc:
        logger.warning("Telegram sendMessage error: %s", exc)
        return None


async def send_photo_bytes(
    chat_id: str,
    photo_bytes: bytes,
    filename: str,
    caption: str,
    reply_markup: dict[str, Any] | None = None,
    parse_mode: str = "HTML",
) -> dict[str, Any] | None:
    if not is_configured() or not chat_id or not photo_bytes:
        return None
    import json

    data: dict[str, Any] = {
        "chat_id": str(chat_id),
        "caption": caption[:1024],
        "parse_mode": parse_mode,
    }
    if reply_markup:
        data["reply_markup"] = json.dumps(reply_markup)
    try:
        client = await db.get_client()
        res = await client.post(
            _tg_api_url("sendPhoto"),
            data=data,
            files={"photo": (filename or "proof.jpg", photo_bytes)},
            timeout=20.0,
        )
        if res.status_code >= 400:
            logger.warning("Telegram sendPhoto failed (%s): %s", res.status_code, res.text[:240])
            return None
        return res.json()
    except Exception as exc:
        logger.warning("Telegram sendPhoto error: %s", exc)
        return None


async def answer_callback_query(callback_id: str, text: str, show_alert: bool = False) -> None:
    if not is_configured() or not callback_id:
        return
    try:
        client = await db.get_client()
        await client.post(
            _tg_api_url("answerCallbackQuery"),
            json={"callback_query_id": callback_id, "text": text[:190], "show_alert": show_alert},
            timeout=8.0,
        )
    except Exception:
        pass


async def edit_message_after_action(
    chat_id: str,
    message_id: int,
    is_photo: bool,
    new_text: str,
) -> None:
    if not is_configured() or not chat_id or not message_id:
        return
    method = "editMessageCaption" if is_photo else "editMessageText"
    key = "caption" if is_photo else "text"
    payload = {
        "chat_id": str(chat_id),
        "message_id": message_id,
        key: new_text[:1024 if is_photo else 4096],
        "parse_mode": "HTML",
        "reply_markup": {"inline_keyboard": []},
    }
    try:
        client = await db.get_client()
        await client.post(_tg_api_url(method), json=payload, timeout=10.0)
    except Exception as exc:
        logger.warning("Telegram %s error: %s", method, exc)


async def set_webhook(webhook_url: str, secret_token: str = "") -> dict[str, Any]:
    if not is_configured():
        return {"ok": False, "description": "TELEGRAM_BOT_TOKEN is not configured."}
    payload: dict[str, Any] = {
        "url": webhook_url,
        "allowed_updates": ["message", "callback_query"],
    }
    if secret_token:
        payload["secret_token"] = secret_token
    client = await db.get_client()
    res = await client.post(_tg_api_url("setWebhook"), json=payload, timeout=12.0)
    return res.json()


async def create_user_notification(
    user_id: str,
    kind: str,
    title: str,
    body: str,
    href: str = "/",
) -> None:
    """Persist an in-app / browser notification row (best-effort)."""
    if not user_id:
        return
    try:
        await db.insert(
            "user_notifications",
            {
                "user_id": user_id,
                "kind": kind[:32],
                "title": title[:160],
                "body": body[:500],
                "href": href[:240],
                "read": False,
            },
        )
    except Exception as exc:
        logger.warning("user_notifications insert skipped: %s", exc)


async def get_all_admin_chat_ids() -> list[str]:
    ids = set(admin_chat_ids())
    try:
        rows, _ = await db.select(
            "telegram_links",
            select="chat_id",
            filters={"is_admin": "eq.true"},
            limit=50,
        )
        for r in rows or []:
            if r.get("chat_id"):
                ids.add(str(r["chat_id"]))
    except Exception:
        pass
    return sorted(ids)


async def notify_admins_upi_order(order: dict[str, Any]) -> None:
    """Send new UPI order (+ payment screenshot if uploaded) to all admin Telegram chats & in-app feed."""
    caption, markup = format_admin_upi_card(order)
    chat_ids = await get_all_admin_chat_ids()

    proof_bytes: bytes | None = None
    proof_key = str(order.get("proof_key") or "").strip().lstrip("/")
    if proof_key and chat_ids and is_configured():
        try:
            proof_bytes = await b2_storage.get_bytes("private", proof_key, ttl=60)
        except Exception:
            proof_bytes = None

    for cid in chat_ids:
        sent = None
        if proof_bytes:
            ext = proof_key.rsplit(".", 1)[-1].lower() if "." in proof_key else "jpg"
            sent = await send_photo_bytes(cid, proof_bytes, f"upi.{ext}", caption, reply_markup=markup)
        if not sent:
            await send_message(cid, caption, reply_markup=markup)

    # Also push into admin users' in-app/browser notification feed
    try:
        admins, _ = await db.select(
            "profiles",
            select="id",
            filters={"role": "in.(admin,owner)"},
            limit=20,
        )
        for a in admins or []:
            await create_user_notification(
                str(a["id"]),
                "admin_upi",
                f"New UPI Payment: ₹{order.get('final_amount')}",
                f"{order.get('username') or order.get('user_email') or 'Student'} · UTR {order.get('utr') or '—'}",
                "/admin",
            )
    except Exception:
        pass


async def notify_user_payment_decision(
    order: dict[str, Any],
    approved: bool,
    pass_exp: str = "",
    note: str = "",
) -> None:
    """Send instant payment approval/rejection alert to user via Telegram + in-app/browser feed."""
    uid = str(order.get("user_id") or "")
    if not uid:
        return
    title = "Pro Pass Activated!" if approved else "UPI Payment Rejected"
    body = (
        f"Your ₹{order.get('final_amount')} payment ({order.get('order_id')}) is verified. All exams unlocked!"
        if approved
        else f"Order {order.get('order_id')}: {note or 'UTR could not be matched.'}"
    )
    await create_user_notification(uid, "payment", title, body, "/my-passes")

    if not is_configured():
        return
    try:
        rows, _ = await db.select(
            "telegram_links",
            select="chat_id,payment_alerts",
            filters={"user_id": f"eq.{uid}"},
            limit=1,
        )
        if rows and rows[0].get("payment_alerts", True) and rows[0].get("chat_id"):
            text, markup = format_user_payment_result(order, approved, pass_exp=pass_exp, note=note)
            await send_message(str(rows[0]["chat_id"]), text, reply_markup=markup)
    except Exception as exc:
        logger.warning("notify_user_payment_decision telegram failed: %s", exc)
