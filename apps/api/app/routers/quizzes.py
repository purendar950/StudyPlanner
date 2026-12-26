import asyncio
import json
import re
from typing import Any
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field

from app.core.b2 import b2_storage
from app.core.rate_limit import enforce_rate_limit, mark_key_ttl
from app.core.security import AuthUser, require_user
from app.core.supabase_db import db
from app.services.catalog_policy import enforce_effective_quiz_access
from app.services.overrides import load_overrides
from app.services.quiz_assembler import _fill_lang, assemble_question_bank_v4

router = APIRouter(prefix="/api/quizzes", tags=["quizzes"])


class CheckQuestionReq(BaseModel):
    lid: str = Field(..., min_length=1, max_length=64)
    quid: str = Field(default="", max_length=64)
    runMode: str = Field(..., min_length=1, max_length=24)


class ResumeChecks(BaseModel):
    lids: list[str] = Field(..., min_length=1, max_length=100)
    runMode: str


QUIZ_STATIC_CACHE_TTL_SEC = 21600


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
            manifest = await b2_storage.get_json("private", f"tests/{clean_id}.json", ttl=QUIZ_STATIC_CACHE_TTL_SEC)
        except FileNotFoundError:
            m_part = re.match(r"^(.*)-part-(\d+)$", clean_id, re.I)
            if m_part:
                cand_base, part_num = m_part.group(1), m_part.group(2)
                if inferred_section and inferred_section.replace(" ", "").lower() != f"part-{part_num}":
                    raise HTTPException(status_code=400, detail="Conflicting part and section parameters.") from None
                try:
                    manifest = await b2_storage.get_json("private", f"tests/{cand_base}.json", ttl=QUIZ_STATIC_CACHE_TTL_SEC)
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
                    cand_man = await b2_storage.get_json("private", f"tests/{cand_base}.json", ttl=QUIZ_STATIC_CACHE_TTL_SEC)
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
    await enforce_effective_quiz_access(quiz_id, manifest, user, resolved_section=inferred_section)
    return clean_id, inferred_section, is_custom_mock, manifest


async def _load_question_bank(manifest: dict[str, Any], allow_missing: bool = False) -> dict[str, dict[str, Any]]:
    pack_keys = list(manifest.get("pack_keys") or [])
    question_bank: dict[str, dict[str, Any]] = {}

    async def _safe_overrides():
        return await load_overrides(fresh=False)

    pack_coros = [b2_storage.get_json("private", pk, ttl=QUIZ_STATIC_CACHE_TTL_SEC) for pk in pack_keys]
    results = await asyncio.gather(*pack_coros, _safe_overrides(), return_exceptions=True)
    packs = results[:-1]
    ov_res = results[-1]

    for pack_data in packs:
        if isinstance(pack_data, BaseException):
            if allow_missing:
                continue
            raise pack_data
        if isinstance(pack_data, dict):
            question_bank.update(pack_data)

    if isinstance(ov_res, HTTPException):
        raise ov_res
    ov_doc = ov_res if isinstance(ov_res, dict) else None
    if ov_doc:
        for sec_val in (manifest.get("sections") or {}).values():
            pairs = sec_val.get("questions", []) if isinstance(sec_val, dict) else (sec_val or [])
            for pair in pairs:
                if isinstance(pair, (list, tuple)) and len(pair) >= 2:
                    qid = str(pair[1])
                    if qid in ov_doc and isinstance(ov_doc[qid], dict) and isinstance(ov_doc[qid].get("patch"), dict):
                        base_q = dict(question_bank.get(qid) or {})
                        base_q.update(ov_doc[qid]["patch"])
                        question_bank[qid] = base_q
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
    effective_quiz_id = f"{clean_id}-{resolved_section.replace(' ', '').lower()}" if resolved_section else clean_id

    question_bank, (attempt_rows, _) = await asyncio.gather(
        _load_question_bank(manifest, allow_missing=is_custom_mock),
        db.select(
            "attempts",
            select="at_no,status",
            filters={"user_id": db.eq_(user.id), "quiz_id": db.eq_(effective_quiz_id)},
            order="at_no.desc",
            limit=10,
        ),
    )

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


