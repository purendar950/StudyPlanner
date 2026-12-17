import asyncio
from datetime import datetime, timezone
import json
import re
from typing import Any
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field

from app.core.b2 import b2_storage
from app.core.rate_limit import enforce_rate_limit
from app.core.security import AuthUser, require_user
from app.core.supabase_db import db
from app.services.overrides import load_overrides
from app.services.quiz_assembler import _fill_lang, assemble_question_bank_v4

router = APIRouter(prefix="/api/quizzes", tags=["quizzes"])


class CheckQuestionReq(BaseModel):
    lid: str = Field(..., min_length=1, max_length=64)
    quid: str = Field(default="", max_length=64)
    runMode: str = Field(..., min_length=1, max_length=24)


def _parse_iso(val: str | None) -> datetime | None:
    if not val:
        return None
    try:
        return datetime.fromisoformat(val.replace("Z", "+00:00"))
    except Exception:
        return None


def _check_quiz_access(manifest: dict[str, Any], user: AuthUser) -> None:
    meta = manifest.get("meta") or {}
    live_from = _parse_iso(meta.get("live_from"))
    if live_from and datetime.now(timezone.utc) < live_from:
        raise HTTPException(status_code=403, detail="This test is not live yet")

    required_pkgs_raw = meta.get("pkg")
    required_pkgs = (
        [required_pkgs_raw] if isinstance(required_pkgs_raw, str) and required_pkgs_raw
        else list(required_pkgs_raw or [])
    )
    if meta.get("type") == "paid":
        active = {str(p).lower() for p in user.active_pkgs}
        if "rrb" in active:
            active.add("railway")
        if "railway" in active:
            active.add("rrb")
        allowed = user.is_paid and (
            not required_pkgs
            or "all" in active
            or any(str(p).lower() in active for p in required_pkgs)
        )
        if not allowed:
            raise HTTPException(
                status_code=402,
                detail="Premium pass required",
                headers={"X-SP-Pkg": ",".join(required_pkgs)},
            )


async def _load_manifest_checked(
    quiz_id: str,
    user: AuthUser,
    section: str | None = None,
) -> tuple[str, str | None, bool, dict[str, Any]]:
    clean_id = "".join(c for c in quiz_id if c.isalnum() or c in ("-", "_"))
    is_custom_mock = clean_id.startswith("CUSTOM-")
    inferred_section = section
    if is_custom_mock:
        cm_rows, _ = await db.select(
            "custom_mocks",
            select="manifest",
            filters={"id": db.eq_(clean_id), "user_id": db.eq_(user.id)},
            limit=1,
        )
        if not cm_rows or not isinstance(cm_rows[0].get("manifest"), dict):
            raise HTTPException(status_code=404, detail="Custom mock not found.")
        manifest = cm_rows[0]["manifest"]
    else:
        manifest = None
        base_id = clean_id
        try:
            manifest = await b2_storage.get_json("private", f"tests/{clean_id}.json")
        except FileNotFoundError:
            m_part = re.match(r"^(.*)-part-(\d+)$", clean_id, re.I)
            if m_part:
                cand_base, part_num = m_part.group(1), m_part.group(2)
                try:
                    manifest = await b2_storage.get_json("private", f"tests/{cand_base}.json")
                    if isinstance(manifest, dict):
                        base_id = cand_base
                        if not inferred_section:
                            inferred_section = f"PART-{part_num}"
                except FileNotFoundError:
                    manifest = None
            if manifest is None and "-" in clean_id:
                cand_base, sec_slug = clean_id.rsplit("-", 1)
                sec_slug_norm = sec_slug.replace(" ", "").lower()
                try:
                    cand_man = await b2_storage.get_json("private", f"tests/{cand_base}.json")
                    if isinstance(cand_man, dict):
                        matched_sec = next(
                            (str(sn) for sn in (cand_man.get("sections") or {}) if str(sn).replace(" ", "").lower() == sec_slug_norm),
                            None,
                        )
                        if matched_sec:
                            manifest = cand_man
                            base_id = cand_base
                            if not inferred_section:
                                inferred_section = matched_sec
                except FileNotFoundError:
                    manifest = None
        if not isinstance(manifest, dict):
            raise HTTPException(status_code=404, detail="Quiz content is not ready yet.")
        clean_id = base_id
    _check_quiz_access(manifest, user)
    return clean_id, inferred_section, is_custom_mock, manifest


