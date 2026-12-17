import asyncio
from typing import Any
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.core.b2 import b2_storage
from app.core.config import get_settings
from app.core.security import AuthUser, require_user
from app.core.supabase_db import db

router = APIRouter(prefix="/api/saved", tags=["saved"])

# In-memory cache mapping quid -> pack_key for fast hydration across sharded B2 QBank files
_QID_TO_PACK: dict[str, str] = {}
_SCANNED_PACKS: set[str] = set()


class SaveQuestionReq(BaseModel):
    quid: str
    subject: str
    topic: str


class QuidsReq(BaseModel):
    quids: list[str]
    pack_keys: list[str] = []


class MoveQuestionsReq(BaseModel):
    quids: list[str]
    subject: str
    topic: str


class FolderActionReq(BaseModel):
    action: str  # "rename" | "rename_subject" | "delete" | "delete_subject"
    subject: str
    topic: str | None = None
    new_subject: str | None = None
    new_topic: str | None = None


async def _get_or_create_folder(user_id: str, subject: str, topic: str) -> int:
    clean_sub = subject.strip() or "General"
    clean_top = topic.strip() or "Misc"
    folders, _ = await db.select(
        "saved_folders",
        select="id",
        filters={"user_id": f"eq.{user_id}", "subject": f"eq.{clean_sub}", "topic": f"eq.{clean_top}"},
        limit=1,
    )
    if folders:
        return int(folders[0]["id"])
    created = await db.insert("saved_folders", {"user_id": user_id, "subject": clean_sub, "topic": clean_top})
    return int(created[0]["id"])


async def _prune_empty_folders(user_id: str) -> None:
    folders, _ = await db.select("saved_folders", select="id", filters={"user_id": db.eq_(user_id)}, limit=1000)
    items, _ = await db.select("saved_questions", select="folder_id", filters={"user_id": db.eq_(user_id)}, limit=5000)
    used_fids = {int(it["folder_id"]) for it in items}
    for f in folders:
        fid = int(f["id"])
        if fid not in used_fids:
            await db.delete("saved_folders", {"user_id": db.eq_(user_id), "id": db.eq_(fid)})


@router.get("/tree")
async def get_saved_tree(user: AuthUser = Depends(require_user)):
    settings = get_settings()
    folders, _ = await db.select(
        "saved_folders",
        select="id,subject,topic",
        filters={"user_id": db.eq_(user.id)},
        order="subject.asc,topic.asc",
        limit=1000,
    )
    items, _ = await db.select(
        "saved_questions",
        select="folder_id,quid,saved_at",
        filters={"user_id": db.eq_(user.id)},
        order="saved_at.desc",
        limit=5000,
    )
    limit = settings.paid_saved_limit if user.is_paid else settings.free_saved_limit
    visible_items = items if user.is_paid else items[:limit]
    return {
        "ok": True,
        "paid": user.is_paid,
        "limit": limit,
        "total": len(items),
        "visible": len(visible_items),
        "folders": [[f["id"], f["subject"], f["topic"]] for f in folders],
        "items": [{"fid": it["folder_id"], "quid": it["quid"], "saved_at": it["saved_at"]} for it in visible_items],
    }


@router.post("/status")
async def get_saved_status(body: QuidsReq, user: AuthUser = Depends(require_user)):
    wanted = [str(q).strip() for q in body.quids if str(q).strip()][:200]
    if wanted:
        (_, total_count), (matched_items, _) = await asyncio.gather(
            db.select(
                "saved_questions",
                select="id",
                filters={"user_id": db.eq_(user.id)},
                limit=1,
                count_exact=True,
            ),
            db.select(
                "saved_questions",
                select="quid,folder_id",
                filters={"user_id": db.eq_(user.id), "quid": db.in_(wanted)},
                limit=len(wanted),
            ),
        )
        saved_map = {it["quid"]: it["folder_id"] for it in matched_items}
        return {"ok": True, "saved": saved_map, "used": total_count or len(matched_items), "paid": user.is_paid}

    items, total_count = await db.select(
        "saved_questions",
        select="quid,folder_id",
        filters={"user_id": db.eq_(user.id)},
        limit=5000,
        count_exact=True,
    )
    saved_map = {it["quid"]: it["folder_id"] for it in items}
    return {"ok": True, "saved": saved_map, "used": total_count or len(items), "paid": user.is_paid}


@router.post("/save")
async def save_question(body: SaveQuestionReq, user: AuthUser = Depends(require_user)):
    settings = get_settings()
    limit = settings.paid_saved_limit if user.is_paid else settings.free_saved_limit
    existing, _ = await db.select(
        "saved_questions",
        select="id,quid,folder_id",
        filters={"user_id": db.eq_(user.id)},
        limit=5000,
    )
    fid = await _get_or_create_folder(user.id, body.subject, body.topic)

    match = next((x for x in existing if x["quid"] == body.quid), None)
    if match:
        if int(match["folder_id"]) != fid:
            await db.update("saved_questions", {"id": f"eq.{match['id']}"}, {"folder_id": fid})
            await _prune_empty_folders(user.id)
        return {"ok": True, "already": True, "fid": fid}

    if len(existing) >= limit:
        raise HTTPException(status_code=402, detail=f"Saved limit ({limit}) reached")

    await db.insert("saved_questions", {"user_id": user.id, "folder_id": fid, "quid": body.quid})
    return {"ok": True, "fid": fid}