@router.post("/{quiz_id}/resume-checks")
async def resume_checked_questions(
    quiz_id: str,
    body: ResumeChecks,
    section: str | None = Query(default=None),
    user: AuthUser = Depends(require_user),
):
    return await _check_practice(quiz_id, body, section, user)


@router.post("/{quiz_id}/check")
async def check_single_question(
    quiz_id: str,
    body: CheckQuestionReq,
    section: str | None = Query(default=None),
    user: AuthUser = Depends(require_user),
):
    """Reveal the answer & explanation for a single question ONLY in Practice / No-Timer mode."""
    return await _check_practice(quiz_id, body, section, user)


async def _check_practice(quiz_id, body, section, user):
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
    # A running CBT attempt on the full mock OR on any of its sections / parts
    # shares the same questions, so it must block practice checks through every
    # alias (base id, ``-<section>`` slug, ``-part-N``), not only the exact id.
    related_quiz_ids = {clean_id, effective_quiz_id}
    for sec_name in (manifest.get("sections") or {}):
        related_quiz_ids.add(f"{clean_id}-{str(sec_name).replace(' ', '').lower()}")
    in_prog_rows, _ = await db.select(
        "attempts",
        select="quiz_id,resume_state",
        filters={"user_id": db.eq_(user.id), "quiz_id": db.in_(sorted(related_quiz_ids)), "status": "eq.in_progress"},
        limit=50,
    )
    for row in in_prog_rows or []:
        rs = row.get("resume_state") or {}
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

    batch = isinstance(body, ResumeChecks)
    if batch:
        # Never trust a client-supplied list alone, or an attempt on another section.
        allowed = {str(lid) for row in in_prog_rows
                   if row.get("quiz_id") == effective_quiz_id
                   and (row.get("resume_state") or {}).get("runMode") == body.runMode
                   for lid in row["resume_state"].get("checked", [])}
        wanted = allowed.intersection(body.lids)
        if not wanted:
            return {"ok": True, "solutions": {}}
    else:
        wanted = {body.lid}
    matches = {}
    for sn in target_names:
        sec_val = raw_sections.get(sn)
        items = sec_val if isinstance(sec_val, list) else (sec_val or {}).get("questions", [])
        for entry in items:
            if isinstance(entry, (list, tuple)) and len(entry) >= 2 and str(entry[0]) in wanted:
                if batch or not body.quid or str(entry[1]) == body.quid:
                    matches.setdefault(str(entry[0]), entry)
    if not matches:
        raise HTTPException(status_code=404, detail="Question not found in quiz")
    question_bank = await _load_question_bank(manifest, allow_missing=is_custom_mock)
    solutions = {lid: patch for lid, entry in matches.items()
                 if (patch := _extract_solution_entry(manifest, question_bank, entry)) is not None}
    if not solutions:
        raise HTTPException(status_code=404, detail="Question data not found")

    # Anti-farming (#4): if user checks answers before completing an attempt, lock out ranked at_no=1.
    # Also lock parent full-mock clean_id when checking inside a shared-manifest sectional.
    if user.role not in ("admin", "owner"):
        lock_targets = [effective_quiz_id]
        if clean_id and clean_id.lower() != effective_quiz_id.lower():
            lock_targets.append(clean_id)
        for target_qid in lock_targets:
            try:
                comp_rows, _ = await db.select(
                    "attempts",
                    select="id",
                    filters={"user_id": db.eq_(user.id), "quiz_id": db.eq_(target_qid), "status": "eq.completed"},
                    limit=1,
                )
                if not comp_rows:
                    await mark_key_ttl(f"pchk:{user.id}:{target_qid}", ttl_sec=86400.0)
                    try:
                        await db.insert(
                            "quiz_practice_locks",
                            {"user_id": user.id, "quiz_id": target_qid},
                            upsert=True,
                        )
                    except Exception:
                        pass
            except Exception:
                await mark_key_ttl(f"pchk:{user.id}:{target_qid}", ttl_sec=86400.0)

    if batch:
        return {"ok": True, "solutions": solutions}
    return {"ok": True, "lid": body.lid, **solutions[body.lid]}
