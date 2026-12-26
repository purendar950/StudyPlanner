import asyncio
from datetime import datetime, timedelta, timezone
import json
import re
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from app.core.config import get_settings
from app.core.static_catalog import read_flags
from app.core.b2 import b2_storage
from app.core.security import AuthUser, invalidate_user_cache, require_admin, require_owner
from app.core.supabase_db import db
from app.services.billing_store import load_orders_index
from app.services.catalog_policy import invalidate_catalog_access_cache
from app.services.overrides import delete_override, load_overrides, upsert_override

router = APIRouter(prefix="/api/admin", tags=["admin"])

FLAGS_KEY = "catalog/app-flags.json"
DEFAULT_FLAGS = {
    "maintenance": {"enabled": False, "message": "Scheduled maintenance in progress. Please check back shortly."},
    "ai": {"enabled": True, "daily_limit": 0},
    "announcement": {"enabled": False, "title": "", "body": "", "badge": "NEW", "link": ""},
}


async def _log_audit(actor: AuthUser, action: str, target_type: str = "", target_id: str = "", details: dict[str, Any] | None = None) -> None:
    try:
        await db.insert(
            "admin_audit_logs",
            {
                "actor_id": actor.id,
                "actor_username": actor.username or actor.email or actor.id,
                "action": action,
                "target_type": target_type,
                "target_id": target_id,
                "details": details or {},
            },
        )
    except Exception:
        pass


async def _load_overrides() -> dict[str, Any]:
    return await load_overrides(fresh=True)


async def _find_question_pack(quid: str) -> tuple[str | None, dict[str, Any] | None]:
    # Check small packs first (`custom`, `qb/packs`, `cop`, then `ssc`/`rrb` packs)
    candidates: list[str] = []
    for prefix in ("packs/custom-", "qb/packs/", "packs/cop-", "packs/ssc-", "packs/rrb-", "packs/"):
        try:
            keys = await b2_storage.list_keys("private", prefix)
            for k in keys:
                if k.endswith(".json") and k not in candidates:
                    candidates.append(k)
        except Exception:
            continue

    batch_size = 8
    for i in range(0, len(candidates), batch_size):
        batch = candidates[i : i + batch_size]
        results = await asyncio.gather(*[b2_storage.get_json("private", pk) for pk in batch], return_exceptions=True)
        for pk, pack in zip(batch, results):
            if isinstance(pack, dict) and quid in pack and isinstance(pack[quid], dict):
                return pk, pack
    return None, None


class ReportReplyReq(BaseModel):
    report_id: int
    text: str = ""
    status: str = "replied"  # review | replied | fixed


class SaveQuestionOverrideReq(BaseModel):
    quid: str
    pack_key: str = ""
    reason: str = ""
    subject: str = ""
    topic: str = ""
    question_en: str = ""
    question_hi: str = ""
    option_1_en: str = ""
    option_1_hi: str = ""
    option_2_en: str = ""
    option_2_hi: str = ""
    option_3_en: str = ""
    option_3_hi: str = ""
    option_4_en: str = ""
    option_4_hi: str = ""
    answer: str = "1"
    solution_en: str = ""
    solution_hi: str = ""
    question_image: str = ""
    solution_image: str = ""


class GrantPassReq(BaseModel):
    user_id: str
    package_id: str = "all-access"
    days: int = 30
    revoke: bool = False


class SetRoleReq(BaseModel):
    user_id: str
    role: str  # user | admin | owner


class AppFlagsReq(BaseModel):
    maintenance: dict[str, Any]
    ai: dict[str, Any]
    announcement: dict[str, Any]


class CatalogToggleReq(BaseModel):
    quiz_id: str
    make_type: str  # free | paid
    pkg: str = "ssc"
    src_file: str = ""


class SaveCardReq(BaseModel):
    level: str  # board | exam | featured
    board_id: str = ""
    id: str
    title: str
    subtitle: str = ""
    icon: str = "layers"
    logo: str = ""
    badge: str = ""
    comingSoon: bool = False
    hidden: bool = False
    href: str = ""
    tone: str = "violet"
    src: str = ""
    auto_init_hub: bool = True
    hub_unit: str = "sets"
    attempts_key: str = ""


class ReorderCardReq(BaseModel):
    level: str  # board | exam | featured
    board_id: str = ""
    id: str
    direction: str  # up | down


class DeleteCardReq(BaseModel):
    level: str  # board | exam | featured
    board_id: str = ""
    id: str


class AttachQuizToCardReq(BaseModel):
    quiz_id: str
    title: str = ""
    board_id: str
    exam_id: str
    src_file: str = ""
    list_key: str = "full_mocks"
    kind: str = "full"  # full | subject
    quiz_type: str = ""  # optional free | paid override


class ImportCustomQuizReq(BaseModel):
    id: str
    title: str
    attempts_key: str = "custom"
    quiz_type: str = "free"
    duration_minutes: int = 15
    correct_score: float = 2.0
    negative_score: float = 0.5
    section_name: str = "General"
    questions: list[dict[str, Any]]
    attach_board: str = ""
    attach_exam_id: str = ""
    attach_src: str = ""
    attach_list_key: str = "full_mocks"
    attach_kind: str = "full"


@router.get("/whoami")
async def admin_whoami(user: AuthUser = Depends(require_admin)):
    return {
        "ok": True,
        "user": {
            "id": user.id,
            "email": user.email,
            "username": user.username,
            "full_name": user.full_name,
            "role": user.role,
        },
    }


