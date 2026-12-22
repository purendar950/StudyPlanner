"""Migrate a user's historical attempts and saved questions from MockMatrixHub.

Fetches attempted quizzes across all MMH D1 attempt worker groups and
saved question bookmarks from MMH's saved worker, enriches them with
StudyPlanner manifest metadata (attempts_key, total_marks) when present,
and inserts missing records idempotently into Supabase.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import re
from typing import Any

import httpx
from fastapi import HTTPException

from app.core.b2 import b2_storage
from app.core.config import get_settings
from app.core.logging_utils import get_logger
from app.core.supabase_db import db
from app.services import mmh_session
from app.services.attempt_scoring import resolve_scored_sections, safe_display_name

logger = get_logger("mmh.migrate")

MMH_AT_BASE = "https://api.mockmatrixhub.in/at"
MMH_SAVED_TREE_URL = "https://mockmatrixhub.in/api/saved/tree"
MMH_HEADERS = {
    "User-Agent": "Mozilla/5.0",
    "Referer": "https://mockmatrixhub.in/",
    "Origin": "https://mockmatrixhub.in",
}

DEFAULT_WORKER_GROUPS: dict[str, str] = {
    "live-test": "g1",
    "cgl": "g2",
    "chsl": "g3",
    "mts": "g4",
    "gd": "g5",
    "ssc-sub": "g6",
    "ntpc": "g7",
}

_FALLBACK_EPOCH = datetime(2026, 1, 1, 0, 0, 0, tzinfo=timezone.utc)


def infer_attempts_key(quiz_id: str, worker_key: str) -> str:
    """Infer StudyPlanner's granular attempts_key from quiz_id or MMH worker key."""
    u = str(quiz_id or "").upper()
    if u.startswith("NTPCG-"):
        return "ntpcg"
    if u.startswith("NTPC-UG") or u.startswith("NTPCUG-"):
        return "ntpc-ug"
    if u.startswith("GROUP-D-") or u.startswith("GROUPD-"):
        return "group-d"
    if u.startswith("ALP-"):
        return "alp"
    if u.startswith("RRB-"):
        if "JE" in u:
            return "rrb-je"
        if "TECH" in u:
            return "rrb-tech"
        return "rrb-sub"
    if u.startswith("CGL-"):
        return "cgl"
    if u.startswith("CHSL-"):
        return "chsl"
    if u.startswith("MTS-"):
        return "mts"
    if u.startswith("CPO-"):
        return "cpo"
    if u.startswith("STENO-"):
        return "steno"
    if u.startswith("GD-"):
        return "gd"
    if u.startswith("SSC-SUB-"):
        return "ssc-sub"
    if u.startswith("IMPS-") or worker_key == "live-test":
        return "live-test"
    return str(worker_key or "default").lower()


def parse_mmh_timestamp(raw: Any, fallback_offset_index: int = 0, at_no: int = 1) -> str:
    """Parse MMH `YYYY-MM-DD HH:MM` or ISO strings into an ISO-8601 UTC timestamp."""
    s = str(raw or "").strip()
    if s:
        norm = s.replace(" ", "T")
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}", norm):
            norm += ":00"
        if norm.endswith("Z"):
            norm = norm[:-1] + "+00:00"
        try:
            dt = datetime.fromisoformat(norm)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt.astimezone(timezone.utc).isoformat()
        except ValueError:
            pass
    # Deterministic pre-launch fallback preserves relative order for undated historical rows
    dt = _FALLBACK_EPOCH + timedelta(minutes=max(0, fallback_offset_index), seconds=max(0, at_no))
    return dt.isoformat()


def _clean_quiz_id(quiz_id: str) -> str:
    return "".join(c for c in str(quiz_id or "") if c.isalnum() or c in ("-", "_"))


