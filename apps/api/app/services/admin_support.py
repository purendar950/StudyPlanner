"""Website support routed through the existing bot's private admin chat."""
from __future__ import annotations

import asyncio
import base64
import json
from datetime import datetime, timedelta, timezone
from typing import Literal

import hashlib
import re
from uuid import UUID

from fastapi import HTTPException, Response
from pydantic import BaseModel, Field

from app.core.config import get_settings
from app.core.rate_limit import enforce_rate_limit
from app.core.supabase_db import db
from app.services import telegram_bot as tg

MESSAGES = "support_messages"
TOPICS = "support_topics"
LIMIT = 40
CASES = "support_cases"
PRESENCE = "support_presence"
QUICK = "Thanks for reporting this. I’m checking it now and will reply here."



class SupportRequest(BaseModel):
    clientId: UUID
    text: str = Field(min_length=1, max_length=1500)
    category: Literal["Payment", "Test", "Question", "Account", "General"] = "General"
    image: str | None = Field(default=None, max_length=2100000)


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
                status=row["status"], createdAt=row["created_at"],
                **({"photo": True} if row.get("photo_id") else {}))


async def case_for(uid):
    rows, _ = await db.select(CASES, filters={"user_id": db.eq_(uid)}, limit=1)
    return rows[0] if rows else {}


async def presence():
    rows, _ = await db.select(PRESENCE, filters={"id": "eq.1"}, limit=1)
    if not rows:
        return "Offline"
    row = rows[0]
    if row["mode"] == "Online" and datetime.fromisoformat(row["updated_at"].replace("Z", "+00:00")) < datetime.now(timezone.utc)-timedelta(minutes=3):
        return "Offline"
    return row["mode"]


async def inbox(user, before=None, *, case=None):
    filters = {"user_id": db.eq_(user.id)}
    if before is not None:
        filters["id"] = f"lt.{before}"
    if case is None:
        case = await case_for(user.id)
    (rows,_), mode = await asyncio.gather(
        db.select(MESSAGES, select="id,sender,body,status,created_at,photo_id",
                  filters=filters, order="id.desc", limit=LIMIT+1), presence())
    return dict(available=bool(destination()) and case.get("state") != "blocked",
                presence=mode, state=case.get("state","new"),
                seen=str(case.get("seen",0)), unread=case.get("unread",0),
                latest=str(case.get("latest",0)), hasMore=len(rows) > LIMIT,
                messages=[public_message(r) for r in reversed(rows[:LIMIT])])