@router.get("/overview")
async def admin_overview(user: AuthUser = Depends(require_admin)):
    _, users_total = await db.select("profiles", select="id", limit=1, count_exact=True)
    _, paid_total = await db.select("profiles", select="id", filters={"is_paid": "eq.true"}, limit=1, count_exact=True)
    _, attempts_total = await db.select(
        "attempts",
        select="id",
        filters={"status": "eq.completed"},
        limit=1,
        count_exact=True,
    )

    since_24h = (datetime.now(timezone.utc) - timedelta(hours=24)).isoformat()
    _, attempts_24h = await db.select(
        "attempts",
        select="id",
        filters={"status": "eq.completed", "created_at": f"gte.{since_24h}"},
        limit=1,
        count_exact=True,
    )
    _, open_reports = await db.select(
        "question_reports",
        select="id",
        filters={"status": "eq.review"},
        limit=1,
        count_exact=True,
    )

    # Suspected wrong-key detector: questions with high wrong count relative to correct count
    stats_rows, _ = await db.select(
        "question_stats",
        select="quiz_id,local_id,correct_count,wrong_count,skip_count",
        order="wrong_count.desc",
        limit=40,
    )
    suspects = [
        r
        for r in stats_rows
        if int(r.get("wrong_count") or 0) >= 5
        and int(r.get("wrong_count") or 0) > int(r.get("correct_count") or 0) * 2
    ][:12]

    overrides = await _load_overrides()
    try:
        orders = await load_orders_index(fresh=False)
        pending_payments = sum(1 for o in orders.values() if o.get("status") == "pending_verification")
    except Exception:
        pending_payments = 0
    return {
        "ok": True,
        "kpis": {
            "total_users": users_total or 0,
            "paid_users": paid_total or 0,
            "total_attempts": attempts_total or 0,
            "attempts_24h": attempts_24h or 0,
            "open_reports": open_reports or 0,
            "pending_payments": pending_payments,
            "overrides_count": len(overrides),
        },
        "suspect_wrong_keys": suspects,
    }


@router.get("/reports")
async def admin_list_reports(
    status: str = Query("review"),
    q: str = Query(""),
    offset: int = Query(0, ge=0),
    user: AuthUser = Depends(require_admin),
):
    filters: dict[str, str] = {}
    if status in ("review", "replied", "fixed"):
        filters["status"] = f"eq.{status}"
    if q.strip():
        clean = q.strip().replace(",", " ")
        filters["or"] = f"(quid.ilike.*{clean}*,quiz_id.ilike.*{clean}*)"

    rows, total = await db.select(
        "question_reports",
        select="id,user_id,quid,quiz_id,section,local_id,status,seen_by_user,chat,created_at,updated_at",
        filters=filters or None,
        order="updated_at.desc",
        limit=30,
        offset=offset,
        count_exact=True,
    )

    user_ids = sorted({str(r["user_id"]) for r in rows if r.get("user_id")})
    prof_map: dict[str, dict[str, Any]] = {}
    if user_ids:
        profs, _ = await db.select(
            "profiles",
            select="id,email,username,full_name",
            filters={"id": db.in_(user_ids)},
        )
        prof_map = {str(p["id"]): p for p in profs}

    for r in rows:
        p = prof_map.get(str(r.get("user_id")), {})
        r["reporter"] = {
            "email": p.get("email") or "",
            "username": p.get("username") or p.get("full_name") or "Student",
        }

    return {"ok": True, "items": rows, "total": total or len(rows)}


@router.get("/reports/proof")
async def admin_report_proof_url(key: str = Query(...), user: AuthUser = Depends(require_admin)):
    if not key.startswith("report-proofs/"):
        raise HTTPException(status_code=400, detail="Invalid proof key")
    url = await b2_storage.presign_get("private", key, expires_in=300)
    if not url:
        raise HTTPException(status_code=404, detail="Proof image unavailable")
    return {"ok": True, "url": url}


@router.post("/reports/reply")
async def admin_reply_report(body: ReportReplyReq, user: AuthUser = Depends(require_admin)):
    if body.status not in ("review", "replied", "fixed"):
        raise HTTPException(status_code=400, detail="Invalid status")

    rows, _ = await db.select(
        "question_reports",
        select="id,quid,chat,status",
        filters={"id": f"eq.{body.report_id}"},
        limit=1,
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Report not found")

    chat = list(rows[0].get("chat") or [])
    if body.text.strip():
        chat.append(
            {
                "from": "admin",
                "by": user.username or user.email or "Admin",
                "text": body.text.strip(),
                "at": datetime.now(timezone.utc).isoformat(),
            }
        )

    now_iso = datetime.now(timezone.utc).isoformat()
    await db.update(
        "question_reports",
        filters={"id": f"eq.{body.report_id}"},
        payload={
            "chat": chat,
            "status": body.status,
            "seen_by_user": False,
            "updated_at": now_iso,
        },
    )
    await _log_audit(
        user,
        "report.reply",
        "question_report",
        str(body.report_id),
        {"quid": rows[0].get("quid"), "status": body.status},
    )
    return {"ok": True, "chat": chat, "status": body.status}


@router.get("/questions/lookup")
async def admin_lookup_question(
    quid: str = Query(""),
    quiz_id: str = Query(""),
    user: AuthUser = Depends(require_admin),
):
    overrides = await _load_overrides()

    if quiz_id.strip():
        clean_id = "".join(c for c in quiz_id.strip() if c.isalnum() or c in ("-", "_"))
        try:
            manifest = await b2_storage.get_json("private", f"tests/{clean_id}.json")
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=f"Test '{clean_id}' not found") from exc

        pack_keys = list(manifest.get("pack_keys") or [])
        bank: dict[str, Any] = {}
        if pack_keys:
            packs = await asyncio.gather(*[b2_storage.get_json("private", pk) for pk in pack_keys], return_exceptions=True)
            for pk, p in zip(pack_keys, packs):
                if isinstance(p, dict):
                    for qk, qv in p.items():
                        if isinstance(qv, dict):
                            bank[qk] = {**qv, "_pack_key": pk}

        items: list[dict[str, Any]] = []
        for sec_name, sec_val in (manifest.get("sections") or {}).items():
            pairs = sec_val.get("questions", []) if isinstance(sec_val, dict) else (sec_val or [])
            for pair in pairs:
                if isinstance(pair, (list, tuple)) and len(pair) >= 2:
                    lid, qk = str(pair[0]), str(pair[1])
                    raw = dict(bank.get(qk) or {})
                    ov = overrides.get(qk)
                    if ov and isinstance(ov.get("patch"), dict):
                        raw.update(ov["patch"])
                    items.append({
                        "local_id": lid,
                        "section": sec_name,
                        "quid": qk,
                        "has_override": qk in overrides,
                        "data": raw,
                    })
        return {"ok": True, "mode": "quiz", "quiz_id": clean_id, "meta": manifest.get("meta") or {}, "items": items}

    target_quid = quid.strip()
    if not target_quid:
        raise HTTPException(status_code=400, detail="Provide quid or quiz_id")

    pk, pack = await _find_question_pack(target_quid)
    if not pk or not pack:
        raise HTTPException(status_code=404, detail=f"Question '{target_quid}' not found in B2 packs")

    raw = dict(pack[target_quid])
    ov = overrides.get(target_quid)
    if ov and isinstance(ov.get("patch"), dict):
        raw.update(ov["patch"])

    return {
        "ok": True,
        "mode": "single",
        "quid": target_quid,
        "pack_key": pk,
        "has_override": target_quid in overrides,
        "override_meta": ov,
        "data": raw,
    }


