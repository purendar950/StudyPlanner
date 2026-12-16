import asyncio
from datetime import datetime, timezone
import json
from fastapi import APIRouter, Depends, HTTPException, Query, Response

from app.core.b2 import b2_storage
from app.core.security import AuthUser, require_user
from app.core.supabase_db import db
from app.services.quiz_assembler import assemble_question_bank_v4

router = APIRouter(prefix="/api/quizzes", tags=["quizzes"])


def _parse_iso(val: str | None) -> datetime | None:
    if not val:
        return None
    try:
        return datetime.fromisoformat(val.replace("Z", "+00:00"))
    except Exception:
        return None


@router.get("/{quiz_id}")
async def get_quiz(
    quiz_id: str,
    response: Response,
    section: str | None = Query(default=None),
    user: AuthUser = Depends(require_user),
):
    clean_id = "".join(c for c in quiz_id if c.isalnum() or c in ("-", "_"))
    is_custom_mock = clean_id.startswith("CUSTOM-")
    if is_custom_mock:
        cm_rows, _ = await db.select(
            "custom_mocks",
            select="manifest",
            filters={"id": f"eq.{clean_id}", "user_id": f"eq.{user.id}"},
            limit=1,
        )
        if not cm_rows or not isinstance(cm_rows[0].get("manifest"), dict):
            raise HTTPException(status_code=404, detail="Custom mock not found.")
        manifest = cm_rows[0]["manifest"]
    else:
        try:
            manifest = await b2_storage.get_json("private", f"tests/{clean_id}.json")
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail="Quiz content is not ready yet.") from exc

    meta = manifest.get("meta") or {}

    # 1. Live window check (for scheduled live mocks)
    live_from = _parse_iso(meta.get("live_from"))
    if live_from and datetime.now(timezone.utc) < live_from:
        raise HTTPException(status_code=403, detail="This test is not live yet")

    # 2. Pass entitlement check for paid tests
    required_pkgs_raw = meta.get("pkg")
    required_pkgs = (
        [required_pkgs_raw] if isinstance(required_pkgs_raw, str) and required_pkgs_raw
        else list(required_pkgs_raw or [])
    )
    if meta.get("type") == "paid":
        allowed = user.is_paid and (not required_pkgs or any(p in user.active_pkgs for p in required_pkgs))
        if not allowed:
            raise HTTPException(
                status_code=402,
                detail="Premium pass required",
                headers={"X-SP-Pkg": ",".join(required_pkgs)},
            )

    # 3. Load referenced Question Bank packs from Backblaze B2 concurrently (cached)
    pack_keys = list(manifest.get("pack_keys") or [])
    question_bank: dict = {}
    if pack_keys:
        packs = await asyncio.gather(
            *[b2_storage.get_json("private", pk) for pk in pack_keys]
        )
        for pack_data in packs:
            if isinstance(pack_data, dict):
                question_bank.update(pack_data)

    # Apply sync-safe manual question overrides if present
    try:
        ov_doc = await b2_storage.get_json("private", "overrides/question-overrides.json", ttl=60)
        if isinstance(ov_doc, dict):
            for sec_val in (manifest.get("sections") or {}).values():
                pairs = sec_val.get("questions", []) if isinstance(sec_val, dict) else (sec_val or [])
                for pair in pairs:
                    if isinstance(pair, (list, tuple)) and len(pair) >= 2:
                        qid = str(pair[1])
                        if qid in ov_doc and isinstance(ov_doc[qid], dict) and isinstance(ov_doc[qid].get("patch"), dict):
                            base_q = dict(question_bank.get(qid) or {})
                            base_q.update(ov_doc[qid]["patch"])
                            question_bank[qid] = base_q
    except FileNotFoundError:
        pass
    except Exception:
        pass

    try:
        assembled = assemble_question_bank_v4(
            manifest,
            question_bank,
            section_filter=section,
            allow_missing=is_custom_mock,
        )
    except KeyError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    # 4. Parallel attempt pre-check header (mirrors X-MMH-Attempt)
    effective_quiz_id = f"{clean_id}-{section.replace(' ', '').lower()}" if section else clean_id
    attempt_rows, _ = await db.select(
        "attempts",
        select="at_no,status",
        filters={"user_id": f"eq.{user.id}", "quiz_id": f"eq.{effective_quiz_id}"},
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