async def _load_question_bank(manifest: dict[str, Any], allow_missing: bool = False) -> dict[str, dict[str, Any]]:
    pack_keys = list(manifest.get("pack_keys") or [])
    question_bank: dict[str, dict[str, Any]] = {}
    if pack_keys:
        packs = await asyncio.gather(
            *[b2_storage.get_json("private", pk) for pk in pack_keys],
            return_exceptions=allow_missing,
        )
        for pack_data in packs:
            if isinstance(pack_data, dict):
                question_bank.update(pack_data)

    try:
        ov_doc = await load_overrides(fresh=False)
        if isinstance(ov_doc, dict) and ov_doc:
            for sec_val in (manifest.get("sections") or {}).values():
                pairs = sec_val.get("questions", []) if isinstance(sec_val, dict) else (sec_val or [])
                for pair in pairs:
                    if isinstance(pair, (list, tuple)) and len(pair) >= 2:
                        qid = str(pair[1])
                        if qid in ov_doc and isinstance(ov_doc[qid], dict) and isinstance(ov_doc[qid].get("patch"), dict):
                            base_q = dict(question_bank.get(qid) or {})
                            base_q.update(ov_doc[qid]["patch"])
                            question_bank[qid] = base_q
    except HTTPException:
        raise
    except Exception:
        pass
    return question_bank


def _extract_solution_entry(
    manifest: dict[str, Any],
    question_bank: dict[str, dict[str, Any]],
    entry: list[Any] | tuple[Any, ...],
) -> dict[str, Any] | None:
    if len(entry) < 2:
        return None
    quid = str(entry[1])
    raw_q = question_bank.get(quid)
    if not raw_q:
        return None
    q = dict(raw_q)
    if len(entry) >= 5 and isinstance(entry[4], dict):
        for k, v in entry[4].items():
            if v is None:
                q.pop(k, None)
            else:
                q[k] = v
    return {
        "answer": str(q.get("answer") or "").strip(),
        "solution_text": _fill_lang(q.get("solution_text")),
        "solution_image": q.get("solution_image") or "",
        "solution_video": q.get("solution_video") or "",
    }


@router.get("/{quiz_id}")
async def get_quiz(
    quiz_id: str,
    response: Response,
    section: str | None = Query(default=None),
    user: AuthUser = Depends(require_user),
):
    clean_id, resolved_section, is_custom_mock, manifest = await _load_manifest_checked(quiz_id, user, section=section)
    meta = manifest.get("meta") or {}
    question_bank = await _load_question_bank(manifest, allow_missing=is_custom_mock)

    try:
        assembled = assemble_question_bank_v4(
            manifest,
            question_bank,
            section_filter=resolved_section,
            allow_missing=is_custom_mock,
            include_answers=False,
        )
    except KeyError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    effective_quiz_id = f"{clean_id}-{resolved_section.replace(' ', '').lower()}" if resolved_section else clean_id
    attempt_rows, _ = await db.select(
        "attempts",
        select="at_no,status",
        filters={"user_id": db.eq_(user.id), "quiz_id": db.eq_(effective_quiz_id)},
        order="at_no.desc",
        limit=10,
    )
    paused_row = next((r for r in attempt_rows if str(r.get("status") or "completed") == "in_progress"), None)
    top_row = paused_row or (attempt_rows[0] if attempt_rows else None)
    latest_at_no = str(top_row["at_no"]) if top_row else "0"
    latest_status = str(top_row.get("status") or "completed") if top_row else ""

    response.headers["X-SP-Access"] = json.dumps(user.passes)
    response.headers["X-SP-Attempt"] = latest_at_no
    response.headers["X-SP-Attempt-Status"] = latest_status
    response.headers["X-SP-AK"] = str(meta.get("attemptsKey") or "default").lower()
    return assembled