@router.post("/questions/save")
async def admin_save_question(body: SaveQuestionOverrideReq, user: AuthUser = Depends(require_admin)):
    target_quid = body.quid.strip()
    if not target_quid:
        raise HTTPException(status_code=400, detail="quid is required")

    pack_key = body.pack_key.strip()
    pack_data: dict[str, Any] | None = None
    if pack_key:
        try:
            loaded = await b2_storage.get_json("private", pack_key)
            if isinstance(loaded, dict) and target_quid in loaded:
                pack_data = dict(loaded)
        except Exception:
            pack_data = None

    if pack_data is None:
        found_pk, found_pack = await _find_question_pack(target_quid)
        if not found_pk or not found_pack:
            raise HTTPException(status_code=404, detail=f"Question '{target_quid}' not found")
        pack_key = found_pk
        pack_data = dict(found_pack)

    existing_q = dict(pack_data.get(target_quid) or {})
    patch = {
        "subject": body.subject.strip() or existing_q.get("subject", ""),
        "topic": body.topic.strip() or existing_q.get("topic", ""),
        "question": {"en": body.question_en, "hi": body.question_hi},
        "option_1": {"en": body.option_1_en, "hi": body.option_1_hi},
        "option_2": {"en": body.option_2_en, "hi": body.option_2_hi},
        "option_3": {"en": body.option_3_en, "hi": body.option_3_hi},
        "option_4": {"en": body.option_4_en, "hi": body.option_4_hi},
        "answer": str(body.answer).strip() or "1",
        "solution_text": {"en": body.solution_en, "hi": body.solution_hi},
        "question_image": body.question_image.strip(),
        "solution_image": body.solution_image.strip(),
    }

    # 1. Update B2 pack immediately
    existing_q.update(patch)
    pack_data[target_quid] = existing_q
    raw_pack = json.dumps(pack_data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    await b2_storage.upload_bytes("private", pack_key, raw_pack, "application/json")
    b2_storage.purge_cache(pack_key)

    # 2. Save sync-safe persistent override (Postgres atomic row + strict B2 backup)
    record = {
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "updated_by": user.username or user.email,
        "reason": body.reason.strip() or "Admin edit",
        "pack_key": pack_key,
        "patch": patch,
    }
    await upsert_override(target_quid, record, actor_id=user.id)

    await _log_audit(
        user,
        "question.edit",
        "question",
        target_quid,
        {"pack_key": pack_key, "answer": patch["answer"], "reason": body.reason},
    )
    return {"ok": True, "quid": target_quid, "pack_key": pack_key}


@router.get("/overrides")
async def admin_list_overrides(user: AuthUser = Depends(require_admin)):
    doc = await _load_overrides()
    items = [{"quid": k, **v} for k, v in doc.items()]
    items.sort(key=lambda x: str(x.get("updated_at") or ""), reverse=True)
    return {"ok": True, "items": items}


@router.delete("/overrides/{quid}")
async def admin_delete_override(quid: str, user: AuthUser = Depends(require_admin)):
    await delete_override(quid)
    await _log_audit(user, "override.remove", "question", quid, {})
    return {"ok": True}


@router.get("/users")
async def admin_search_users(q: str = Query(""), limit: int = Query(30, ge=1, le=100), user: AuthUser = Depends(require_admin)):
    filters = None
    clean = q.strip().replace(",", " ")
    if clean:
        filters = {"or": f"(email.ilike.*{clean}*,username.ilike.*{clean}*,full_name.ilike.*{clean}*,mobile.ilike.*{clean}*)"}

    rows, total = await db.select(
        "profiles",
        select="id,email,username,full_name,mobile,role,is_paid,expires_at,created_at,user_passes(package_id,exp)",
        filters=filters,
        order="created_at.desc",
        limit=limit,
        count_exact=True,
    )
    return {"ok": True, "users": rows, "total": total or len(rows)}


_GRANTABLE_EXAMS = ("ssc", "railway", "rrb", "cop", "ib", "dsssb")
_ALL_ACCESS_PACKAGE_IDS = ("all", "all-access", "all-exams", "complete")


def _exams_for_package_id(package_id: str) -> list[str]:
    """Exams explicitly named in a package id, e.g. ``rrb-ntpc-monthly`` -> [railway, rrb]."""
    tokens = set(re.split(r"[^a-z0-9]+", package_id.strip().lower()))
    exams = [e for e in _GRANTABLE_EXAMS if e in tokens]
    if "rrb" in exams or "railway" in exams:
        exams = sorted(set(exams) | {"rrb", "railway"}, key=_GRANTABLE_EXAMS.index)
    return exams


@router.post("/users/grant-pass")
async def admin_grant_pass(body: GrantPassReq, user: AuthUser = Depends(require_admin)):
    if body.revoke:
        await db.delete("user_passes", {"user_id": f"eq.{body.user_id}"})
        await db.update("profiles", {"id": f"eq.{body.user_id}"}, {"is_paid": False, "expires_at": None})
        invalidate_user_cache(body.user_id)
        await _log_audit(user, "user.revoke_pass", "profile", body.user_id, {})
        return {"ok": True}

    exp_iso = (datetime.now(timezone.utc) + timedelta(days=max(1, body.days))).isoformat()
    # Ensure package exists (and keep all-access coverage rows complete)
    pkg_rows, _ = await db.select("packages", select="id", filters={"id": f"eq.{body.package_id}"}, limit=1)
    is_all_access = body.package_id.strip().lower() in _ALL_ACCESS_PACKAGE_IDS
    new_pkg_exams: list[str] = []
    if not pkg_rows and not is_all_access:
        # A brand-new package must only cover the exam(s) named in its id
        # (e.g. "ssc-monthly" -> ssc). Never default an unknown id to every exam:
        # the mapping would persist for everyone granted that package later.
        new_pkg_exams = _exams_for_package_id(body.package_id)
        if not new_pkg_exams:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Unknown package '{body.package_id}'. Create it first, or use an id that names "
                    f"the exam it covers ({', '.join(_GRANTABLE_EXAMS)})."
                ),
            )
    if not pkg_rows:
        await db.insert("packages", {"id": body.package_id, "name": body.package_id.replace("-", " ").title()})
    if is_all_access:
        for p in ("all", *_GRANTABLE_EXAMS):
            try:
                await db.insert("package_items", {"package_id": body.package_id, "pkg": p}, upsert=True)
            except Exception:
                pass
    elif not pkg_rows:
        for p in new_pkg_exams:
            try:
                await db.insert("package_items", {"package_id": body.package_id, "pkg": p}, upsert=True)
            except Exception:
                pass

    await db.insert(
        "user_passes",
        {"user_id": body.user_id, "package_id": body.package_id, "exp": exp_iso},
        upsert=True,
    )
    await db.update("profiles", {"id": f"eq.{body.user_id}"}, {"is_paid": True, "expires_at": exp_iso})
    invalidate_user_cache(body.user_id)
    await _log_audit(user, "user.grant_pass", "profile", body.user_id, {"package_id": body.package_id, "days": body.days})
    return {"ok": True, "exp": exp_iso}


