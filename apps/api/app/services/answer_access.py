"""Server-side gating for answer/solution disclosure on question hydration endpoints.

Security model (kept consistent with /api/quizzes/{id}/solutions and /check):

- A question's answer/solution may be revealed only when the requesting user
  has **completed** an attempt on a quiz containing that question, or holds a
  live **practice-mode** attempt on it (practice mode can already reveal each
  answer through /api/quizzes/{id}/check).
- Revealing answers through a still-open practice attempt applies the same
  ranked-attempt lock that /check applies (anti-farming rule #4), so saved /
  mistake hydration cannot be used to farm answers without losing the ranked
  first-attempt slot.
- CBT attempts that are still in progress never unlock answers: this blocks
  bookmark-then-hydrate harvesting of live/ranked mocks mid-exam.
- Admins/owners bypass all gating.
"""

import asyncio
import re
import time
from dataclasses import dataclass, field
from typing import Any

from app.core.logging_utils import get_logger
from app.core.rate_limit import mark_key_ttl
from app.core.security import AuthUser
from app.core.supabase_db import db

from app.core.b2 import b2_storage

logger = get_logger("answer_access")

# In-process TTL cache of the per-user answer-access snapshot (NOT a security
# boundary, just an expensive-computation cache; the underlying data comes from
# the attempts table on every refresh).
_ACCESS_TTL_SEC = 120.0
_ACCESS_CACHE: dict[str, tuple[float, "AnswerAccess"]] = {}

ANSWER_FIELDS = ("answer", "solution_text", "solution_image", "solution_video")


@dataclass
class AnswerAccess:
    full: bool = False
    earned_quids: set[str] = field(default_factory=set)
    practice_quids: set[str] = field(default_factory=set)
    practice_quiz_ids: set[str] = field(default_factory=set)


def strip_answer_fields(q: dict[str, Any]) -> dict[str, Any]:
    """Blank out answer/solution fields, mirroring assemble_question_bank_v4(include_answers=False)."""
    if not isinstance(q, dict):
        return q
    q["answer"] = ""
    q["solution_text"] = {"en": "", "hi": ""}
    q["solution_image"] = ""
    q["solution_video"] = ""
    return q


def _is_practice_row(row: dict[str, Any]) -> bool:
    rs = row.get("resume_state")
    if not isinstance(rs, dict):
        return False
    return str(rs.get("runMode") or "").lower().startswith("practice")


async def resolve_manifest(quiz_id: str, user_id: str | None = None) -> tuple[dict[str, Any] | None, str | None]:
    """Resolve the manifest for an effective quiz id (base / -part-N / -section slug / CUSTOM-).

    Moved from routers/mistakes.py so saved + mistake hydration share one resolver.
    """
    if not quiz_id or quiz_id == "saved-custom":
        return None, None
    if quiz_id.startswith("CUSTOM-"):
        try:
            filters: dict[str, str] = {"id": db.eq_(quiz_id)}
            if user_id:
                filters["user_id"] = db.eq_(user_id)
            rows, _ = await db.select("custom_mocks", select="manifest", filters=filters, limit=1)
            if rows and isinstance(rows[0].get("manifest"), dict):
                return rows[0]["manifest"], None
        except Exception as exc:
            logger.warning("custom_mocks lookup failed for quiz=%s: %s", quiz_id, exc)
        return None, None
    try:
        man = await b2_storage.get_json("private", f"tests/{quiz_id}.json")
        if isinstance(man, dict):
            return man, None
    except FileNotFoundError:
        pass
    except Exception as exc:
        logger.warning("Failed to load B2 manifest %s: %s", quiz_id, exc)
        return None, None

    m = re.match(r"^(.*)-part-(\d+)$", quiz_id, re.I)
    if m:
        base_id, part_num = m.group(1), m.group(2)
        try:
            man = await b2_storage.get_json("private", f"tests/{base_id}.json")
            if isinstance(man, dict):
                return man, f"PART-{part_num}"
        except FileNotFoundError:
            pass
        except Exception as exc:
            logger.warning("Failed to load part manifest %s: %s", base_id, exc)

    if "-" in quiz_id:
        base_id, sec_slug = quiz_id.rsplit("-", 1)
        sec_slug_norm = sec_slug.replace(" ", "").lower()
        try:
            man = await b2_storage.get_json("private", f"tests/{base_id}.json")
            if isinstance(man, dict):
                for sn in (man.get("sections") or {}):
                    if str(sn).replace(" ", "").lower() == sec_slug_norm:
                        return man, str(sn)
        except FileNotFoundError:
            pass
        except Exception as exc:
            logger.warning("Failed to load section manifest %s: %s", base_id, exc)
    return None, None


