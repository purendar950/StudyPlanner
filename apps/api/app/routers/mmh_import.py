"""Import selected MMH mocks into StudyPlanner."""
from __future__ import annotations

import json
import re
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
    type: str = ""  # "", "free", "paid"


class ImportReq(BaseModel):
    items: list[ImportItem]


async def _http_get(url: str, headers: dict, timeout: float = 40.0) -> httpx.Response:
    async with httpx.AsyncClient(follow_redirects=True) as client:
        return await client.get(url, headers=headers, timeout=timeout)


def _txt(x) -> dict:
    if isinstance(x, dict):
        return {"en": str(x.get("en") or ""), "hi": str(x.get("hi") or "")}
    return {"en": str(x or ""), "hi": ""}


def _img(val) -> str | dict:
    if isinstance(val, dict):
        return {"en": str(val.get("en") or ""), "hi": str(val.get("hi") or "")}
    return str(val or "")


def convert_question(q: dict) -> dict:
    opts = [_txt(q.get(f"option_{i}")) for i in range(1, 5)]
    out = {
        "subject": str(q.get("subject") or "General"),
        "topic": str(q.get("topic") or ""),
        "question": _txt(q.get("question")),
        "option_1": opts[0],
        "option_2": opts[1],
        "option_3": opts[2],
        "option_4": opts[3],
        "option_5": _txt(q.get("option_5")),
        "answer": str(q.get("answer") or ""),
        "solution_text": _txt(q.get("solution_text")),
        "solution_video": str(q.get("solution_video") or ""),
    }
    if q.get("question_image"):
        out["question_image"] = _img(q.get("question_image"))
    for i in range(1, 6):
        k = f"option_image_{i}"
        if q.get(k):
            out[k] = str(q.get(k) or "")
    if q.get("solution_image"):
        out["solution_image"] = _img(q.get("solution_image"))
    return out


async def _free_pack_key() -> tuple[str, dict]:
    """Find the latest non-full MMH question pack in 1 list_keys + 1 get_json call."""
    existing = await b2_storage.list_keys("private", PACK_PREFIX, ttl=30)
    numbered: list[tuple[int, str]] = []
    for k in existing:
        m = re.search(r"ssc-mmh-qb-(\d+)\.json$", k)
        if m:
            numbered.append((int(m.group(1)), k))
    if not numbered:
        return f"{PACK_PREFIX}001.json", {}

    numbered.sort()
    last_num, last_key = numbered[-1]
    try:
        pack = dict(await b2_storage.get_json("private", last_key, ttl=0))
        if len(pack) < 500:
            return last_key, pack
    except (FileNotFoundError, KeyError):
        return last_key, {}
    nxt = min(999, last_num + 1)
    return f"{PACK_PREFIX}{nxt:03d}.json", {}