@router.post("/users/role")
async def admin_set_role(body: SetRoleReq, user: AuthUser = Depends(require_owner)):
    if body.role not in ("user", "admin", "owner"):
        raise HTTPException(status_code=400, detail="Role must be user, admin, or owner")
    if body.user_id == user.id and body.role != "owner":
        raise HTTPException(status_code=400, detail="Cannot demote your own active owner account")

    rows = await db.update("profiles", {"id": f"eq.{body.user_id}"}, {"role": body.role})
    if not rows:
        raise HTTPException(status_code=404, detail="User not found")
    invalidate_user_cache(body.user_id)
    await _log_audit(user, "user.role_change", "profile", body.user_id, {"role": body.role})
    return {"ok": True, "role": body.role}


@router.get("/flags")
async def admin_get_flags(user: AuthUser = Depends(require_admin)):
    try:
        data = await read_flags()
        if isinstance(data, dict):
            return {"ok": True, "flags": {**DEFAULT_FLAGS, **data}}
    except Exception:
        pass
    return {"ok": True, "flags": DEFAULT_FLAGS}


@router.post("/flags")
async def admin_save_flags(body: AppFlagsReq, user: AuthUser = Depends(require_admin)):
    doc = {
        "maintenance": body.maintenance,
        "ai": body.ai,
        "announcement": body.announcement,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    raw = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    await b2_storage.upload_bytes("public", FLAGS_KEY, raw, "application/json")
    b2_storage.purge_cache(FLAGS_KEY)
    await _log_audit(user, "flags.update", "app_flags", FLAGS_KEY, doc)
    return {"ok": True, "flags": doc}


def _patch_catalog_node_type(node: Any, quiz_id: str, make_type: str, pkg: str) -> bool:
    changed = False
    if isinstance(node, list):
        for x in node:
            if _patch_catalog_node_type(x, quiz_id, make_type, pkg):
                changed = True
        return changed
    if not isinstance(node, dict):
        return False
    if str(node.get("id") or node.get("commonId") or node.get("baseId") or "") == quiz_id:
        node["type"] = make_type
        node["manualType"] = True
        if make_type == "paid" and pkg:
            node["pkg"] = pkg
        changed = True
    for v in node.values():
        if isinstance(v, (dict, list)) and _patch_catalog_node_type(v, quiz_id, make_type, pkg):
            changed = True
    return changed


@router.get("/quiz-stats")
async def admin_quiz_stats(user: AuthUser = Depends(require_admin)):
    att_rows, _ = await db.select("attempts", select="quiz_id", filters={"status": "eq.completed"}, limit=5000)
    rep_rows, _ = await db.select("question_reports", select="quiz_id,status", limit=2000)
    attempts_by_quiz: dict[str, int] = {}
    for r in att_rows:
        qid = str(r.get("quiz_id") or "")
        if not qid:
            continue
        attempts_by_quiz[qid] = attempts_by_quiz.get(qid, 0) + 1
        base = qid.split("-part-")[0] if "-part-" in qid else qid
        if base != qid:
            attempts_by_quiz[base] = attempts_by_quiz.get(base, 0) + 1

    reports_by_quiz: dict[str, int] = {}
    for r in rep_rows:
        qid = str(r.get("quiz_id") or "")
        if qid:
            reports_by_quiz[qid] = reports_by_quiz.get(qid, 0) + 1

    type_overrides: dict[str, str] = {}
    try:
        ov = await b2_storage.get_json("private", "overrides/catalog-type-overrides.json", ttl=30)
        if isinstance(ov, dict):
            type_overrides = {str(k): str(v) for k, v in ov.items()}
    except Exception:
        pass

    return {
        "ok": True,
        "attempts": attempts_by_quiz,
        "reports": reports_by_quiz,
        "type_overrides": type_overrides,
    }


@router.post("/catalog/toggle")
async def admin_toggle_quiz_paid(body: CatalogToggleReq, user: AuthUser = Depends(require_admin)):
    if body.make_type not in ("free", "paid"):
        raise HTTPException(status_code=400, detail="make_type must be free or paid")
    clean_id = "".join(c for c in body.quiz_id if c.isalnum() or c in ("-", "_"))
    key = f"tests/{clean_id}.json"
    try:
        manifest = await b2_storage.get_json("private", key)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=f"Test '{clean_id}' not found") from exc

    manifest = dict(manifest)
    meta = dict(manifest.get("meta") or {})
    meta["type"] = body.make_type
    if body.make_type == "paid":
        meta["pkg"] = body.pkg or meta.get("pkg") or "ssc"
    manifest["meta"] = meta
    raw = json.dumps(manifest, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    await b2_storage.upload_bytes("private", key, raw, "application/json")
    b2_storage.purge_cache(key)
    invalidate_catalog_access_cache()

    # Also update matching public v2 catalog JSON in B2 if src_file supplied
    if body.src_file.strip():
        clean_src = body.src_file.strip().replace("..", "").lstrip("/")
        pub_key = f"catalog/v2/{clean_src}"
        try:
            pub_doc = await b2_storage.get_json("public", pub_key)
            if _patch_catalog_node_type(pub_doc, clean_id, body.make_type, body.pkg):
                await b2_storage.upload_bytes(
                    "public",
                    pub_key,
                    json.dumps(pub_doc, ensure_ascii=False, separators=(",", ":")).encode("utf-8"),
                    "application/json",
                )
                b2_storage.purge_cache(pub_key)
        except Exception:
            pass

    if get_settings().catalog_overlay:
        await db.insert("sp_catalog_docs", {
            "id": "access/" + clean_id.lower(),
            "doc": {"type": body.make_type, "pkg": body.pkg or meta.get("pkg") or "ssc"},
        }, upsert=True)
        invalidate_catalog_access_cache()

    # Persist type override map + Supabase runtime row so Admin & live catalog reflect latest state immediately
    try:
        client = await db.get_client()
        await client.patch(
            db._rest_url("catalog_runtime_items"),
            headers=db._headers("return=minimal"),
            params={"id": f"eq.{clean_id}"},
            json={"quiz_type": body.make_type, "pkg": body.pkg or meta.get("pkg") or "ssc"},
        )
    except Exception:
        pass
    try:
        ov_key = "overrides/catalog-type-overrides.json"
        try:
            ov = dict(await b2_storage.get_json("private", ov_key))
        except FileNotFoundError:
            ov = {}
        ov[clean_id] = body.make_type
        await b2_storage.upload_bytes("private", ov_key, json.dumps(ov).encode("utf-8"), "application/json")
        b2_storage.purge_cache(ov_key)
    except Exception:
        pass

    await _log_audit(user, "quiz.toggle_paid", "test", clean_id, {"type": body.make_type, "pkg": meta.get("pkg")})
    return {"ok": True, "quiz_id": clean_id, "type": body.make_type}


@router.post("/quiz/import")
async def admin_import_custom_quiz(body: ImportCustomQuizReq, user: AuthUser = Depends(require_admin)):
    clean_id = "".join(c for c in body.id.strip() if c.isalnum() or c in ("-", "_"))
    if not clean_id or not body.questions:
        raise HTTPException(status_code=400, detail="Valid quiz id and non-empty questions list required")

    pack_key = "packs/custom-admin-qb.json"
    try:
        pack = dict(await b2_storage.get_json("private", pack_key))
    except FileNotFoundError:
        pack = {}

    sec_pairs: list[list[str]] = []
    for idx, rq in enumerate(body.questions, 1):
        qid = str(rq.get("quid") or rq.get("qid") or f"{clean_id}-Q{idx:03d}")
        if "o" in rq and isinstance(rq["o"], list):
            opts = rq["o"]
            oh = rq.get("oh") or ["", "", "", ""]
            ans = str(int(rq.get("a", 0)) + 1)
            q_obj = {
                "subject": rq.get("sb") or body.section_name,
                "topic": rq.get("tp") or body.section_name,
                "question": {"en": rq.get("q", ""), "hi": rq.get("qh", "")},
                "option_1": {"en": opts[0] if len(opts) > 0 else "", "hi": oh[0] if len(oh) > 0 else ""},
                "option_2": {"en": opts[1] if len(opts) > 1 else "", "hi": oh[1] if len(oh) > 1 else ""},
                "option_3": {"en": opts[2] if len(opts) > 2 else "", "hi": oh[2] if len(oh) > 2 else ""},
                "option_4": {"en": opts[3] if len(opts) > 3 else "", "hi": oh[3] if len(oh) > 3 else ""},
                "answer": ans,
                "solution_text": {"en": rq.get("s", ""), "hi": rq.get("sh", "")},
            }
        else:
            q_obj = dict(rq)
        pack[qid] = q_obj
        sec_pairs.append([f"q{idx}", qid])

    raw_pack = json.dumps(pack, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    await b2_storage.upload_bytes("private", pack_key, raw_pack, "application/json")
    b2_storage.purge_cache(pack_key)

    sec_key = body.section_name.strip() or "General"
    manifest = {
        "meta": {
            "id": clean_id,
            "title": body.title.strip() or clean_id,
            "attemptsKey": body.attempts_key.strip().lower() or "custom",
            "type": "paid" if body.quiz_type == "paid" else "free",
            "duration_seconds": max(1, body.duration_minutes) * 60,
            "correct_score": body.correct_score,
            "negative_score": body.negative_score,
            "section_order": [sec_key],
        },
        "pack_keys": [pack_key],
        "sections": {sec_key: sec_pairs},
    }
    test_key = f"tests/{clean_id}.json"
    await b2_storage.upload_bytes("private", test_key, json.dumps(manifest, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), "application/json")
    b2_storage.purge_cache(test_key)

    attached_to = None
    if body.attach_exam_id.strip() or body.attach_src.strip():
        quiz_entry = {
            "id": clean_id,
            "title": manifest["meta"]["title"],
            "type": manifest["meta"]["type"],
            "releaseDate": "",
            "qs": len(sec_pairs),
            "time": f"{max(1, body.duration_minutes)} Min",
            "marks": round(len(sec_pairs) * float(body.correct_score), 1),
        }
        attached_to = await _attach_quiz_to_exam_hub(
            quiz_entry=quiz_entry,
            board_id=body.attach_board.strip(),
            exam_id=body.attach_exam_id.strip(),
            src_file=body.attach_src.strip(),
            list_key=body.attach_list_key.strip() or "full_mocks",
            kind="subject" if body.attach_kind == "subject" else "full",
        )

    await _log_audit(user, "quiz.import", "test", clean_id, {"questions": len(sec_pairs), "attached_to": attached_to})
    return {"ok": True, "quiz_id": clean_id, "questions": len(sec_pairs), "url": f"/test?id={clean_id}&run=cbt", "attached_to": attached_to}


def _slug_id(raw: str) -> str:
    return "".join(c for c in raw.strip().lower() if c.isalnum() or c in ("-", "_"))


async def _upload_public_json(key: str, doc: Any) -> None:
    raw = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    await b2_storage.upload_bytes("public", key, raw, "application/json")
    b2_storage.purge_cache(key)
    invalidate_catalog_access_cache()


async def _get_boards_doc() -> dict[str, Any]:
    try:
        doc = await b2_storage.get_json("public", "catalog/v2/boards.json", ttl=0)
        if isinstance(doc, dict) and isinstance(doc.get("boards"), list):
            return {"boards": list(doc["boards"])}
    except Exception:
        pass
    return {"boards": []}


async def _get_featured_doc() -> dict[str, Any]:
    from app.routers.catalog import DEFAULT_FEATURED_CARDS
    try:
        doc = await b2_storage.get_json("public", "catalog/v2/featured-cards.json", ttl=0)
        if isinstance(doc, dict) and isinstance(doc.get("cards"), list):
            return {"cards": list(doc["cards"])}
    except Exception:
        pass
    return {"cards": [dict(c) for c in DEFAULT_FEATURED_CARDS["cards"]]}


async def _get_board_doc(board_id: str, fallback_title: str = "", fallback_sub: str = "") -> dict[str, Any]:
    clean_b = _slug_id(board_id)
    key = f"catalog/v2/{clean_b}.json"
    try:
        doc = await b2_storage.get_json("public", key, ttl=0)
        if isinstance(doc, dict):
            return {
                "board": str(doc.get("board") or clean_b),
                "title": str(doc.get("title") or fallback_title or clean_b.upper()),
                "subtitle": str(doc.get("subtitle") or fallback_sub),
                "items": list(doc.get("items") or []),
            }
    except FileNotFoundError:
        pass
    return {
        "board": clean_b,
        "title": fallback_title or clean_b.upper(),
        "subtitle": fallback_sub,
        "items": [],
    }


async def _attach_quiz_to_exam_hub(
    quiz_entry: dict[str, Any],
    board_id: str,
    exam_id: str,
    src_file: str = "",
    list_key: str = "full_mocks",
    kind: str = "full",
) -> dict[str, str]:
    clean_b = _slug_id(board_id) if board_id else ""
    clean_e = _slug_id(exam_id) if exam_id else ""
    resolved_src = src_file.replace("v2/", "").lstrip("/")
    exam_title = clean_e.upper()

    if not resolved_src and clean_b and clean_e:
        bdoc = await _get_board_doc(clean_b)
        for it in bdoc.get("items", []):
            if str(it.get("id", "")).lower() == clean_e:
                resolved_src = str(it.get("src") or "").replace("v2/", "").lstrip("/")
                exam_title = str(it.get("title") or exam_title)
                break
    if not resolved_src:
        resolved_src = f"{clean_e or 'custom'}-data.json"

    pub_key = f"catalog/v2/{resolved_src}"
    try:
        hub = dict(await b2_storage.get_json("public", pub_key, ttl=0))
    except FileNotFoundError:
        hub = {
            "pkg": clean_b or "custom",
            "attemptsKey": clean_e or "custom",
            "view": "tabs",
            "unit": "sets",
            "title": exam_title,
            "pageTitle": exam_title,
            "lists": {},
        }

    target_label = "Full Mocks" if kind == "full" else "Chapter & Practice Sets"
    clean_lk = _slug_id(list_key) or ("full_mocks" if kind == "full" else "chapter_sets")

    def _upsert_in_lists(container: dict[str, Any]) -> None:
        lists = container.get("lists")
        if not isinstance(lists, dict):
            lists = {}
            container["lists"] = lists
        grp = lists.get(clean_lk)
        if not isinstance(grp, dict):
            grp = {"label": target_label, "kind": kind, "items": []}
            lists[clean_lk] = grp
        items = list(grp.get("items") or [])
        items = [x for x in items if str(x.get("id") or "") != quiz_entry["id"]]
        items.insert(0, quiz_entry)
        grp["items"] = items

    has_children = bool(hub.get("children"))
    if has_children and not isinstance(hub.get("lists"), dict):
        children = hub["children"]
        if isinstance(children, list):
            custom_node = next((c for c in children if isinstance(c, dict) and str(c.get("id")) == "custom-added"), None)
            if not custom_node:
                custom_node = {"id": "custom-added", "title": "Added Tests", "meta": "Admin Uploaded Mocks", "lists": {}}
                children.insert(0, custom_node)
            _upsert_in_lists(custom_node)
        elif isinstance(children, dict):
            custom_node = children.get("custom-added")
            if not isinstance(custom_node, dict):
                custom_node = {"id": "custom-added", "title": "Added Tests", "meta": "Admin Uploaded Mocks", "lists": {}}
                children["custom-added"] = custom_node
            _upsert_in_lists(custom_node)
    else:
        if not hub.get("view"):
            hub["view"] = "tabs"
        _upsert_in_lists(hub)

    await _upload_public_json(pub_key, hub)

    # Also store runtime mock in Supabase so static-bundled frontend & catalog_policy see it immediately (0 B2 reads)
    try:
        pkg_val = str(quiz_entry.get("pkg") or ("rrb" if clean_b == "railway" else clean_b or "ssc")).lower()
        qtype_val = "paid" if str(quiz_entry.get("type") or "").lower() == "paid" else "free"
        client = await db.get_client()
        response = await client.post(
            db._rest_url("catalog_runtime_items"),
            headers=db._headers("resolution=merge-duplicates,return=minimal"),
            params={"on_conflict": "id"},
            json={
                "id": str(quiz_entry.get("id") or ""),
                "board": clean_b or "ssc",
                "exam": clean_e,
                "src_file": resolved_src,
                "list_key": clean_lk,
                "kind": kind,
                "quiz_type": qtype_val,
                "pkg": pkg_val,
                "entry": quiz_entry,
            },
        )
        response.raise_for_status()
        invalidate_catalog_access_cache()
    except Exception:
        if get_settings().catalog_overlay:
            raise HTTPException(503, "Runtime catalog update failed. Retry the import.") from None

    return {"board": clean_b, "exam": clean_e, "src": resolved_src, "list_key": clean_lk}


@router.get("/cards")
async def admin_list_cards(user: AuthUser = Depends(require_admin)):
    boards_doc, featured_doc = await asyncio.gather(_get_boards_doc(), _get_featured_doc())
    boards = boards_doc.get("boards", [])
    catalog_results = await asyncio.gather(
        *[_get_board_doc(str(b.get("id") or ""), str(b.get("title") or ""), str(b.get("subtitle") or "")) for b in boards if b.get("id")],
        return_exceptions=True,
    )
    board_catalogs: dict[str, Any] = {}
    for res in catalog_results:
        if isinstance(res, dict) and res.get("board"):
            board_catalogs[res["board"]] = res

    return {
        "ok": True,
        "boards": boards,
        "featured": featured_doc.get("cards", []),
        "board_catalogs": board_catalogs,
    }


@router.post("/cards/save")
async def admin_save_card(body: SaveCardReq, user: AuthUser = Depends(require_admin)):
    clean_id = _slug_id(body.id)
    if not clean_id or not body.title.strip():
        raise HTTPException(status_code=400, detail="Valid card id and title are required")

    if body.level == "board":
        bdoc = await _get_boards_doc()
        boards = list(bdoc.get("boards", []))
        existing_idx = next((i for i, b in enumerate(boards) if _slug_id(str(b.get("id") or "")) == clean_id), -1)
        board_cat = await _get_board_doc(clean_id, body.title.strip(), body.subtitle.strip())
        entry = {
            "id": clean_id,
            "title": body.title.strip(),
            "subtitle": body.subtitle.strip(),
            "logo": body.logo.strip(),
            "icon": body.icon.strip() or "layers",
            "badge": body.badge.strip(),
            "comingSoon": bool(body.comingSoon),
            "hidden": bool(body.hidden),
            "examCount": len(board_cat.get("items", [])) if existing_idx < 0 else boards[existing_idx].get("examCount", len(board_cat.get("items", []))),
        }
        if existing_idx >= 0:
            boards[existing_idx] = entry
        else:
            boards.append(entry)
        await _upload_public_json("catalog/v2/boards.json", {"boards": boards})
        # Ensure board catalog json exists
        try:
            await b2_storage.get_json("public", f"catalog/v2/{clean_id}.json", ttl=0)
        except FileNotFoundError:
            await _upload_public_json(f"catalog/v2/{clean_id}.json", board_cat)

        await _log_audit(user, "card.save", "board", clean_id, entry)
        return {"ok": True, "level": "board", "card": entry}

    if body.level == "exam":
        clean_b = _slug_id(body.board_id)
        if not clean_b:
            raise HTTPException(status_code=400, detail="board_id is required for exam card")
        bcat = await _get_board_doc(clean_b)
        items = list(bcat.get("items", []))
        src_file = (body.src.strip() or f"{clean_id}-data.json").replace("v2/", "").lstrip("/")
        if not src_file.endswith(".json"):
            src_file = f"{src_file}.json"
        entry = {
            "id": clean_id,
            "title": body.title.strip(),
            "subtitle": body.subtitle.strip(),
            "icon": body.icon.strip() or "layers",
            "badge": body.badge.strip(),
            "comingSoon": bool(body.comingSoon),
            "hidden": bool(body.hidden),
            "src": src_file,
        }
        idx = next((i for i, it in enumerate(items) if _slug_id(str(it.get("id") or "")) == clean_id), -1)
        if idx >= 0:
            items[idx] = entry
        else:
            items.append(entry)
        bcat["items"] = items
        await _upload_public_json(f"catalog/v2/{clean_b}.json", bcat)

        # Update examCount in boards.json
        bdoc = await _get_boards_doc()
        boards = list(bdoc.get("boards", []))
        for b in boards:
            if _slug_id(str(b.get("id") or "")) == clean_b:
                b["examCount"] = len([x for x in items if not x.get("hidden")])
        await _upload_public_json("catalog/v2/boards.json", {"boards": boards})

        if body.auto_init_hub:
            hub_key = f"catalog/v2/{src_file}"
            try:
                await b2_storage.get_json("public", hub_key, ttl=0)
            except FileNotFoundError:
                await _upload_public_json(
                    hub_key,
                    {
                        "pkg": clean_b,
                        "attemptsKey": _slug_id(body.attempts_key) or clean_id,
                        "view": "tabs",
                        "unit": body.hub_unit.strip() or "sets",
                        "title": body.title.strip(),
                        "pageTitle": body.title.strip(),
                        "description": body.subtitle.strip(),
                        "lists": {
                            "full_mocks": {"label": "Full Mocks", "kind": "full", "items": []},
                            "chapter_sets": {"label": "Chapter & Practice Sets", "kind": "subject", "items": []},
                        },
                    },
                )

        await _log_audit(user, "card.save", f"board:{clean_b}", clean_id, entry)
        return {"ok": True, "level": "exam", "board_id": clean_b, "card": entry}

    if body.level == "featured":
        fdoc = await _get_featured_doc()
        cards = list(fdoc.get("cards", []))
        entry = {
            "id": clean_id,
            "title": body.title.strip(),
            "subtitle": body.subtitle.strip(),
            "icon": body.icon.strip() or "sparkles",
            "badge": body.badge.strip(),
            "href": body.href.strip() or "/vocab",
            "tone": body.tone.strip() or "violet",
            "comingSoon": bool(body.comingSoon),
            "hidden": bool(body.hidden),
        }
        idx = next((i for i, c in enumerate(cards) if _slug_id(str(c.get("id") or "")) == clean_id), -1)
        if idx >= 0:
            cards[idx] = entry
        else:
            cards.append(entry)
        await _upload_public_json("catalog/v2/featured-cards.json", {"cards": cards})
        await _log_audit(user, "card.save", "featured", clean_id, entry)
        return {"ok": True, "level": "featured", "card": entry}

    raise HTTPException(status_code=400, detail="level must be board, exam, or featured")


@router.post("/cards/reorder")
async def admin_reorder_card(body: ReorderCardReq, user: AuthUser = Depends(require_admin)):
    clean_id = _slug_id(body.id)
    delta = -1 if body.direction == "up" else 1

    def _swap(arr: list[dict[str, Any]]) -> bool:
        idx = next((i for i, x in enumerate(arr) if _slug_id(str(x.get("id") or "")) == clean_id), -1)
        if idx < 0:
            return False
        nxt = idx + delta
        if nxt < 0 or nxt >= len(arr):
            return False
        arr[idx], arr[nxt] = arr[nxt], arr[idx]
        return True

    if body.level == "board":
        doc = await _get_boards_doc()
        arr = list(doc.get("boards", []))
        if _swap(arr):
            await _upload_public_json("catalog/v2/boards.json", {"boards": arr})
    elif body.level == "exam":
        clean_b = _slug_id(body.board_id)
        doc = await _get_board_doc(clean_b)
        arr = list(doc.get("items", []))
        if _swap(arr):
            doc["items"] = arr
            await _upload_public_json(f"catalog/v2/{clean_b}.json", doc)
    elif body.level == "featured":
        doc = await _get_featured_doc()
        arr = list(doc.get("cards", []))
        if _swap(arr):
            await _upload_public_json("catalog/v2/featured-cards.json", {"cards": arr})
    else:
        raise HTTPException(status_code=400, detail="Invalid level")

    await _log_audit(user, "card.reorder", body.level, clean_id, {"direction": body.direction, "board_id": body.board_id})
    return {"ok": True}


@router.post("/cards/delete")
async def admin_delete_card(body: DeleteCardReq, user: AuthUser = Depends(require_admin)):
    clean_id = _slug_id(body.id)
    if body.level == "board":
        doc = await _get_boards_doc()
        boards = [b for b in doc.get("boards", []) if _slug_id(str(b.get("id") or "")) != clean_id]
        await _upload_public_json("catalog/v2/boards.json", {"boards": boards})
    elif body.level == "exam":
        clean_b = _slug_id(body.board_id)
        doc = await _get_board_doc(clean_b)
        items = [it for it in doc.get("items", []) if _slug_id(str(it.get("id") or "")) != clean_id]
        doc["items"] = items
        await _upload_public_json(f"catalog/v2/{clean_b}.json", doc)
        bdoc = await _get_boards_doc()
        for b in bdoc.get("boards", []):
            if _slug_id(str(b.get("id") or "")) == clean_b:
                b["examCount"] = len([x for x in items if not x.get("hidden")])
        await _upload_public_json("catalog/v2/boards.json", bdoc)
    elif body.level == "featured":
        doc = await _get_featured_doc()
        cards = [c for c in doc.get("cards", []) if _slug_id(str(c.get("id") or "")) != clean_id]
        await _upload_public_json("catalog/v2/featured-cards.json", {"cards": cards})
    else:
        raise HTTPException(status_code=400, detail="Invalid level")

    await _log_audit(user, "card.delete", body.level, clean_id, {"board_id": body.board_id})
    return {"ok": True}


@router.post("/cards/attach-quiz")
async def admin_attach_quiz_to_card(body: AttachQuizToCardReq, user: AuthUser = Depends(require_admin)):
    clean_qid = "".join(c for c in body.quiz_id.strip() if c.isalnum() or c in ("-", "_"))
    if not clean_qid:
        raise HTTPException(status_code=400, detail="Valid quiz_id required")
    try:
        manifest = await b2_storage.get_json("private", f"tests/{clean_qid}.json")
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=f"Test '{clean_qid}' not found in B2") from exc

    meta = dict(manifest.get("meta") or {})
    sections = manifest.get("sections") or {}
    total_qs = sum(len(v) for v in sections.values() if isinstance(v, list)) or int(meta.get("qs") or 0)
    dur_mins = max(1, round(int(meta.get("duration_seconds") or 900) / 60))
    c_score = float(meta.get("correct_score") or 2.0)
    quiz_type = body.quiz_type if body.quiz_type in ("free", "paid") else str(meta.get("type") or "free")
    quiz_entry = {
        "id": clean_qid,
        "title": body.title.strip() or str(meta.get("title") or clean_qid),
        "type": quiz_type,
        "manualType": True,
        "releaseDate": "",
        "qs": total_qs,
        "time": f"{dur_mins} Min",
        "marks": round(total_qs * c_score, 1),
    }
    attached_to = await _attach_quiz_to_exam_hub(
        quiz_entry=quiz_entry,
        board_id=body.board_id,
        exam_id=body.exam_id,
        src_file=body.src_file,
        list_key=body.list_key,
        kind="subject" if body.kind == "subject" else "full",
    )
    invalidate_catalog_access_cache()
    await _log_audit(user, "card.attach_quiz", f"{body.board_id}:{body.exam_id}", clean_qid, attached_to)
    return {"ok": True, "attached_to": attached_to, "quiz": quiz_entry}


@router.post("/cache/purge")
async def admin_purge_cache(prefix: str | None = Query(default=None), user: AuthUser = Depends(require_admin)):
    cleared = b2_storage.purge_cache(prefix)
    invalidate_catalog_access_cache()
    await _log_audit(user, "cache.purge", "b2_cache", prefix or "ALL", {"cleared": cleared})
    return {"ok": True, "cleared": cleared}


@router.get("/audit")
async def admin_audit_logs(limit: int = Query(50, ge=1, le=200), user: AuthUser = Depends(require_admin)):
    rows, _ = await db.select(
        "admin_audit_logs",
        select="id,actor_username,action,target_type,target_id,details,created_at",
        order="created_at.desc",
        limit=limit,
    )
    return {"ok": True, "items": rows}