async def bot_call(method, payload):
    # Avoid leaking the token (part of the URL), message body or identity in exceptions.
    try:
        client = await db.get_client()
        if method == "sendPhoto":
            photo = payload.pop("photo")
            fields = {k: v if isinstance(v, str) else json.dumps(v) for k, v in payload.items()}
            response = await client.post(tg._tg_api_url(method), data=fields, timeout=14.0,
                                         files={"photo": ("screen.jpg", photo, "image/jpeg")})
        else:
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
    photo = None
    if body.image:
        try:
            photo = base64.b64decode(body.image, validate=True)
        except ValueError:
            raise HTTPException(400, "Invalid screenshot.") from None
        if not photo.startswith(b"\xff\xd8\xff") or not photo.endswith(b"\xff\xd9") or len(photo)>1500000 or len(text)>650:
            raise HTTPException(400,"Use a JPEG screenshot up to 1.5 MB with up to 650 characters.")
    if (await case_for(user.id)).get("state") == "blocked":
        raise HTTPException(403,"Support messaging is paused.")
    name = " ".join((user.full_name or user.username or "Student").split())[:48]
    bot, chat = target
    request_key = f"student:{user.id}:{body.clientId}"
    # Reserve before sending. A duplicate POST must never contact Telegram twice.
    rows = await db.insert(MESSAGES, dict(user_id=user.id, sender="student", body=text,
                           request_key=request_key, bot_id=bot, admin_chat=chat, status="sending",
                           display_name=name, category=body.category),
                           ignore_duplicates=True, on_conflict="request_key")
    if not rows:
        existing, _ = await db.select(MESSAGES, filters={"user_id": db.eq_(user.id),
                                      "request_key": db.eq_(request_key)}, limit=1)
        if not existing or existing[0]["body"] != text:
            raise HTTPException(409, "Start a new message.")
        return public_message(existing[0])

    row_id = rows[0]["id"]
    ref = hashlib.sha256(user.id.encode()).hexdigest()[:10].upper()
    title = f"{name} · {ref}"
    topic = await topic_for(user.id, bot, chat, title)
    caption = f"StudyPlanner support · {title}\n{body.category} · Use Reply to answer this student.\n\n{text}"
    payload = {"chat_id": chat, "protect_content": True, "reply_markup": keyboard(row_id)}
    if photo:
        payload.update(caption=caption,photo=photo)
    else:
        payload.update(text=caption,link_preview_options={"is_disabled":True})
    if topic:
        payload["message_thread_id"] = topic
    method = "sendPhoto" if photo else "sendMessage"
    result = await bot_call(method, dict(payload))
    if topic and result.get("error_code") == 400 and "thread not found" in str(result.get("description")).lower():
        await db.delete(TOPICS, {"user_id": db.eq_(user.id), "admin_chat": db.eq_(chat),
                                 "topic_id": db.eq_(topic), "bot_id": db.eq_(bot)})
        payload.pop("message_thread_id")
        topic = None
        result = await bot_call(method, dict(payload))
    sent = result.get("result") or {}
    mid = sent.get("message_id") if result.get("ok") else None
    saved = await db.update(MESSAGES, {"id": db.eq_(row_id), "user_id": db.eq_(user.id)},
                            dict(status="sent" if mid else "failed", telegram_id=mid or None, topic_id=topic,
                                 photo_id=(sent.get("photo") or [{}])[-1].get("file_id")))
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
    rows, _ = await db.select(MESSAGES, select="user_id,topic_id,id", filters={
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
    if (await case_for(student)).get("state")=="blocked":
        await bot_call("sendMessage", {"chat_id":chat, "text":"Unblock this student in the support inbox before replying."})
        return True
    result = await db.insert(MESSAGES, dict(user_id=student, sender="admin", body=text,
                             request_key=f"admin:{bot}:{chat}:{mid}", bot_id=bot, admin_chat=chat,
                             telegram_id=mid, topic_id=original.get("topic_id"), status="sent"),
                             ignore_duplicates=True, on_conflict="request_key")
    if result:
        await mark_seen(student, original["id"])
        await tg.create_user_notification(student, "support", "Admin replied",
                                          "Open your private support chat to read the reply.", "/support")
        await bot_call("setMessageReaction", {"chat_id":chat, "message_id":mid,
                                              "reaction":[{"type":"emoji","emoji":"👍"}]})
    return True


def inbox_link(row_id):
    base = getattr(get_settings(), "frontend_url", "") or "https://study-planner-sepia.vercel.app"
    if not base.startswith("https://"):
        base = "https://study-planner-sepia.vercel.app"
    return f"{base.rstrip('/')}/admin?tab=support&message={row_id}"


def keyboard(row_id):
    def button(label, action):
        return {"text": label, "callback_data": f"sphelp:{action}:{row_id}"}
    return {"inline_keyboard": [
        [button("Mark seen", "seen"), button("Resolve", "resolved"), button("Urgent", "urgent")],
        [button("Reply · Checking now", "ack"), {"text":"History & actions", "url":inbox_link(row_id)}],
    ]}


async def mark_seen(uid, mid):
    return await db.update(CASES, {"user_id": db.eq_(uid), "seen": f"lt.{mid}"}, {"seen": mid})


async def find_message(mid, owner=None):
    where = {"id": db.eq_(mid), "status": "eq.sent"}
    if owner:
        where["user_id"] = db.eq_(owner)
    rows, _ = await db.select(MESSAGES, filters=where, limit=1)
    if not rows:
        raise HTTPException(404, "Message not found.")
    return rows[0]


async def screenshot(mid, owner=None):
    row = await find_message(mid, owner)
    if not row.get("photo_id") or (destination() or ("",))[0] != row["bot_id"]:
        raise HTTPException(404, "No screenshot.")
    file = (await bot_call("getFile", {"file_id": row["photo_id"]})).get("result") or {}
    path = file.get("file_path", "")
    if re.fullmatch(r"photos/[a-zA-Z0-9_-]+\.jpg",path) and file.get("file_size",0)<=4000000:
        try:
            client = await db.get_client()
            response = await client.get("https://api.telegram.org/file/bot"+get_settings().telegram_bot_token.strip()+"/"+path, timeout=10)
            if response.status_code == 200 and response.content.startswith(b"\xff\xd8\xff"):
                return Response(response.content, media_type="image/jpeg",
                                headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"})
        except Exception:
            pass
    raise HTTPException(502, "Screenshot unavailable.")


async def change_case(uid, latest, action):
    patch = {"urgent": action=="urgent"} if action in ("urgent","normal") else {"state":action}
    if action=="resolved":
        patch["urgent"] = False
    rows = await db.update(CASES, {"user_id": db.eq_(uid), "latest": db.eq_(latest)}, patch)
    if not rows:
        raise HTTPException(409,"Conversation changed. Refresh and try again.")


async def web_reply(uid, text, key, mirror=True):
    case = await case_for(uid)
    if not case or case["state"]=="blocked" or not text.strip() or "\x00" in text:
        raise HTTPException(400,"Select an active conversation and enter a reply.")
    bot, chat = destination() or ("web","web")
    rows = await db.insert(MESSAGES, dict(user_id=uid, body=text.strip(), sender="admin", source="web",
                          request_key=f"web:{uid}:{key}", bot_id=bot, admin_chat=chat, status="sent"),
                          ignore_duplicates=True, on_conflict="request_key")
    if not rows:
        return
    await tg.create_user_notification(uid, "support", "Admin replied", "Open your private support chat to read the reply.", "/support")
    if mirror and destination():
        parent = await find_message(case["last_student"], uid)
        if parent["bot_id"]==bot and parent["admin_chat"]==chat:
            data = {"chat_id":chat, "protect_content":True, "text":"Replied from Admin Inbox\n"+text,
                    "reply_parameters":{"message_id":parent["telegram_id"]}, "link_preview_options":{"is_disabled":True}}
            if parent.get("topic_id"):
                data["message_thread_id"]=parent["topic_id"]
            await bot_call("sendMessage", data)


async def callback(cq):
    message = cq.get("message") or {}
    sender, chat, source = cq.get("from") or {}, message.get("chat") or {}, message.get("from") or {}
    match = re.fullmatch(r"sphelp:(urgent|resolved|seen|ack):([1-9]\d{0,17})", str(cq.get("data")))
    target = destination()
    if (not match or not target or chat.get("type")!="private" or str(chat.get("id"))!=target[1]
            or str(sender.get("id"))!=target[1] or not source.get("is_bot") or str(source.get("id"))!=target[0]):
        return "Unavailable"
    action, mid = match.groups()
    try:
        row = await find_message(int(mid))
        uid = row["user_id"]
        if (row["sender"]!="student" or (row["bot_id"],row["admin_chat"])!=target
                or row["telegram_id"]!=message.get("message_id")
                or (row.get("topic_id") and row["topic_id"]!=message.get("message_thread_id"))):
            return "Unavailable"
        case = await case_for(uid)
        if case.get("last_student")!=row["id"] or case.get("state")=="blocked":
            return "Open the latest conversation"
        await mark_seen(uid,row["id"])
        if action=="ack":
            if case["latest"]!=row["id"] or case["state"]=="resolved":
                return "Already handled"
            await web_reply(uid, QUICK, "ack:"+mid, mirror=False)
            return "Sent · Checking now"
        if action!="seen":
            await change_case(uid,case["latest"],action)
        return "Updated"
    except HTTPException:
        return "Open the latest conversation"


async def remind_pending():
    target = destination()
    if not target:
        return 0
    cutoff=(datetime.now(timezone.utc)-timedelta(hours=2)).isoformat()
    rows,_=await db.select(CASES,select="latest", filters={"state":"eq.pending","reminded":"eq.false",
                          "updated_at":"lt."+cutoff},order="updated_at.asc",limit=25)
    if not rows:
        return 0
    ids=[row["latest"] for row in rows]
    result=await bot_call("sendMessage",{"chat_id":target[1],"protect_content":True,
          "text":f"Support reminder · {len(ids)} unanswered conversations\n"+inbox_link(ids[0])})
    if not result.get("ok"):
        return 0
    await db.update(CASES,{"state":"eq.pending","latest":db.in_(ids)},{"reminded":True})
    return len(ids)