async def import_mmh_items(
    items: list[ImportItem],
    *,
    token: str,
    username: str,
    user: AuthUser | None = None,
    max_seconds: float = 0.0,
) -> dict:
    """Fetch, convert, upload to B2 private, attach to catalog, and update MMH feed."""
    if not items:
        return {"ok": True, "imported": 0, "failed": 0, "results": [], "stopped_early": False}
    started = time.monotonic()
    feed = await load_feed()
    feed_map = {(i.get("id"), i.get("section")): i for i in feed.get("items") or []}
    results = []
    imported = failed = skipped = 0
    stopped_early = False

    # Load all existing B2 test manifests once so already-added mocks are never duplicated
    try:
        existing_keys = await b2_storage.list_keys("private", "tests/", ttl=0)
        existing_ids = {k.split("/")[-1][:-5].lower() for k in existing_keys if k.endswith(".json")}
    except Exception:
        existing_ids = set()

    pack_key, pack = await _free_pack_key()
    pack_dirty = False

    for idx, it in enumerate(items):
        if max_seconds > 0 and idx > 0 and (time.monotonic() - started) >= max_seconds:
            stopped_early = True
            break
        try:
            pre_sec_slug = re.sub(r"\s+", "", it.section.strip().lower()) if it.section else ""
            pre_stored_id = f"{it.id}-{pre_sec_slug}" if pre_sec_slug else it.id
            if pre_stored_id.lower() in existing_ids:
                item = feed_map.get((it.id, it.section))
                if item is not None:
                    item["status"] = "imported"
                    item["error"] = ""
                skipped += 1
                results.append({
                    "id": it.id,
                    "section": it.section,
                    "ok": True,
                    "skipped": True,
                    "test_id": pre_stored_id,
                })
                continue

            from urllib.parse import quote
            url = f"{MMH_API}?id={quote(it.id, safe='')}"
            if it.section:
                url += f"&section={quote(it.section, safe='')}"
            url += f"&ek={quote(username, safe='')}"
            r = await _http_get(
                url,
                {
                    "Authorization": f"Bearer {token}",
                    "User-Agent": "Mozilla/5.0",
                    "Referer": "https://mockmatrixhub.in/",
                },
            )
            if r.status_code != 200:
                raise ValueError(f"MMH HTTP {r.status_code}")
            payload = r.json()
            meta = payload.get("meta") or {}
            tid = str(meta.get("id") or it.id)
            sec_slug = re.sub(r"\s+", "", it.section.strip().lower()) if it.section else ""
            stored_id = f"{tid}-{sec_slug}" if sec_slug else tid
            if stored_id.lower() in existing_ids:
                item = feed_map.get((it.id, it.section))
                if item is not None:
                    item["status"] = "imported"
                    item["error"] = ""
                skipped += 1
                results.append({
                    "id": it.id,
                    "section": it.section,
                    "ok": True,
                    "skipped": True,
                    "test_id": stored_id,
                })
                continue
            sections = payload.get("sections") or {}
            questions = payload.get("questions") or {}
            if not sections or not questions:
                raise ValueError("MMH returned no questions")

            if len(pack) >= 500:
                if pack_dirty:
                    await b2_storage.upload_bytes(
                        "private",
                        pack_key,
                        json.dumps(pack, ensure_ascii=False).encode("utf-8"),
                        "application/json",
                    )
                    b2_storage.purge_cache(pack_key)
                    pack_dirty = False
                m_cur = re.search(r"ssc-mmh-qb-(\d+)\.json$", pack_key)
                nxt_num = min(999, (int(m_cur.group(1)) if m_cur else 1) + 1)
                pack_key = f"{PACK_PREFIX}{nxt_num:03d}.json"
                pack = {}

            for qid, q in questions.items():
                pack[str(qid)] = convert_question(q)
            pack_dirty = True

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
                tm = (
                    int(meta.get("timer_seconds") or 900)
                    if isinstance(sec, list)
                    else int(sec.get("time_seconds") or meta.get("timer_seconds") or 900)
                )
                secs[sname] = {
                    "time_seconds": tm,
                    "questions": [[f"{sname}-{i+1}", q] for i, q in enumerate(qlist)],
                }
                total += len(qlist)
            if not ordered:
                raise ValueError("No matching questions")

            feed_rec = feed_map.get((it.id, it.section)) or {}
            eff_board = (it.board or str(feed_rec.get("board") or "ssc")).strip().lower()
            eff_exam = (it.exam or str(feed_rec.get("exam") or "")).strip().lower()
            if "/" in eff_exam:
                eff_exam = eff_exam.rsplit("/", 1)[-1]
            eff_src = (it.src_file or str(feed_rec.get("src_file") or "")).strip()
            eff_type = it.type.strip().lower()
            if eff_type not in ("free", "paid"):
                raw_meta_type = str(meta.get("type") or feed_rec.get("type") or "").strip().lower()
                eff_type = raw_meta_type if raw_meta_type in ("free", "paid") else ("paid" if it.kind != "full" else "free")
            pkg_key = "rrb" if eff_board == "railway" else (eff_board or "ssc")

            dur_sec = int(meta.get("timer_seconds") or sum(s.get("time_seconds", 0) for s in secs.values()) or 900)
            # 0 is a legitimate value (e.g. no negative marking); only default when missing.
            c_score = float(meta["correct_score"]) if meta.get("correct_score") is not None else 2.0
            n_score = float(meta["negative_score"]) if meta.get("negative_score") is not None else 0.5

            manifest = {
                "meta": {
                    "id": stored_id,
                    "title": str(meta.get("title") or feed_rec.get("title") or stored_id),
                    "attemptsKey": eff_exam or eff_board or "ssc-sub",
                    "type": eff_type,
                    "pkg": pkg_key,
                    "duration_seconds": dur_sec,
                    "total_questions": total,
                    "correct_score": c_score,
                    "negative_score": n_score,
                    "section_order": ordered,
                    "qualifying_sections": meta.get("qualifying_sections") or [],
                },
                "pack_keys": [pack_key],
                "sections": secs,
            }
            raw = json.dumps(manifest, ensure_ascii=False).encode("utf-8")
            test_key = f"tests/{stored_id}.json"
            await b2_storage.upload_bytes("private", test_key, raw, "application/json")
            b2_storage.purge_cache(test_key)
            existing_ids.add(stored_id.lower())

            attached = {}
            if eff_exam or eff_src:
                mins = max(1, round(dur_sec / 60))
                quiz_entry = {
                    "id": stored_id,
                    "title": manifest["meta"]["title"],
                    "type": eff_type,
                    "pkg": pkg_key,
                    "manualType": True,
                    "qs": total,
                    "time": f"{mins} Min",
                    "marks": round(total * c_score, 1),
                    "releaseDate": "New",
                }
                attached = await _attach_quiz_to_exam_hub(
                    quiz_entry,
                    eff_board or "ssc",
                    eff_exam,
                    eff_src,
                    it.list_key,
                    it.kind,
                )

            item = feed_map.get((it.id, it.section))
            if item is not None:
                item["status"] = "imported"
                item["imported_at"] = int(time.time())
                item["error"] = ""
            imported += 1
            results.append({
                "id": it.id,
                "section": it.section,
                "ok": True,
                "test_id": stored_id,
                "title": manifest["meta"]["title"],
                "type": eff_type,
                "questions": total,
                "attached": attached,
            })
            if user is not None:
                await _log_audit(user, "mmh.import", "mmh", stored_id, {"questions": total, "board": eff_board, "exam": eff_exam})
        except Exception as exc:  # one bad mock must not stop the rest
            failed += 1
            item = feed_map.get((it.id, it.section))
            if item is not None:
                item["status"] = "failed"
                item["error"] = str(exc)[:300]
            results.append({"id": it.id, "section": it.section, "ok": False, "error": str(exc)[:300]})

    if pack_dirty:
        await b2_storage.upload_bytes(
            "private",
            pack_key,
            json.dumps(pack, ensure_ascii=False).encode("utf-8"),
            "application/json",
        )
        b2_storage.purge_cache(pack_key)

    await save_feed(feed)
    return {
        "ok": True,
        "imported": imported,
        "skipped": skipped,
        "failed": failed,
        "results": results,
        "stopped_early": stopped_early,
    }


@mmh_import_router.post("/import")
async def mmh_import(body: ImportReq, user: AuthUser = Depends(require_admin)) -> dict:
    if not body.items:
        raise HTTPException(status_code=400, detail="No mocks selected")
    sess = await mmh_session.ensure_valid_session()
    if not sess:
        raise HTTPException(status_code=401, detail="MMH_SESSION_EXPIRED")
    return await import_mmh_items(
        body.items,
        token=str(sess["access_token"]),
        username=str(sess.get("username") or ""),
        user=user,
    )