def _compute_manifest_total_marks(
    man: dict[str, Any],
    sec_filter: str | None,
    client_sections: dict[str, Any] | None,
) -> float:
    meta = man.get("meta") or {}
    raw_sections = man.get("sections") or {}
    default_cor = float(meta.get("correct_score") or 2)
    try:
        ordered = resolve_scored_sections(man, sec_filter, client_sections)
    except HTTPException:
        ordered = list(raw_sections.keys())

    is_standalone = bool(sec_filter) or len(ordered) <= 1
    qual_set = set() if is_standalone else {str(s).lower() for s in (meta.get("qualifying_sections") or [])}

    total = 0.0
    for s_name in ordered:
        if str(s_name).lower() in qual_set:
            continue
        sec_val = raw_sections.get(s_name)
        if isinstance(sec_val, dict):
            if isinstance(sec_val.get("total_marks"), (int, float)):
                total += float(sec_val["total_marks"])
                continue
            qs = sec_val.get("questions") or []
            s_cor = float(sec_val.get("correct_score") or default_cor)
            total += len(qs) * s_cor
        elif isinstance(sec_val, list):
            total += len(sec_val) * default_cor
    return round(total, 2)


async def _resolve_manifests_meta(quiz_ids: list[str]) -> dict[str, tuple[dict[str, Any], str | None]]:
    """Load StudyPlanner manifests from B2 once per base test ID (concurrently)."""
    cleaned = {_clean_quiz_id(qid): qid for qid in quiz_ids if _clean_quiz_id(qid)}
    cand_bases: set[str] = set()
    for cid in cleaned:
        cand_bases.add(cid)
        m_part = re.match(r"^(.*)-part-(\d+)$", cid, re.I)
        if m_part:
            cand_bases.add(m_part.group(1))
        elif "-" in cid:
            cand_bases.add(cid.rsplit("-", 1)[0])

    sem = asyncio.Semaphore(12)
    fetched: dict[str, dict[str, Any]] = {}

    async def _get_one(base_id: str) -> None:
        async with sem:
            try:
                man = await b2_storage.get_json("private", f"tests/{base_id}.json", ttl=21600)
                if isinstance(man, dict):
                    fetched[base_id] = man
            except Exception:
                pass

    await asyncio.gather(*[_get_one(bid) for bid in sorted(cand_bases)])

    resolved: dict[str, tuple[dict[str, Any], str | None]] = {}
    for cid, orig_qid in cleaned.items():
        if cid in fetched:
            resolved[orig_qid] = (fetched[cid], None)
            continue
        m_part = re.match(r"^(.*)-part-(\d+)$", cid, re.I)
        if m_part and m_part.group(1) in fetched:
            resolved[orig_qid] = (fetched[m_part.group(1)], f"PART-{m_part.group(2)}")
            continue
        if "-" in cid:
            cand_base, sec_slug = cid.rsplit("-", 1)
            man = fetched.get(cand_base)
            if man:
                sec_norm = sec_slug.replace(" ", "").lower()
                matched_sec = next(
                    (str(sn) for sn in (man.get("sections") or {}) if str(sn).replace(" ", "").lower() == sec_norm),
                    None,
                )
                if matched_sec:
                    resolved[orig_qid] = (man, matched_sec)
    return resolved


async def resolve_target_user(identifier: str) -> dict[str, Any]:
    """Find StudyPlanner profile by email or username (with Auth Admin email fallback)."""
    ident = str(identifier or "").strip()
    if not ident:
        raise HTTPException(status_code=400, detail="Target user email or username is required")

    rows, _ = await db.select(
        "profiles",
        select="id,email,username,full_name",
        filters={"or": f"(email.{db.ilike_exact(ident)},username.{db.ilike_exact(ident)})"},
        limit=1,
    )
    if rows:
        return rows[0]

    # Fallback: Auth Admin user lookup in case profiles.email was unset on OAuth signup
    settings = get_settings()
    if "@" in ident and settings.supabase_url and settings.supabase_service_role_key:
        client = await db.get_client()
        for page in range(1, 11):
            res = await client.get(
                f"{settings.supabase_url.rstrip('/')}/auth/v1/admin/users",
                headers={
                    "apikey": settings.supabase_service_role_key,
                    "Authorization": f"Bearer {settings.supabase_service_role_key}",
                },
                params={"page": str(page), "per_page": "200"},
                timeout=15.0,
            )
            if res.status_code != 200:
                break
            users = (res.json() or {}).get("users") or []
            hit = next((u for u in users if str(u.get("email") or "").lower() == ident.lower()), None)
            if hit:
                prof_rows, _ = await db.select(
                    "profiles",
                    select="id,email,username,full_name",
                    filters={"id": db.eq_(hit["id"])},
                    limit=1,
                )
                if prof_rows:
                    return prof_rows[0]
                return {
                    "id": hit["id"],
                    "email": hit.get("email") or ident,
                    "username": (hit.get("user_metadata") or {}).get("username") or ident.split("@")[0],
                    "full_name": (hit.get("user_metadata") or {}).get("full_name") or "",
                }
            if len(users) < 200:
                break

    raise HTTPException(status_code=404, detail=f"StudyPlanner user '{ident}' not found")