@router.get("/{quiz_id}/solutions")
async def get_quiz_solutions(
    quiz_id: str,
    section: str | None = Query(default=None),
    user: AuthUser = Depends(require_user),
):
    clean_id, resolved_section, is_custom_mock, manifest = await _load_manifest_checked(quiz_id, user, section=section)
    effective_quiz_id = f"{clean_id}-{resolved_section.replace(' ', '').lower()}" if resolved_section else clean_id

    if user.role not in ("admin", "owner"):
        completed_rows, _ = await db.select(
            "attempts",
            select="id",
            filters={
                "user_id": db.eq_(user.id),
                "status": "eq.completed",
                "or": f"(quiz_id.eq.{effective_quiz_id},quiz_id.eq.{clean_id})",
            },
            limit=1,
        )
        if not completed_rows:
            raise HTTPException(status_code=403, detail="Submit the test first to unlock answer keys and solutions.")

    question_bank = await _load_question_bank(manifest, allow_missing=is_custom_mock)
    raw_sections = manifest.get("sections") or {}
    target_names = (
        [n for n in raw_sections if resolved_section and n.lower() == resolved_section.lower()]
        if resolved_section
        else list(raw_sections.keys())
    )

    solutions: dict[str, dict[str, Any]] = {}
    for sn in target_names:
        sec_val = raw_sections.get(sn)
        items = sec_val if isinstance(sec_val, list) else (sec_val or {}).get("questions", [])
        for entry in items:
            if not isinstance(entry, (list, tuple)) or len(entry) < 2:
                continue
            sol = _extract_solution_entry(manifest, question_bank, entry)
            if sol is not None:
                solutions[str(entry[0])] = sol

    return {"ok": True, "solutions": solutions}


@router.post("/{quiz_id}/check")
async def check_single_question(
    quiz_id: str,
    body: CheckQuestionReq,
    section: str | None = Query(default=None),
    user: AuthUser = Depends(require_user),
):
    """Reveal the answer & explanation for a single question ONLY in Practice / No-Timer mode."""
    if body.runMode not in ("practice", "practice_notimer"):
        raise HTTPException(
            status_code=403,
            detail="Pre-submit answer checking is only allowed in Practice mode.",
        )

    clean_id, resolved_section, is_custom_mock, manifest = await _load_manifest_checked(quiz_id, user, section=section)
    meta = manifest.get("meta") or {}
    if meta.get("allow_practice") is False or bool(meta.get("live_from")):
        raise HTTPException(
            status_code=403,
            detail="Practice answer checking is disabled for this ranked mock.",
        )

    effective_quiz_id = f"{clean_id}-{resolved_section.replace(' ', '').lower()}" if resolved_section else clean_id
    in_prog_rows, _ = await db.select(
        "attempts",
        select="resume_state",
        filters={"user_id": db.eq_(user.id), "quiz_id": db.eq_(effective_quiz_id), "status": "eq.in_progress"},
        limit=1,
    )
    if in_prog_rows:
        rs = in_prog_rows[0].get("resume_state") or {}
        if str(rs.get("runMode") or "") == "cbt":
            raise HTTPException(
                status_code=403,
                detail="Cannot check answers while a timed CBT attempt is in progress.",
            )

    await enforce_rate_limit(
        "quiz_check",
        f"{user.id}:{effective_quiz_id}",
        limit=60,
        window_sec=60.0,
        detail="Too many answer checks. Slow down slightly.",
    )

    raw_sections = manifest.get("sections") or {}
    target_names = (
        [n for n in raw_sections if resolved_section and n.lower() == resolved_section.lower()]
        if resolved_section
        else list(raw_sections.keys())
    )

    matched_entry: list[Any] | tuple[Any, ...] | None = None
    for sn in target_names:
        sec_val = raw_sections.get(sn)
        items = sec_val if isinstance(sec_val, list) else (sec_val or {}).get("questions", [])
        for entry in items:
            if isinstance(entry, (list, tuple)) and len(entry) >= 2:
                if str(entry[0]) == body.lid and (not body.quid or str(entry[1]) == body.quid):
                    matched_entry = entry
                    break
        if matched_entry is not None:
            break

    if matched_entry is None:
        raise HTTPException(status_code=404, detail="Question not found in quiz")

    question_bank = await _load_question_bank(manifest, allow_missing=is_custom_mock)
    sol = _extract_solution_entry(manifest, question_bank, matched_entry)
    if sol is None:
        raise HTTPException(status_code=404, detail="Question data not found")
    return {"ok": True, "lid": body.lid, **sol}