def _norm_section(name: Any) -> str:
    return str(name or "").replace(" ", "").lower()


def manifest_quids(man: dict[str, Any], section: str | None = None) -> set[str]:
    """Quids referenced by a manifest.

    With ``section`` (a section name or ``PART-n`` as returned by
    :func:`resolve_manifest`), only that slice is included, so a sectional /
    part attempt never unlocks answers for the rest of the full mock.
    """
    quids: set[str] = set()
    want = _norm_section(section) if section else None
    for sec_name, sec_val in (man.get("sections") or {}).items():
        if want is not None and _norm_section(sec_name) != want:
            continue
        items = sec_val if isinstance(sec_val, list) else (sec_val or {}).get("questions", [])
        for entry in items:
            if isinstance(entry, (list, tuple)) and len(entry) >= 2:
                quids.add(str(entry[1]))
    return quids


async def get_answer_access(user: AuthUser) -> AnswerAccess:
    """Snapshot of which quids this user may see answers for right now."""
    if user.role in ("admin", "owner"):
        return AnswerAccess(full=True)

    now = time.time()
    cached = _ACCESS_CACHE.get(user.id)
    if cached and (now - cached[0]) < _ACCESS_TTL_SEC:
        return cached[1]

    acc = AnswerAccess()
    try:
        rows, _ = await db.select(
            "attempts",
            select="quiz_id,status,resume_state",
            filters={"user_id": db.eq_(user.id)},
            order="created_at.asc",
            limit=2000,
        )
    except Exception as exc:
        logger.warning("answer_access: attempts query failed for user=%s: %s", user.id, exc)
        _ACCESS_CACHE[user.id] = (now, acc)
        return acc

    completed_qids: set[str] = set()
    for r in rows:
        qid = str(r.get("quiz_id") or "")
        if not qid:
            continue
        if str(r.get("status") or "") == "completed":
            completed_qids.add(qid)
        elif str(r.get("status") or "") == "in_progress" and _is_practice_row(r):
            acc.practice_quiz_ids.add(qid)

    unique_qids = sorted(completed_qids | acc.practice_quiz_ids)
    if unique_qids:
        man_results = await asyncio.gather(
            *[resolve_manifest(q, user_id=user.id) for q in unique_qids],
            return_exceptions=True,
        )
        for qid, res in zip(unique_qids, man_results):
            if isinstance(res, BaseException) or not isinstance(res, tuple):
                continue
            man, sec = res[0], res[1]
            if not isinstance(man, dict):
                continue
            slice_quids = manifest_quids(man, sec)
            if qid in completed_qids:
                acc.earned_quids |= slice_quids
            else:
                acc.practice_quids |= slice_quids

    _ACCESS_CACHE[user.id] = (now, acc)
    return acc


def invalidate_answer_access(user_id: str | None = None) -> None:
    if user_id is None:
        _ACCESS_CACHE.clear()
    else:
        _ACCESS_CACHE.pop(user_id, None)


async def apply_practice_locks(user: AuthUser, quiz_ids: set[str]) -> None:
    """Mirror the /check anti-farming lock (#4) for pre-completion answer reveals."""
    expanded: set[str] = set()
    for qid in quiz_ids:
        if not qid:
            continue
        expanded.add(qid)
        try:
            man, sec = await resolve_manifest(qid, user_id=user.id)
            if isinstance(man, dict) and sec:
                base_id = str((man.get("meta") or {}).get("id") or "").strip()
                if base_id and base_id.lower() != qid.lower():
                    expanded.add(base_id)
        except Exception:
            pass
    for qid in expanded:
        try:
            await mark_key_ttl(f"pchk:{user.id}:{qid}", ttl_sec=86400.0)
            await db.insert(
                "quiz_practice_locks",
                {"user_id": user.id, "quiz_id": qid},
                upsert=True,
            )
        except Exception as exc:
            logger.warning("apply_practice_locks failed for user=%s quiz=%s: %s", user.id, qid, exc)
