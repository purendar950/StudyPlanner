"""Import selected MMH mocks into StudyPlanner."""
from __future__ import annotations

import hashlib
import json
import re
import time

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.core.b2 import b2_storage
from app.core.security import AuthUser, require_admin
from app.routers.admin import _attach_quiz_to_exam_hub, _log_audit
from app.routers.mmh_sync import load_feed, save_feed, sync_guard
from app.services import mmh_catalog, mmh_session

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
    review: str = ""  # Only sent by an admin confirming a specific pending revision.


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


def _encode(data: dict) -> bytes:
    return json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()


def _fingerprint(q: dict) -> bytes:
    # Ignore categorisation, never fold case, signs, option order, figures or different answers.
    fields = {k: v for k, v in q.items() if k not in ("subject", "topic")}
    return hashlib.sha256(_encode(fields)).digest()


async def _attach(manifest: dict, location: dict) -> dict:
    meta = manifest["meta"]
    if not (location.get("exam_id") or location.get("src_file")):
        return {}
    return await _attach_quiz_to_exam_hub({
        "id": meta["id"], "title": meta["title"], "type": meta["type"], "pkg": meta["pkg"],
        "manualType": True, "qs": meta["total_questions"],
        "time": f"{max(1, round(meta['duration_seconds'] / 60))} Min",
        "marks": round(meta["total_questions"] * meta["correct_score"], 1), "releaseDate": "New",
    }, **location)


