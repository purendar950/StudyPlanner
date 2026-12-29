"""Website support routed through the existing bot's private admin chat."""
from __future__ import annotations

import hashlib
import re
from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, Field

from app.core.config import get_settings
from app.core.rate_limit import enforce_rate_limit
from app.core.supabase_db import db
from app.services import telegram_bot as tg

MESSAGES = "support_messages"
TOPICS = "support_topics"
LIMIT = 40


class SupportRequest(BaseModel):
    clientId: UUID
    text: str = Field(min_length=1, max_length=1500)


def destination():
    settings = get_settings()
    bot_id = settings.telegram_bot_token.strip().partition(":")[0]
    # Never share requests with groups, broadcast lists, or former linked admins.
    chat = next((v.strip() for v in settings.telegram_admin_chat_ids.split(",")
                 if re.fullmatch(r"[1-9][0-9]{0,18}", v.strip())), "")
    if not settings.telegram_webhook_secret or not chat or not bot_id.isdigit() or not tg.is_configured():
        return None
    return bot_id, chat


def public_message(row):
    return dict(id=str(row["id"]), sender=row["sender"], text=row["body"],
                status=row["status"], createdAt=row["created_at"])


async def inbox(user, before=None):
    filters = {"user_id": db.eq_(user.id)}
    if before is not None:
        filters["id"] = f"lt.{before}"
    rows, _ = await db.select(MESSAGES, select="id,sender,body,status,created_at",
                              filters=filters, order="id.desc", limit=LIMIT+1)
    return dict(available=bool(destination()), hasMore=len(rows) > LIMIT,
                messages=[public_message(r) for r in reversed(rows[:LIMIT])])


async def bot_call(method, payload):
    # Avoid leaking the token (part of the URL), message body or identity in exceptions.
    try:
        client = await db.get_client()
        response = await client.post(tg._tg_api_url(method), json=payload, timeout=9.0)
        result = response.json()
        if isinstance(result, dict):
            return result
    except Exception:
        pass
    return {}


async def topic_for(user_id, bot, chat, title):
    key = dict(user_id=user_id, bot_id=bot, admin_chat=chat)
    filters = {k: db.eq_(v) for k, v in key.items()}
    rows, _ = await db.select(TOPICS, filters=filters, limit=1)
    if rows:
        return rows[0]["topic_id"]
    info = (await bot_call("getMe", {})).get("result") or {}
    if not info.get("has_topics_enabled"):
        return None
    result = await bot_call("createForumTopic", {"chat_id": chat, "name": title})
    thread = (result.get("result") or {}).get("message_thread_id")
    if not thread:
        return None
    # Concurrent first messages must use the same winning topic.
    saved = await db.insert(TOPICS, {**key, "topic_id": thread}, ignore_duplicates=True,
                            on_conflict="user_id,bot_id,admin_chat")
    if not saved:
        saved, _ = await db.select(TOPICS, filters=filters, limit=1)
    return saved[0]["topic_id"] if saved else None


async def deliver(user, body):
    text = body.text.strip()
    if not text or "\x00" in text:
        raise HTTPException(400, "Type a message for the admin.")
    target = destination()
    if not target:
        raise HTTPException(503, "Admin messaging is unavailable right now.")
    await enforce_rate_limit("support_send", user.id, limit=5, window_sec=60.0)
    bot, chat = target
    request_key = f"student:{user.id}:{body.clientId}"
    # Reserve before sending. A duplicate POST must never contact Telegram twice.
    rows = await db.insert(MESSAGES, dict(user_id=user.id, sender="student", body=text,
                           request_key=request_key, bot_id=bot, admin_chat=chat, status="sending"),
                           ignore_duplicates=True, on_conflict="request_key")
    if not rows:
        existing, _ = await db.select(MESSAGES, filters={"user_id": db.eq_(user.id),
                                      "request_key": db.eq_(request_key)}, limit=1)
        if not existing or existing[0]["body"] != text:
            raise HTTPException(409, "Start a new message.")
        return public_message(existing[0])

    row_id = rows[0]["id"]
    ref = hashlib.sha256(user.id.encode()).hexdigest()[:10].upper()
    name = " ".join((user.full_name or user.username or "Student").split())[:48]
    title = f"{name} · {ref}"
    topic = await topic_for(user.id, bot, chat, title)
    payload = {"chat_id": chat, "text": f"StudyPlanner support · {title}\nUse Reply to answer this student.\n\n{text}",
               "link_preview_options": {"is_disabled": True}, "protect_content": True}
    if topic:
        payload["message_thread_id"] = topic
    result = await bot_call("sendMessage", payload)
    if topic and result.get("error_code") == 400 and "thread not found" in str(result.get("description")).lower():
        await db.delete(TOPICS, {"user_id": db.eq_(user.id), "admin_chat": db.eq_(chat),
                                 "topic_id": db.eq_(topic), "bot_id": db.eq_(bot)})
        payload.pop("message_thread_id")
        topic = None
        result = await bot_call("sendMessage", payload)
    sent = result.get("result") or {}
    mid = sent.get("message_id") if result.get("ok") else None
    saved = await db.update(MESSAGES, {"id": db.eq_(row_id), "user_id": db.eq_(user.id)},
                            dict(status="sent" if mid else "failed", telegram_id=mid or None, topic_id=topic))
    if not saved:
        raise HTTPException(503, "Unable to confirm delivery. Refresh your support messages.")
    return public_message(saved[0])


async def handle_reply(message):
    """Only accept explicit Telegram replies to bot messages we actually sent."""
    target = destination()
    parent = message.get("reply_to_message")
    if not target or not isinstance(parent, dict):
        return False
    bot, chat = target
    sender = message.get("from") or {}
    room = message.get("chat") or {}
    parent_sender = parent.get("from") or {}
    if (room.get("type") != "private" or str(room.get("id")) != chat
            or str(sender.get("id")) != chat or sender.get("is_bot")
            or str(parent_sender.get("id")) != bot or not parent_sender.get("is_bot")
            or str((parent.get("chat") or {}).get("id")) != chat):
        return False
    mid, reply_to = message.get("message_id"), parent.get("message_id")
    if not all(type(v) is int and v > 0 for v in (mid, reply_to)):
        return False
    rows, _ = await db.select(MESSAGES, select="user_id,topic_id", filters={
        "sender":"eq.student", "status":"eq.sent", "bot_id":db.eq_(bot),
        "admin_chat":db.eq_(chat), "telegram_id":db.eq_(reply_to)}, limit=1)
    if not rows:
        return False
    original = rows[0]
    if original.get("topic_id") and original["topic_id"] != message.get("message_thread_id"):
        return True
    text = (message.get("text") or "").strip()
    if not text or len(text)>3000 or text.startswith("/") or message.get("forward_origin"):
        await bot_call("sendMessage", {"chat_id": chat, "text": "Not sent. Reply with plain text up to 3,000 characters."})
        return True
    student = original["user_id"]
    result = await db.insert(MESSAGES, dict(user_id=student, sender="admin", body=text,
                             request_key=f"admin:{bot}:{chat}:{mid}", bot_id=bot, admin_chat=chat,
                             telegram_id=mid, topic_id=original.get("topic_id"), status="sent"),
                             ignore_duplicates=True, on_conflict="request_key")
    if result:
        await tg.create_user_notification(student, "support", "Admin replied",
                                          "Open your private support chat to read the reply.", "/support")
        await bot_call("setMessageReaction", {"chat_id":chat, "message_id":mid,
                                              "reaction":[{"type":"emoji","emoji":"👍"}]})
    return True