async def _resolve_mmh_auth(mmh_email: str, mmh_password: str) -> dict[str, str]:
    """Authenticate to MMH via supplied credentials or active Admin MMH session."""
    email_clean = str(mmh_email or "").strip()
    if email_clean and mmh_password:
        try:
            sess = await mmh_session.mmh_password_login(email_clean, mmh_password)
        except ValueError as exc:
            raise HTTPException(status_code=401, detail=str(exc)) from exc
    elif email_clean or mmh_password:
        raise HTTPException(status_code=400, detail="Provide both MMH email and password, or leave both blank to use the connected MMH session")
    else:
        sess = await mmh_session.ensure_valid_session()
        if not sess:
            raise HTTPException(
                status_code=400,
                detail="Not connected to MMH. Enter MMH email & password or sign in above first.",
            )

    token = str(sess["access_token"])
    mmh_username = str(sess.get("username") or "")

    # Fetch canonical profiles.username on MMH because /at/* uses exact-case profile username as emailKey
    settings = get_settings()
    if settings.mmh_anon_key:
        try:
            client = await db.get_client()
            prof_res = await client.get(
                f"{settings.mmh_auth_url.rstrip('/')}/rest/v1/profiles",
                headers={
                    "apikey": settings.mmh_anon_key,
                    "Authorization": f"Bearer {token}",
                },
                params={"select": "username,full_name", "limit": "1"},
                timeout=10.0,
            )
            if prof_res.status_code == 200:
                pdata = prof_res.json()
                if isinstance(pdata, list) and pdata and pdata[0].get("username"):
                    mmh_username = str(pdata[0]["username"])
        except Exception as exc:
            logger.warning("Could not query MMH profiles.username, falling back to token metadata: %s", exc)

    if not mmh_username:
        raise HTTPException(status_code=400, detail="Could not determine MMH username")
    return {"access_token": token, "mmh_username": mmh_username}


async def _fetch_mmh_worker_keys(client: httpx.AsyncClient) -> list[str]:
    """Return one representative attempts key per unique MMH worker group."""
    groups = dict(DEFAULT_WORKER_GROUPS)
    try:
        r = await client.get(f"{MMH_AT_BASE}/all/groups", headers=MMH_HEADERS, timeout=12.0)
        if r.status_code == 200 and isinstance(r.json(), dict):
            groups = {str(k).lower(): str(v) for k, v in r.json().items()}
    except Exception as exc:
        logger.warning("MMH /at/all/groups fetch failed, using defaults: %s", exc)

    preferred = ("live-test", "cgl", "chsl", "mts", "gd", "ssc-sub", "ntpc", "ntpcg")
    seen_groups: dict[str, str] = {}
    for pk in preferred:
        if pk in groups and groups[pk] not in seen_groups:
            seen_groups[groups[pk]] = pk
    for k, g in groups.items():
        if g not in seen_groups:
            seen_groups[g] = k
    return list(seen_groups.values())