@router.post("/move")
async def move_saved_questions(body: MoveQuestionsReq, user: AuthUser = Depends(require_user)):
    if not body.quids:
        return {"ok": True, "moved": 0}
    fid = await _get_or_create_folder(user.id, body.subject, body.topic)
    moved = 0
    for quid in body.quids[:500]:
        rows = await db.update(
            "saved_questions",
            {"user_id": f"eq.{user.id}", "quid": f"eq.{quid}"},
            {"folder_id": fid},
        )
        if rows:
            moved += len(rows)
    await _prune_empty_folders(user.id)
    return {"ok": True, "moved": moved, "fid": fid}


@router.post("/folder")
async def manage_saved_folder(body: FolderActionReq, user: AuthUser = Depends(require_user)):
    act = body.action.strip().lower()
    sub = body.subject.strip()
    top = (body.topic or "").strip()

    folders, _ = await db.select(
        "saved_folders",
        select="id,subject,topic",
        filters={"user_id": f"eq.{user.id}", "subject": f"eq.{sub}"},
    )

    if act == "delete":
        targets = [f for f in folders if f["topic"] == top]
        for f in targets:
            await db.delete("saved_folders", {"user_id": f"eq.{user.id}", "id": f"eq.{f['id']}"})
        return {"ok": True}

    if act == "delete_subject":
        for f in folders:
            await db.delete("saved_folders", {"user_id": f"eq.{user.id}", "id": f"eq.{f['id']}"})
        return {"ok": True}

    if act == "rename":
        new_sub = (body.new_subject or sub).strip() or sub
        new_top = (body.new_topic or top).strip() or "Misc"
        targets = [f for f in folders if f["topic"] == top]
        if not targets:
            raise HTTPException(status_code=404, detail="Folder not found")
        target_fid = await _get_or_create_folder(user.id, new_sub, new_top)
        for f in targets:
            fid = int(f["id"])
            if fid != target_fid:
                await db.update(
                    "saved_questions",
                    {"user_id": f"eq.{user.id}", "folder_id": f"eq.{fid}"},
                    {"folder_id": target_fid},
                )
        await _prune_empty_folders(user.id)
        return {"ok": True, "fid": target_fid}

    if act == "rename_subject":
        new_sub = (body.new_subject or "").strip()
        if not new_sub:
            raise HTTPException(status_code=400, detail="new_subject is required")
        for f in folders:
            fid = int(f["id"])
            target_fid = await _get_or_create_folder(user.id, new_sub, f["topic"])
            if fid != target_fid:
                await db.update(
                    "saved_questions",
                    {"user_id": f"eq.{user.id}", "folder_id": f"eq.{fid}"},
                    {"folder_id": target_fid},
                )
        await _prune_empty_folders(user.id)
        return {"ok": True}

    raise HTTPException(status_code=400, detail="Unsupported folder action")


@router.post("/remove")
async def remove_saved(body: QuidsReq, user: AuthUser = Depends(require_user)):
    quids = [str(q).strip() for q in body.quids if str(q).strip()][:500]
    if quids:
        await db.delete("saved_questions", {"user_id": db.eq_(user.id), "quid": db.in_(quids)})
    await _prune_empty_folders(user.id)
    return {"ok": True}


@router.post("/questions")
async def hydrate_saved_questions(body: QuidsReq, user: AuthUser = Depends(require_user)):
    wanted = [q for q in body.quids if q][:200]
    if not wanted:
        return {"ok": True, "questions": {}}

    questions: dict[str, Any] = {}
    remaining = set(wanted)

    # 1. Fast path: any quids whose pack is already cached in _QID_TO_PACK
    known_packs = sorted({pk for q in wanted if (pk := _QID_TO_PACK.get(q))})
    if known_packs:
        packs = await asyncio.gather(
            *[b2_storage.get_json("private", pk) for pk in known_packs],
            return_exceptions=True,
        )
        for pack in packs:
            if isinstance(pack, dict):
                for q in list(remaining):
                    if q in pack:
                        questions[q] = pack[q]
                        remaining.discard(q)

    if not remaining:
        return {"ok": True, "questions": questions}

    # 2. Discover B2 question bank packs + explicit hints and scan until all wanted quids are found
    candidates: list[str] = []
    for pk in [*body.pack_keys, "qb/packs/ssc-cgl-pack-1.json"]:
        if pk and pk not in candidates:
            candidates.append(pk)

    try:
        listed_packs = await b2_storage.list_keys("private", "packs/")
        listed_qb = await b2_storage.list_keys("private", "qb/packs/")
        for pk in [*listed_packs, *listed_qb]:
            if pk.endswith(".json") and pk not in candidates:
                candidates.append(pk)
    except Exception:
        pass

    to_scan = [pk for pk in candidates if pk not in _SCANNED_PACKS]
    if not to_scan and candidates:
        # Fallback re-scan if index was incomplete
        to_scan = candidates

    batch_size = 8
    for i in range(0, len(to_scan), batch_size):
        if not remaining:
            break
        batch = to_scan[i : i + batch_size]
        results = await asyncio.gather(
            *[b2_storage.get_json("private", pk) for pk in batch],
            return_exceptions=True,
        )
        for pk, pack in zip(batch, results):
            if not isinstance(pack, dict):
                continue
            _SCANNED_PACKS.add(pk)
            for k in pack.keys():
                _QID_TO_PACK[k] = pk
            for q in list(remaining):
                if q in pack:
                    questions[q] = pack[q]
                    remaining.discard(q)

    return {"ok": True, "questions": questions}
