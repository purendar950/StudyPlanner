from datetime import datetime, timezone
import json
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from pydantic import BaseModel

from app.core.b2 import b2_storage
from app.core.security import AuthUser, require_user
from app.core.supabase_db import db

router = APIRouter(prefix="/api/reports", tags=["reports"])

MAX_PROOF_BYTES = 5 * 1024 * 1024


class ReplyReq(BaseModel):
    quid: str
    text: str


class SeenReq(BaseModel):
    quids: list[str]


class FlagStatusReq(BaseModel):
    quids: list[str]


@router.post("/create")
async def create_report(
    report: str = Form(...),
    file: UploadFile | None = File(default=None),
    user: AuthUser = Depends(require_user),
):
    try:
        payload = json.loads(report)
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail="Invalid report payload") from exc

    quid = str(payload.get("quid") or "").strip()
    quiz_id = str(payload.get("quiz_id") or "").strip()
    reason = str(payload.get("reason") or "").strip()
    details = str(payload.get("details") or "").strip()
    if not quid or not quiz_id or not reason or not details:
        raise HTTPException(status_code=400, detail="Missing required report fields")

    existing, _ = await db.select(
        "question_reports",
        select="id",
        filters={"user_id": f"eq.{user.id}", "quid": f"eq.{quid}"},
        limit=1,
    )
    if existing:
        return {"ok": True, "already": True}

    proof_key = None
    if file is not None:
        if file.content_type not in ("image/jpeg", "image/png"):
            raise HTTPException(status_code=400, detail="Only JPG or PNG images are allowed")
        raw = await file.read()
        if len(raw) > MAX_PROOF_BYTES:
            raise HTTPException(status_code=400, detail="Image must be <= 5 MB")
        ext = "png" if file.content_type == "image/png" else "jpg"
        proof_key = f"report-proofs/{user.id}/{uuid4().hex}.{ext}"
        await b2_storage.upload_bytes("private", proof_key, raw, file.content_type)

    msg: dict[str, Any] = {
        "from": "user",
        "reason": reason,
        "details": details,
        "text": f"{reason}: {details}",
        "at": datetime.now(timezone.utc).isoformat(),
    }
    if proof_key:
        msg["proof_key"] = proof_key

    await db.insert(
        "question_reports",
        {
            "user_id": user.id,
            "quid": quid,
            "quiz_id": quiz_id,
            "section": payload.get("section") or "",
            "local_id": payload.get("local_id") or "",
            "status": "review",
            "seen_by_user": True,
            "chat": [msg],
        },
    )
    return {"ok": True, "already": False}


@router.get("/my")
async def list_my_reports(
    tab: str = Query("updated"),
    offset: int = Query(0, ge=0),
    user: AuthUser = Depends(require_user),
):
    status_filter = "eq.review" if tab == "review" else "neq.review"
    rows, _ = await db.select(
        "question_reports",
        select="quid,quiz_id,section,local_id,status,seen_by_user,chat,updated_at",
        filters={"user_id": f"eq.{user.id}", "status": status_filter},
        order="updated_at.desc",
        limit=25,
        offset=offset,
    )
    return {"ok": True, "items": rows, "next": offset + len(rows) if len(rows) == 25 else None}


@router.post("/reply")
async def reply_to_report(body: ReplyReq, user: AuthUser = Depends(require_user)):
    rows, _ = await db.select(
        "question_reports",
        select="id,chat",
        filters={"user_id": f"eq.{user.id}", "quid": f"eq.{body.quid}"},
        limit=1,
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Report not found")
    chat = list(rows[0].get("chat") or [])
    chat.append({
        "from": "user",
        "text": body.text.strip(),
        "at": datetime.now(timezone.utc).isoformat(),
    })
    await db.update(
        "question_reports",
        filters={"id": f"eq.{rows[0]['id']}"},
        payload={"chat": chat, "updated_at": datetime.now(timezone.utc).isoformat()},
    )
    return {"ok": True, "chat": chat}


@router.post("/seen")
async def mark_reports_seen(body: SeenReq, user: AuthUser = Depends(require_user)):
    for quid in body.quids:
        await db.update(
            "question_reports",
            filters={"user_id": f"eq.{user.id}", "quid": f"eq.{quid}"},
            payload={"seen_by_user": True},
        )
    return {"ok": True}


@router.post("/status")
async def check_flag_updates(body: FlagStatusReq, user: AuthUser = Depends(require_user)):
    rows, _ = await db.select(
        "question_reports",
        select="quid,status,seen_by_user,updated_at",
        filters={"user_id": f"eq.{user.id}", "seen_by_user": "eq.false"},
        limit=20,
    )
    updates = {r["quid"]: r for r in rows if not body.quids or r["quid"] in body.quids}
    return {"ok": True, "updates": updates}