async def migrate_mmh_user_data(
    *,
    target_email: str,
    mmh_email: str = "",
    mmh_password: str = "",
    migrate_attempts: bool = True,
    migrate_saved: bool = True,
) -> dict[str, Any]:
    """Import a user's MMH attempts and saved questions into StudyPlanner idempotently."""
    target_prof = await resolve_target_user(target_email)
    target_uid = str(target_prof["id"])
    mmh_auth = await _resolve_mmh_auth(mmh_email, mmh_password)
    mmh_username = mmh_auth["mmh_username"]
    mmh_token = mmh_auth["access_token"]

    sp_username = safe_display_name(
        target_prof.get("username") or target_prof.get("full_name") or mmh_username
    )
    if target_prof.get("username"):
        sp_username = str(target_prof["username"])

    summary: dict[str, Any] = {
        "ok": True,
        "targetUserId": target_uid,
        "targetEmail": str(target_prof.get("email") or target_email),
        "targetUsername": sp_username,
        "mmhUsername": mmh_username,
        "attempts": {
            "quizzesFound": 0,
            "rowsFound": 0,
            "inserted": 0,
            "skipped": 0,
            "failed": 0,
            "errors": [],
        },
        "saved": {
            "total": 0,
            "foldersCreated": 0,
            "inserted": 0,
            "skipped": 0,
            "failed": 0,
        },
    }

    async with httpx.AsyncClient(follow_redirects=True, timeout=20.0) as client:
        if migrate_attempts:
            att_res = await _migrate_user_attempts(
                client=client,
                target_uid=target_uid,
                sp_username=sp_username,
                mmh_username=mmh_username,
            )
            summary["attempts"] = att_res

        if migrate_saved:
            sav_res = await _migrate_user_saved(
                client=client,
                target_uid=target_uid,
                mmh_token=mmh_token,
            )
            summary["saved"] = sav_res

    return summary


