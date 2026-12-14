from typing import Any
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.core.b2 import b2_storage
from app.core.config import get_settings
from app.core.security import AuthUser, require_user
from app.core.supabase_db import db

router = APIRouter(prefix="/api/saved", tags=["saved"])


class SaveQuestionReq(BaseModel):
    quid: str
    subject: str
    topic: str


class QuidsReq(BaseModel):
    quids: list[str]
    pack_keys: list[str] = ["qb/packs/ssc-cgl-pack-1.json"]


@router.get("/tree")
async def get_saved_tree(user: AuthUser = Depends(require_user)):
    settings = get_settings()
    folders, _ = await db.select(
        "saved_folders",
        select="id,subject,topic",
        filters={"user_id": f"eq.{user.id}"},
        order="subject.asc,topic.asc",
    )
    items, _ = await db.select(
        "saved_questions",
        select="folder_id,quid,saved_at",
        filters={"user_id": f"eq.{user.id}"},
        order="saved_at.desc",
    )
    limit = settings.paid_saved_limit if user.is_paid else settings.free_saved_limit
    return {
        "ok": True,
        "paid": user.is_paid,
        "limit": limit,
        "total": len(items),
        "visible": min(len(items), limit),
        "folders": [[f["id"], f["subject"], f["topic"]] for f in folders],
        "items": [{"fid": it["folder_id"], "quid": it["quid"], "saved_at": it["saved_at"]} for it in items[:limit]],
    }


@router.post("/status")
async def get_saved_status(body: QuidsReq, user: AuthUser = Depends(require_user)):
    items, _ = await db.select(
        "saved_questions",
        select="quid,folder_id",
        filters={"user_id": f"eq.{user.id}"},
    )
    saved_map = {it["quid"]: it["folder_id"] for it in items}
    if body.quids:
        saved_map = {q: saved_map[q] for q in body.quids if q in saved_map}
    return {"ok": True, "saved": saved_map, "used": len(items), "paid": user.is_paid}


@router.post("/save")
async def save_question(body: SaveQuestionReq, user: AuthUser = Depends(require_user)):
    settings = get_settings()
    limit = settings.paid_saved_limit if user.is_paid else settings.free_saved_limit
    existing, _ = await db.select("saved_questions", select="id,quid", filters={"user_id": f"eq.{user.id}"})
    if any(x["quid"] == body.quid for x in existing):
        return {"ok": True, "already": True}
    if len(existing) >= limit:
        raise HTTPException(status_code=402, detail=f"Saved limit ({limit}) reached")

    subject = body.subject.strip() or "General"
    topic = body.topic.strip() or "Misc"
    folders, _ = await db.select(
        "saved_folders",
        select="id",
        filters={"user_id": f"eq.{user.id}", "subject": f"eq.{subject}", "topic": f"eq.{topic}"},
        limit=1,
    )
    if folders:
        fid = folders[0]["id"]
    else:
        created = await db.insert("saved_folders", {"user_id": user.id, "subject": subject, "topic": topic})
        fid = created[0]["id"]

    await db.insert("saved_questions", {"user_id": user.id, "folder_id": fid, "quid": body.quid})
    return {"ok": True, "fid": fid}


@router.post("/remove")
async def remove_saved(body: QuidsReq, user: AuthUser = Depends(require_user)):
    for quid in body.quids:
        await db.delete("saved_questions", {"user_id": f"eq.{user.id}", "quid": f"eq.{quid}"})
    return {"ok": True}


@router.post("/questions")
async def hydrate_saved_questions(body: QuidsReq, user: AuthUser = Depends(require_user)):
    bank: dict[str, Any] = {}
    for pk in body.pack_keys:
        try:
            pack = await b2_storage.get_json("private", pk)
            if isinstance(pack, dict):
                bank.update(pack)
        except FileNotFoundError:
            continue

    questions = {q: bank[q] for q in body.quids if q in bank}
    return {"ok": True, "questions": questions}