async def import_mmh_items(
    items: list[ImportItem],
    *,
    token: str,
    username: str,
    user: AuthUser | None = None,
    max_seconds: float = 0.0,
) -> dict:
    """Fetch, convert, upload to private storage, attach to catalog, and update MMH feed."""
    if not items:
        return {"ok": True, "imported": 0, "failed": 0, "results": [], "stopped_early": False}
    started = time.monotonic()
    feed = await load_feed()
    feed_map = {mmh_catalog.identity(i): i for i in feed.get("items") or []}
    results = []
    imported = failed = skipped = 0
    stopped_early = False

    try:
        existing_keys = await b2_storage.list_keys("private", "tests/", ttl=0)
    except Exception as exc:
        raise HTTPException(503, "Cannot verify existing tests. No imports started.") from exc
    existing = {k[6:-5].casefold(): k[6:-5] for k in existing_keys if k.startswith("tests/") and k.endswith(".json")}

    if not existing and any(r.get("status") == "imported" for r in feed_map.values()):
        raise HTTPException(503, "Test inventory is unexpectedly empty. Import paused.")

    for idx, it in enumerate(items):
        if max_seconds > 0 and idx > 0 and (time.monotonic() - started) >= max_seconds:
            stopped_early = True
            break
        source = {"id": it.id, "section": it.section}
        item = feed_map.get(mmh_catalog.identity(source))
        old = None
        try:
            if not it.id.strip() or any(c in it.id + it.section for c in ("/", "\\")):
                raise ValueError("Invalid MMH ID")
            # MMH sometimes returns a canonical ID different from the feed ID.
            repair = item.get("repair") if item else None
            found = existing.get(repair.casefold()) if repair else mmh_catalog.manifest_id(source, existing)
            if it.review:
                exact = mmh_catalog.manifest_id(source, existing, exact_section=True)
                if (not user or not item or not item.get("changes") or it.review != item.get("review")
                        or not exact or item.get("status") != "imported"):
                    raise ValueError("Update no longer available. Refresh the catalogue.")
                old = await b2_storage.get_json("private", f"tests/{exact}.json", ttl=0)
                if old["meta"]["id"] != exact:
                    raise ValueError("Stored ID mismatch")
            elif found or (item and item.get("status") == "imported"):
                if repair:
                    if found != repair:
                        raise ValueError("Cannot verify test for catalogue repair.")
                    saved = await b2_storage.get_json("private", f"tests/{found}.json", ttl=0)
                    if saved["meta"]["id"] != found:
                        raise ValueError("Stored ID mismatch")
                    await _attach(saved, item["location"])
                    item.pop("repair")
                    item.pop("repair_type", None)
                    item.update(stored_id=found, imported_at=int(time.time()))
                if item is not None and item.get("status") != "imported":
                    item.update(status="imported", error="")
                skipped += 1
                results.append({**source, "ok": True, "skipped": True, "test_id": found or it.id})
                continue

            if repair:
                # The checkpoint survived but the manifest write did not. Preserve
                # the admin's placement and access choice on an automatic retry.
                loc = item["location"]
                it = ImportItem(**source, board=loc["board_id"], exam=loc["exam_id"],
                                src_file=loc["src_file"], list_key=loc["list_key"],
                                kind=loc["kind"], type=item.get("repair_type", ""))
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
            if repair and stored_id != repair:
                raise ValueError("MMH returned a different test during recovery.")
            if "/" in stored_id or "\\" in stored_id:
                raise ValueError("Invalid MMH response ID")
            resolved = mmh_catalog.manifest_id({**source, "id": tid}, existing)
            if old:
                if tid.casefold() != it.id.casefold():
                    raise ValueError("MMH returned a different test. Review again.")
                stored_id = old["meta"]["id"]
            elif resolved:
                if item is not None:
                    item.update(status="imported", error="", stored_id=resolved)
                    item.pop("repair", None)
                    item.pop("repair_type", None)
                skipped += 1
                results.append({**source, "ok": True, "skipped": True, "test_id": resolved})
                continue
            sections = payload.get("sections") or {}
            questions = payload.get("questions") or {}
            if not sections or not questions:
                raise ValueError("MMH returned no questions")

            # A new immutable pack prevents a new test or approved revision from
            # changing an older paper which happens to use the same question ID.
            pack = {}
            fingerprints = set()
            duplicates = 0
            secs = {}
            ordered = []
            total = 0
            for sname, sec in sections.items():
                pairs = sec if isinstance(sec, list) else (sec.get("questions") or [])
                qlist = []
                for x in pairs:
                    qid = x[1] if isinstance(x, (list, tuple)) and len(x) > 1 else x
                    uid = str(qid)
                    if uid not in questions:
                        raise ValueError("Incomplete question data. Import paused.")
                    if uid in pack:
                        duplicates += 1
                        continue
                    converted = convert_question(questions[uid])
                    fp = _fingerprint(converted)
                    if fp in fingerprints:
                        duplicates += 1
                        continue
                    fingerprints.add(fp)
                    pack[uid] = converted
                    qlist.append(uid)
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

            feed_rec = item or {}
            if old:
                expected = item["changes"].get("qs", item.get("qs"))
                if expected and total + duplicates != int(expected):
                    raise ValueError("MMH question count changed. Check the catalogue again.")
            pack_data = _encode(pack)
            pack_key = f"{PACK_PREFIX}{hashlib.sha256(pack_data).hexdigest()}.json"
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
            location = dict(board_id=eff_board, exam_id=eff_exam, src_file=eff_src,
                            list_key=it.list_key, kind=it.kind)
            if old:
                # Preserve access, placement and any local settings on approved changes.
                previous = old["meta"]
                manifest["meta"] = {**previous, **{k: manifest["meta"][k] for k in
                                    ("duration_seconds", "total_questions", "section_order", "qualifying_sections")}}
                manifest["meta"]["title"] = item["changes"].get("title") or previous["title"]
                location = item.get("location") or dict(board_id=item.get("board") or "ssc",
                    exam_id=item.get("exam") or "", src_file=item.get("src_file") or "",
                    list_key=item.get("list_key") or "full_mocks", kind=item.get("kind") or "full")
            test_key = f"tests/{stored_id}.json"
            await b2_storage.upload_bytes("private", pack_key, pack_data, "application/json")
            if not old and (eff_exam or eff_src):
                # Persist intent before the manifest becomes visible to inventory.
                # Exam attachment upserts by ID, so replay is safe after a hard stop.
                if item is None:
                    item = {**source, "status": "new", "board": eff_board, "exam": eff_exam,
                            "src_file": eff_src, "kind": it.kind, "list_key": it.list_key}
                    feed["items"].append(item)
                    feed_map[mmh_catalog.identity(source)] = item
                item.update(location=location, repair=stored_id, repair_type=eff_type)
                await save_feed(feed)
            await b2_storage.upload_bytes("private", test_key, _encode(manifest), "application/json")
            existing[stored_id.casefold()] = stored_id
            if item is not None:
                item.update(location=location, stored_id=stored_id)
            attached = await _attach(manifest, location)
            if item is not None:
                if old:
                    item.update(item.pop("changes"))
                    item.pop("review", None)
                item.pop("repair", None)
                item.pop("repair_type", None)
                item.update(status="imported", imported_at=int(time.time()), error="", duplicates=duplicates)
            imported += 1
            results.append({
                "id": it.id,
                "section": it.section,
                "ok": True,
                "test_id": stored_id,
                "title": manifest["meta"]["title"],
                "type": manifest["meta"]["type"],
                "duplicates": duplicates,
                "questions": total,
                "attached": attached,
            })
            if user is not None:
                await _log_audit(user, "mmh.update" if old else "mmh.import", "mmh", stored_id, {"questions": total, "board": eff_board, "exam": eff_exam})
        except Exception as exc:  # one bad mock must not stop the rest
            failed += 1
            message = str(exc.detail if isinstance(exc, HTTPException) else exc)[:300]
            if item is not None:
                if not it.review:
                    item["status"] = "failed"
                item["error"] = message
            results.append({**source, "ok": False, "error": message})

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
    async with sync_guard():
        return await import_mmh_items(body.items, token=str(sess["access_token"]),
                                      username=str(sess.get("username") or ""), user=user, max_seconds=35)