async def _migrate_user_attempts(
    *,
    client: httpx.AsyncClient,
    target_uid: str,
    sp_username: str,
    mmh_username: str,
) -> dict[str, Any]:
    worker_keys = await _fetch_mmh_worker_keys(client)

    async def _get_status(wk: str) -> tuple[str, list[str]]:
        try:
            r = await client.post(
                f"{MMH_AT_BASE}/{wk}/attempted-status",
                headers=MMH_HEADERS,
                json={"emailKey": mmh_username},
                timeout=15.0,
            )
            if r.status_code != 200:
                return wk, []
            results = (r.json() or {}).get("results") or {}
            return wk, list(results.keys())
        except Exception:
            return wk, []

    status_batches = await asyncio.gather(*[_get_status(wk) for wk in worker_keys])
    quiz_worker_pairs: list[tuple[str, str]] = []
    seen_qids: set[str] = set()
    for wk, qids in status_batches:
        for qid in qids:
            if qid not in seen_qids:
                seen_qids.add(qid)
                quiz_worker_pairs.append((wk, qid))

    if not quiz_worker_pairs:
        return {"quizzesFound": 0, "rowsFound": 0, "inserted": 0, "skipped": 0, "failed": 0, "errors": []}

    sem = asyncio.Semaphore(14)

    async def _get_quiz_attempts(wk: str, qid: str) -> list[tuple[str, str, int, dict[str, Any]]]:
        async with sem:
            try:
                r = await client.get(
                    f"{MMH_AT_BASE}/{wk}/attempts",
                    headers=MMH_HEADERS,
                    params={"quizId": qid, "emailKey": mmh_username},
                    timeout=15.0,
                )
                if r.status_code != 200:
                    return []
                rows = (r.json() or {}).get("attempts") or []
                out: list[tuple[str, str, int, dict[str, Any]]] = []
                for row in rows:
                    at_no = max(1, int(row.get("atNo") or row.get("At_no") or 1))
                    out.append((wk, qid, at_no, row))
                return out
            except Exception:
                return []

    att_lists = await asyncio.gather(*[_get_quiz_attempts(wk, qid) for wk, qid in quiz_worker_pairs])
    all_entries: list[tuple[str, str, int, dict[str, Any]]] = [e for sub in att_lists for e in sub]

    existing_rows, _ = await db.select(
        "attempts",
        select="quiz_id,at_no",
        filters={"user_id": db.eq_(target_uid)},
        limit=5000,
    )
    existing_keys = {(str(r["quiz_id"]), int(r["at_no"])) for r in existing_rows}

    to_fetch: list[tuple[str, str, int, dict[str, Any]]] = []
    skipped = 0
    for wk, qid, at_no, meta_row in all_entries:
        if (qid, at_no) in existing_keys:
            skipped += 1
        else:
            to_fetch.append((wk, qid, at_no, meta_row))

    if not to_fetch:
        return {
            "quizzesFound": len(quiz_worker_pairs),
            "rowsFound": len(all_entries),
            "inserted": 0,
            "skipped": skipped,
            "failed": 0,
            "errors": [],
        }

    missing_qids = sorted({qid for _, qid, _, _ in to_fetch})
    manifests = await _resolve_manifests_meta(missing_qids)

    errors: list[str] = []

    async def _fetch_detail(idx: int, wk: str, qid: str, at_no: int, sum_row: dict[str, Any]) -> dict[str, Any] | None:
        async with sem:
            try:
                r = await client.get(
                    f"{MMH_AT_BASE}/{wk}/attempt-by-no",
                    headers=MMH_HEADERS,
                    params={"quizId": qid, "emailKey": mmh_username, "atNo": str(at_no)},
                    timeout=15.0,
                )
                if r.status_code != 200:
                    errors.append(f"{qid} #{at_no}: HTTP {r.status_code}")
                    return None
                det = r.json() or {}
                if not det.get("found"):
                    errors.append(f"{qid} #{at_no}: not found")
                    return None
            except Exception as exc:
                errors.append(f"{qid} #{at_no}: {exc}")
                return None

        sections = det.get("sections") or sum_row.get("sections") or {}
        if not isinstance(sections, dict):
            sections = {}
        man_entry = manifests.get(qid)
        if man_entry:
            man, sec_flt = man_entry
            ak = str((man.get("meta") or {}).get("attemptsKey") or "").lower() or infer_attempts_key(qid, wk)
            total_marks = _compute_manifest_total_marks(man, sec_flt, sections)
        else:
            ak = infer_attempts_key(qid, wk)
            total_marks = float(det.get("totalMarks") or sum_row.get("totalMarks") or 0)

        created_at = parse_mmh_timestamp(
            det.get("createdAt") or sum_row.get("createdAt"),
            fallback_offset_index=idx,
            at_no=at_no,
        )
        return {
            "user_id": target_uid,
            "username": sp_username,
            "quiz_id": qid,
            "attempts_key": ak,
            "at_no": at_no,
            "status": "completed",
            "score": round(float(det.get("score") if det.get("score") is not None else (sum_row.get("score") or 0)), 2),
            "total_marks": round(total_marks, 2),
            "correct": int(det.get("correct") if det.get("correct") is not None else (sum_row.get("correct") or 0)),
            "wrong": int(det.get("wrong") if det.get("wrong") is not None else (sum_row.get("wrong") or 0)),
            "time_taken": max(0, int(det.get("timeTaken") if det.get("timeTaken") is not None else (sum_row.get("timeTaken") or 0))),
            "response_stream": str(det.get("responseStream") or ""),
            "sections": sections,
            "resume_state": {},
            "created_at": created_at,
        }

    detail_rows = await asyncio.gather(
        *[_fetch_detail(i, wk, qid, at_no, row) for i, (wk, qid, at_no, row) in enumerate(to_fetch)]
    )
    payloads = [row for row in detail_rows if row is not None]

    inserted = 0
    for start in range(0, len(payloads), 50):
        chunk = payloads[start:start + 50]
        try:
            res_rows = await db.insert("attempts", chunk, ignore_duplicates=True)
            inserted += len(res_rows) if isinstance(res_rows, list) else len(chunk)
        except Exception as exc:
            errors.append(f"DB batch {start}: {exc}")

    return {
        "quizzesFound": len(quiz_worker_pairs),
        "rowsFound": len(all_entries),
        "inserted": inserted,
        "skipped": skipped,
        "failed": len(errors),
        "errors": errors[:15],
    }


