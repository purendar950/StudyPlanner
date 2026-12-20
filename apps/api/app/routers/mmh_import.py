"""Import selected MMH mocks into StudyPlanner."""
from __future__ import annotations

import json
import time

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.core.b2 import b2_storage
from app.core.security import AuthUser, require_admin
from app.routers.admin import _attach_quiz_to_exam_hub, _log_audit
from app.routers.mmh_sync import load_feed, save_feed
from app.services import mmh_session

mmh_import_router = APIRouter(prefix="/api/admin/mmh", tags=["mmh-sync"])

MMH_API = "https://mockmatrixhub.in/api/tests/"
PACK_PREFIX = "qb/packs/ssc-mmh-qb-"


class ImportItem(BaseModel):
    id: str
    section: str = ""
    board: str = ""
    exam: str = ""
    src_file: str = ""
    list_key: str = "full_mocks"
    kind: str = "full"


class ImportReq(BaseModel):
    items: list[ImportItem]


async def _http_get(url: str, headers: dict, timeout: float = 40.0) -> httpx.Response:
    async with httpx.AsyncClient(follow_redirects=True) as client:
        return await client.get(url, headers=headers, timeout=timeout)


def _txt(x) -> dict:
    if isinstance(x, dict):
        return {"en": str(x.get("en") or ""), "hi": str(x.get("hi") or "")}
    return {"en": str(x or ""), "hi": ""}


def convert_question(q: dict) -> dict:
    opts = [_txt(q.get(f"option_{i}")) for i in range(1, 5)]
    return {
        "subject": str(q.get("subject") or "General"),
        "topic": str(q.get("topic") or ""),
        "question": _txt(q.get("question")),
        "option_1": opts[0], "option_2": opts[1], "option_3": opts[2], "option_4": opts[3],
        "option_5": {"en": "", "hi": ""},
        "answer": str(q.get("answer") or ""),
        "solution_text": _txt(q.get("solution_text")),
        "solution_video": "",
    }


async def _free_pack_key() -> str:
    for i in range(1, 200):
        key = f"{PACK_PREFIX}{i:03d}.json"
        try:
            pack = await b2_storage.get_json("private", key, ttl=0)
        except (FileNotFoundError, KeyError):
            return key
        if isinstance(pack, dict) and len(pack) < 500:
            return key
    return f"{PACK_PREFIX}199.json"


@mmh_import_router.post("/import")
async def mmh_import(body: ImportReq, user: AuthUser = Depends(require_admin)) -> dict:
    if not body.items:
        raise HTTPException(status_code=400, detail="No mocks selected")
    sess = await mmh_session.load_session()
    now = int(time.time())
    if not sess or int(sess.get("expires_at") or 0) <= now:
        raise HTTPException(status_code=401, detail="MMH_SESSION_EXPIRED")
    token = str(sess["access_token"])
    username = str(sess.get("username") or "")
    feed = await load_feed()
    feed_map = {(i.get("id"), i.get("section")): i for i in feed.get("items") or []}
    results = []
    imported = failed = 0
    for it in body.items:
        try:
            from urllib.parse import quote
            url = f"{MMH_API}?id={quote(it.id, safe='')}"
            if it.section:
                url += f"&section={quote(it.section, safe='')}"
            url += f"&ek={quote(username, safe='')}"
            r = await _http_get(url, {"Authorization": f"Bearer {token}", "User-Agent": "Mozilla/5.0",
                                      "Referer": "https://mockmatrixhub.in/"})
            if r.status_code != 200:
                raise ValueError(f"MMH HTTP {r.status_code}")
            payload = r.json()
            meta = payload.get("meta") or {}
            tid = str(meta.get("id") or it.id)
            sections = payload.get("sections") or {}
            questions = payload.get("questions") or {}
            if not sections or not questions:
                raise ValueError("MMH returned no questions")
            pack_key = await _free_pack_key()
            try:
                pack = dict(await b2_storage.get_json("private", pack_key, ttl=0))
            except (FileNotFoundError, KeyError):
                pack = {}
            for qid, q in questions.items():
                pack[str(qid)] = convert_question(q)
            await b2_storage.upload_bytes("private", pack_key,
                                         json.dumps(pack, ensure_ascii=False).encode("utf-8"), "application/json")
            b2_storage.purge_cache(pack_key)

            secs = {}
            ordered = []
            total = 0
            for sname, sec in sections.items():
                pairs = sec if isinstance(sec, list) else (sec.get("questions") or [])
                qlist = []
                for x in pairs:
                    qid = x[1] if isinstance(x, (list, tuple)) and len(x) > 1 else x
                    if str(qid) in pack:
                        qlist.append(str(qid))
                if not qlist:
                    continue
                ordered.append(sname)
                tm = int(meta.get("timer_seconds") or 900) if isinstance(sec, list) else int(sec.get("time_seconds") or meta.get("timer_seconds") or 900)
                secs[sname] = {"time_seconds": tm,
                               "questions": [[f"{sname}-{i+1}", q] for i, q in enumerate(qlist)]}
                total += len(qlist)
            if not ordered:
                raise ValueError("No matching questions")
            manifest = {
                "meta": {
                    "id": tid,
                    "title": str(meta.get("title") or tid),
                    "attemptsKey": it.board or "ssc-sub",
                    "type": "paid" if it.kind != "full" else "free",
                    "duration_seconds": int(meta.get("timer_seconds") or 900),
                    "total_questions": total,
                    "correct_score": float(meta.get("correct_score") or 1),
                    "negative_score": float(meta.get("negative_score") or 0.33),
                    "section_order": ordered,
                    "qualifying_sections": meta.get("qualifying_sections") or [],
                },
                "pack_keys": [pack_key],
                "sections": secs,
            }
            raw = json.dumps(manifest, ensure_ascii=False).encode("utf-8")
            await b2_storage.upload_bytes("private", f"tests/{tid}.json", raw, "application/json")
            if it.section:
                await b2_storage.upload_bytes("private", f"tests/{tid}-{it.section.lower()}.json", raw, "application/json")
            attached = {}
            if it.exam:
                attached = await _attach_quiz_to_exam_hub(
                    {"id": tid, "title": manifest["meta"]["title"], "parts": [total], "type": manifest["meta"]["type"]},
                    it.board or "ssc", it.exam, it.src_file, it.list_key, it.kind)
            item = feed_map.get((it.id, it.section))
            if item is not None:
                item["status"] = "imported"
                item["imported_at"] = int(time.time())
            imported += 1
            results.append({"id": it.id, "section": it.section, "ok": True, "test_id": tid,
                            "questions": total, "attached": attached})
            await _log_audit(user, "mmh.import", "mmh", tid, {"questions": total, "board": it.board, "exam": it.exam})
        except Exception as exc:  # one bad mock must not stop the rest
            failed += 1
            item = feed_map.get((it.id, it.section))
            if item is not None:
                item["status"] = "failed"
                item["error"] = str(exc)[:300]
            results.append({"id": it.id, "section": it.section, "ok": False, "error": str(exc)[:300]})
    await save_feed(feed)
    return {"ok": True, "imported": imported, "failed": failed, "results": results}