async def _migrate_user_saved(
    *,
    client: httpx.AsyncClient,
    target_uid: str,
    mmh_token: str,
) -> dict[str, Any]:
    r = await client.get(
        MMH_SAVED_TREE_URL,
        headers={**MMH_HEADERS, "Authorization": f"Bearer {mmh_token}"},
        timeout=15.0,
    )
    if r.status_code != 200:
        raise HTTPException(status_code=502, detail=f"MMH saved tree returned HTTP {r.status_code}")

    tree = r.json() or {}
    mmh_folders = tree.get("folders") or []
    mmh_items = tree.get("items") or []

    folder_meta_by_id: dict[int, tuple[str, str]] = {}
    for f in mmh_folders:
        if isinstance(f, (list, tuple)) and len(f) >= 3:
            fid = int(f[0])
            sub = str(f[1] or "General").strip() or "General"
            top = str(f[2] or "Misc").strip() or "Misc"
            folder_meta_by_id[fid] = (sub, top)

    ex_folders, _ = await db.select(
        "saved_folders",
        select="id,subject,topic",
        filters={"user_id": db.eq_(target_uid)},
        limit=1000,
    )
    sp_folder_map: dict[tuple[str, str], int] = {
        (str(ef["subject"]).strip(), str(ef["topic"]).strip()): int(ef["id"])
        for ef in ex_folders
    }

    folders_created = 0
    mmh_fid_to_sp_fid: dict[int, int] = {}
    for mmh_fid, (sub, top) in folder_meta_by_id.items():
        if (sub, top) not in sp_folder_map:
            created = await db.insert(
                "saved_folders",
                {"user_id": target_uid, "subject": sub, "topic": top},
                ignore_duplicates=True,
            )
            if created:
                sp_folder_map[(sub, top)] = int(created[0]["id"])
                folders_created += 1
            else:
                refetch, _ = await db.select(
                    "saved_folders",
                    select="id",
                    filters={"user_id": db.eq_(target_uid), "subject": db.eq_(sub), "topic": db.eq_(top)},
                    limit=1,
                )
                if refetch:
                    sp_folder_map[(sub, top)] = int(refetch[0]["id"])
        if (sub, top) in sp_folder_map:
            mmh_fid_to_sp_fid[mmh_fid] = sp_folder_map[(sub, top)]

    ex_saved, _ = await db.select(
        "saved_questions",
        select="quid",
        filters={"user_id": db.eq_(target_uid)},
        limit=5000,
    )
    ex_quids = {str(it["quid"]) for it in ex_saved}

    default_fid: int | None = next(iter(sp_folder_map.values()), None)
    to_insert: list[dict[str, Any]] = []
    skipped = 0
    seen_quids = set(ex_quids)

    for it in mmh_items:
        if not isinstance(it, (list, tuple)) or len(it) < 2:
            continue
        quid = str(it[0] or "").strip()
        mmh_fid = int(it[1]) if it[1] is not None else -1
        ts_raw = it[2] if len(it) > 2 else None
        if not quid:
            continue
        if quid in seen_quids:
            skipped += 1
            continue
        sp_fid = mmh_fid_to_sp_fid.get(mmh_fid) or default_fid
        if sp_fid is None:
            created = await db.insert(
                "saved_folders",
                {"user_id": target_uid, "subject": "Miscellaneous", "topic": "All Topic"},
                ignore_duplicates=True,
            )
            if created:
                sp_fid = int(created[0]["id"])
                default_fid = sp_fid
                folders_created += 1
        if sp_fid is None:
            continue

        seen_quids.add(quid)
        if isinstance(ts_raw, (int, float)) and ts_raw > 0:
            saved_at = datetime.fromtimestamp(float(ts_raw), tz=timezone.utc).isoformat()
        else:
            saved_at = datetime.now(timezone.utc).isoformat()
        to_insert.append({
            "user_id": target_uid,
            "folder_id": sp_fid,
            "quid": quid,
            "saved_at": saved_at,
        })

    inserted = 0
    failed = 0
    for start in range(0, len(to_insert), 100):
        chunk = to_insert[start:start + 100]
        try:
            res_rows = await db.insert("saved_questions", chunk, ignore_duplicates=True)
            inserted += len(res_rows) if isinstance(res_rows, list) else len(chunk)
        except Exception as exc:
            logger.warning("Saved batch %s failed: %s", start, exc)
            failed += len(chunk)

    return {
        "total": len(mmh_items),
        "foldersCreated": folders_created,
        "inserted": inserted,
        "skipped": skipped,
        "failed": failed,
    }
