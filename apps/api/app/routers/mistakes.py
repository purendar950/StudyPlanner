import asyncio
from datetime import datetime, timezone
from typing import Any
from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.core.b2 import b2_storage
from app.core.logging_utils import get_logger
from app.core.security import AuthUser, require_user
from app.core.supabase_db import db
from app.services.answer_access import (
    apply_practice_locks,
    manifest_quids,
    resolve_manifest,
)
from app.services.quiz_assembler import assemble_question_bank_v4

logger = get_logger("mistakes")
router = APIRouter(prefix="/api/mistakes", tags=["mistakes"])

TIME_SINK_SEC = 45

# Backwards-compatible alias: attempts.py / builder.py import the manifest
# resolver from this module (its original home before it moved to
# app.services.answer_access).
_load_manifest_for_quiz = resolve_manifest


class ResolveQuidsReq(BaseModel):
    quids: list[str]


class HydrateMistakeItem(BaseModel):
    quid: str
    quizId: str = ""
    lid: str = ""


class HydrateMistakesReq(BaseModel):
    items: list[HydrateMistakeItem]


def _parse_ts(iso: str | None) -> float:
    if not iso:
        return 0.0
    try:
        return datetime.fromisoformat(str(iso).replace("Z", "+00:00")).timestamp()
    except Exception:
        return 0.0


def _normalize_subject(raw_sub: str | None, topic: str | None, attempts_key: str, quiz_id: str) -> str:
    s = (raw_sub or "").strip()
    t = (topic or "").strip().lower()
    ak = (attempts_key or "").lower()
    ql = (quiz_id or "").lower()
    sl = s.lower()

    if "math" in sl or "quant" in sl or "gc-math" in ak or "math" in ql:
        return "Maths"
    if "reason" in sl or "reason" in ql:
        return "Reasoning"
    if "english" in sl or "english" in ql or "vocab" in ql:
        return "English"
    if "comp" in sl or "cop" in ak or "computer" in ql:
        return "Computer"
    if "current" in sl or "ca-" in ql or "current-affairs" in ak:
        return "Current Affairs"
    if "scien" in sl or "bio" in t or "chem" in t or "phys" in t or "science" in ql:
        return "Science"
    if sl in ("gk", "gs", "general awareness", "general knowledge") or "gk" in ql:
        return "GK / GS"
    if s:
        return s
    return "General"


def _split_eligible_attempts(rows: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], set[str]]:
    """C1: only completed attempts — or live PRACTICE attempts — may contribute
    answers to mistake review. An in-progress CBT attempt must never expose the
    answer key (mid-exam harvesting). Returns (eligible_rows, practice_quiz_ids)."""
    eligible: list[dict[str, Any]] = []
    practice_quiz_ids: set[str] = set()
    for r in rows:
        qid = str(r.get("quiz_id") or "")
        status = str(r.get("status") or "")
        if status == "completed":
            eligible.append(r)
        elif status == "in_progress" and qid:
            rs = r.get("resume_state")
            if isinstance(rs, dict) and str(rs.get("runMode") or "").lower().startswith("practice"):
                eligible.append(r)
                practice_quiz_ids.add(qid)
    return eligible, practice_quiz_ids


def _ordered_slots(
    man: dict[str, Any],
    sec_filter: str | None,
    attempt_sections: dict[str, Any] | None,
    tok_count: int,
) -> list[tuple[str, str, str]]:
    meta = man.get("meta") or {}
    raw_sections = man.get("sections") or {}
    order = list(meta.get("section_order") or [])
    ordered_names = [n for n in order if n in raw_sections] + [n for n in raw_sections if n not in order]

    if sec_filter:
        ordered_names = [n for n in ordered_names if n.lower() == sec_filter.lower()]
    elif isinstance(attempt_sections, dict) and attempt_sections:
        att_keys = set(attempt_sections.keys())
        filtered = [n for n in ordered_names if n in att_keys]
        if filtered:
            f_len = sum(
                len(raw_sections[n] if isinstance(raw_sections[n], list) else raw_sections[n].get("questions", []))
                for n in filtered
            )
            if f_len == tok_count:
                ordered_names = filtered

    slots: list[tuple[str, str, str]] = []
    for sn in ordered_names:
        sec_val = raw_sections.get(sn)
        items = sec_val if isinstance(sec_val, list) else (sec_val or {}).get("questions", [])
        for entry in items:
            if len(entry) >= 2:
                slots.append((sn, str(entry[0]), str(entry[1])))
    return slots


def _mastery_level(accuracy: float | None, attempted: int) -> str:
    if attempted <= 0 or accuracy is None:
        return "untested"
    if accuracy < 40:
        return "critical"
    if accuracy < 65:
        return "weak"
    if accuracy < 80:
        return "improving"
    return "strong"


@router.get("/overview")
async def get_mistakes_overview(user: AuthUser = Depends(require_user)):
    att_rows, _ = await db.select(
        "attempts",
        select="quiz_id,attempts_key,at_no,status,response_stream,sections,created_at,resume_state",
        filters={"user_id": db.eq_(user.id)},
        order="created_at.asc,at_no.asc",
        limit=1500,
    )
    # C1 gate: completed attempts, plus live practice attempts (which can reveal
    # answers via /check anyway). In-progress CBT attempts are excluded so the
    # ledger's correctAns field cannot be farmed mid-exam.
    att_rows, practice_quiz_ids = _split_eligible_attempts(att_rows)
    res_rows, _ = await db.select(
        "mistake_resolutions",
        select="quid,status,resolved_at",
        filters={"user_id": db.eq_(user.id)},
        limit=5000,
    )
    resolved_map = {
        str(r["quid"]): _parse_ts(r.get("resolved_at"))
        for r in res_rows
        if r.get("status") == "resolved"
    }

    if not att_rows:
        return {
            "ok": True,
            "summary": {
                "totalAttemptedQs": 0,
                "totalWrongEvents": 0,
                "activeMistakeCount": 0,
                "slowCount": 0,
                "resolvedCount": 0,
                "overallAccuracy": 0.0,
                "weakestTopic": None,
                "strongestTopic": None,
            },
            "subjects": [],
            "topics": [],
            "mistakes": [],
        }

    unique_qids = sorted({str(r.get("quiz_id") or "") for r in att_rows if r.get("quiz_id") and r.get("quiz_id") != "saved-custom"})
    man_results = await asyncio.gather(*[resolve_manifest(q, user_id=user.id) for q in unique_qids])
    manifests: dict[str, tuple[dict[str, Any], str | None]] = {}
    needed_packs: set[str] = set()
    for qid, (man, sec_flt) in zip(unique_qids, man_results):
        if man:
            manifests[qid] = (man, sec_flt)
            for pk in man.get("pack_keys") or []:
                needed_packs.add(str(pk))

    pack_list = sorted(needed_packs)
    packs_data: dict[str, dict[str, Any]] = {}
    if pack_list:
        fetched = await asyncio.gather(
            *[b2_storage.get_json("private", pk) for pk in pack_list],
            return_exceptions=True,
        )
        for _pk, data in zip(pack_list, fetched):
            if isinstance(data, dict):
                packs_data.update(data)

    # Aggregate per-topic & per-subject mastery + unique mistakes ledger
    topic_stats: dict[tuple[str, str], dict[str, Any]] = {}
    subject_stats: dict[str, dict[str, Any]] = {}
    mistake_ledger: dict[str, dict[str, Any]] = {}

    total_attempted_qs = 0
    total_right_qs = 0
    total_wrong_events = 0

    for row in att_rows:
        qid = str(row.get("quiz_id") or "")
        if qid not in manifests:
            continue
        man, sec_flt = manifests[qid]
        meta = man.get("meta") or {}
        quiz_title = str(meta.get("title") or qid)
        ak = str(row.get("attempts_key") or meta.get("attemptsKey") or "default").lower()
        stream = str(row.get("response_stream") or "")
        tokens = stream.split("|") if stream else []
        if not tokens:
            continue

        slots = _ordered_slots(man, sec_flt, row.get("sections"), len(tokens))
        row_ts = _parse_ts(row.get("created_at"))
        row_iso = str(row.get("created_at") or "")

        for idx, (sec_name, lid, quid) in enumerate(slots):
            if idx >= len(tokens):
                break
            tok = tokens[idx]
            parts = tok.split(":")
            ans = parts[0] if parts else "0"
            try:
                t_sec = max(0, int(parts[1])) if len(parts) >= 2 and parts[1] else 0
            except ValueError:
                t_sec = 0

            q_obj = packs_data.get(quid)
            if not isinstance(q_obj, dict):
                continue
            real_ans = str(q_obj.get("answer") or "")
            raw_topic = str(q_obj.get("topic") or sec_name or "General").strip()
            subject = _normalize_subject(q_obj.get("subject"), raw_topic, ak, qid)

            ts_rec = topic_stats.setdefault(
                (subject, raw_topic),
                {
                    "subject": subject,
                    "topic": raw_topic,
                    "right": 0,
                    "wrong": 0,
                    "skipped": 0,
                    "timeSum": 0,
                    "timeCount": 0,
                    "slowCount": 0,
                    "activeMistakes": 0,
                },
            )
            ss_rec = subject_stats.setdefault(
                subject,
                {"subject": subject, "right": 0, "wrong": 0, "attempted": 0, "activeMistakes": 0},
            )

            is_slow = t_sec >= TIME_SINK_SEC
            if t_sec > 0:
                ts_rec["timeSum"] += t_sec
                ts_rec["timeCount"] += 1

            if not ans or ans == "0":
                ts_rec["skipped"] += 1
                continue

            total_attempted_qs += 1
            ss_rec["attempted"] += 1
            is_right = ans == real_ans

            if is_right:
                total_right_qs += 1
                ts_rec["right"] += 1
                ss_rec["right"] += 1
                if is_slow:
                    ts_rec["slowCount"] += 1
                # If answered right in a newer attempt, mark existing mistake auto-resolved
                if quid in mistake_ledger:
                    mistake_ledger[quid]["lastRightTs"] = row_ts
                    if not mistake_ledger[quid]["timeSinkOnly"]:
                        mistake_ledger[quid]["autoResolved"] = True
                elif is_slow:
                    # Pure time-sink entry (answered right, but took >=45s)
                    mistake_ledger[quid] = {
                        "quid": quid,
                        "quizId": qid,
                        "quizTitle": quiz_title,
                        "lid": lid,
                        "subject": subject,
                        "topic": raw_topic,
                        "wrongCount": 0,
                        "myAns": ans,
                        "correctAns": real_ans,
                        "timeSec": t_sec,
                        "isTimeSink": True,
                        "timeSinkOnly": True,
                        "autoResolved": False,
                        "lastWrongTs": row_ts,
                        "lastRightTs": row_ts,
                        "lastAt": row_iso,
                    }
            else:
                total_wrong_events += 1
                ts_rec["wrong"] += 1
                ss_rec["wrong"] += 1
                if is_slow:
                    ts_rec["slowCount"] += 1

                cur_m = mistake_ledger.get(quid)
                if cur_m:
                    cur_m["quizId"] = qid
                    cur_m["quizTitle"] = quiz_title
                    cur_m["lid"] = lid
                    cur_m["wrongCount"] += 1
                    cur_m["myAns"] = ans
                    cur_m["correctAns"] = real_ans
                    cur_m["timeSec"] = max(cur_m["timeSec"], t_sec)
                    cur_m["isTimeSink"] = cur_m["isTimeSink"] or is_slow
                    cur_m["timeSinkOnly"] = False
                    cur_m["autoResolved"] = False
                    cur_m["lastWrongTs"] = row_ts
                    cur_m["lastAt"] = row_iso
                else:
                    mistake_ledger[quid] = {
                        "quid": quid,
                        "quizId": qid,
                        "quizTitle": quiz_title,
                        "lid": lid,
                        "subject": subject,
                        "topic": raw_topic,
                        "wrongCount": 1,
                        "myAns": ans,
                        "correctAns": real_ans,
                        "timeSec": t_sec,
                        "isTimeSink": is_slow,
                        "timeSinkOnly": False,
                        "autoResolved": False,
                        "lastWrongTs": row_ts,
                        "lastRightTs": 0.0,
                        "lastAt": row_iso,
                    }

    # Finalize resolved flags and per-topic active counts
    mistakes_out: list[dict[str, Any]] = []
    active_count = 0
    slow_count = 0
    resolved_count = 0

    for quid, m in mistake_ledger.items():
        manual_res_ts = resolved_map.get(quid, 0.0)
        is_resolved = bool(m["autoResolved"] or (manual_res_ts > 0 and manual_res_ts >= m["lastWrongTs"]))
        if is_resolved:
            resolved_count += 1
        elif not m["timeSinkOnly"]:
            active_count += 1
            tk = (m["subject"], m["topic"])
            if tk in topic_stats:
                topic_stats[tk]["activeMistakes"] += 1
            if m["subject"] in subject_stats:
                subject_stats[m["subject"]]["activeMistakes"] += 1

        if m["isTimeSink"] and not is_resolved:
            slow_count += 1

        mistakes_out.append(
            {
                "quid": m["quid"],
                "quizId": m["quizId"],
                "quizTitle": m["quizTitle"],
                "lid": m["lid"],
                "subject": m["subject"],
                "topic": m["topic"],
                "wrongCount": m["wrongCount"],
                "myAns": m["myAns"],
                "correctAns": m["correctAns"],
                "timeSec": m["timeSec"],
                "isTimeSink": m["isTimeSink"],
                "timeSinkOnly": m["timeSinkOnly"],
                "resolved": is_resolved,
                "lastAt": m["lastAt"],
            }
        )

    mistakes_out.sort(key=lambda x: (x["resolved"], -x["wrongCount"], -x["timeSec"], x["lastAt"]), reverse=False)
    # Sort active first, newest/highest wrongCount first
    mistakes_out.sort(key=lambda x: (1 if x["resolved"] else 0, -x["wrongCount"], -x["timeSec"]))

    # C1: revealing answers through a still-open practice attempt must apply the
    # same ranked-attempt lock that /quizzes/{id}/check applies (anti-farming #4).
    revealed_practice_quizzes = {m["quizId"] for m in mistake_ledger.values()} & practice_quiz_ids
    if revealed_practice_quizzes:
        await apply_practice_locks(user, revealed_practice_quizzes)

    topics_out: list[dict[str, Any]] = []
    for rec in topic_stats.values():
        att = rec["right"] + rec["wrong"]
        acc = round((rec["right"] / att) * 100.0, 1) if att > 0 else None
        avg_t = round(rec["timeSum"] / rec["timeCount"]) if rec["timeCount"] > 0 else 0
        topics_out.append(
            {
                "subject": rec["subject"],
                "topic": rec["topic"],
                "attempted": att,
                "right": rec["right"],
                "wrong": rec["wrong"],
                "skipped": rec["skipped"],
                "accuracy": acc,
                "avgTime": avg_t,
                "slowCount": rec["slowCount"],
                "activeMistakes": rec["activeMistakes"],
                "mastery": _mastery_level(acc, att),
            }
        )

    # Weakest topics (lowest accuracy, then most active mistakes) first
    topics_out.sort(key=lambda t: (t["accuracy"] if t["accuracy"] is not None else 999.0, -t["activeMistakes"], -t["attempted"]))

    subjects_out: list[dict[str, Any]] = []
    for s in subject_stats.values():
        acc = round((s["right"] / s["attempted"]) * 100.0, 1) if s["attempted"] > 0 else 0.0
        subjects_out.append({**s, "accuracy": acc})
    subjects_out.sort(key=lambda s: (s["activeMistakes"], s["attempted"]), reverse=True)

    tested_topics = [t for t in topics_out if t["attempted"] >= 3 and t["accuracy"] is not None]
    weakest = min(tested_topics, key=lambda t: (t["accuracy"], -t["attempted"]), default=(topics_out[0] if topics_out else None))
    strongest = max(tested_topics, key=lambda t: (t["accuracy"], t["attempted"]), default=None)

    overall_acc = round((total_right_qs / total_attempted_qs) * 100.0, 1) if total_attempted_qs > 0 else 0.0

    return {
        "ok": True,
        "summary": {
            "totalAttemptedQs": total_attempted_qs,
            "totalWrongEvents": total_wrong_events,
            "activeMistakeCount": active_count,
            "slowCount": slow_count,
            "resolvedCount": resolved_count,
            "overallAccuracy": overall_acc,
            "weakestTopic": weakest,
            "strongestTopic": strongest,
        },
        "subjects": subjects_out,
        "topics": topics_out,
        "mistakes": mistakes_out,
    }


@router.post("/questions")
async def hydrate_mistake_questions(body: HydrateMistakesReq, user: AuthUser = Depends(require_user)):
    items = body.items[:100]
    if not items:
        return {"ok": True, "questions": {}}

    # C1 gate: only hydrate questions from quizzes this user has actually
    # attempted — completed, or live practice (which can already reveal answers
    # via /check). Requests for never-attempted quizzes are dropped entirely.
    att_rows, _ = await db.select(
        "attempts",
        select="quiz_id,status,resume_state",
        filters={"user_id": db.eq_(user.id)},
        limit=2000,
    )
    _, practice_quiz_ids = _split_eligible_attempts(att_rows)
    allowed_qids = {str(r.get("quiz_id") or "") for r in att_rows if str(r.get("status") or "") == "completed"} | practice_quiz_ids
    items = [it for it in items if it.quizId in allowed_qids]
    if not items:
        return {"ok": True, "questions": {}}

    qids = sorted({it.quizId for it in items if it.quizId})
    man_res = await asyncio.gather(*[resolve_manifest(q, user_id=user.id) for q in qids])
    pack_keys: set[str] = set()
    manifests: dict[str, dict[str, Any]] = {}
    sections: dict[str, str | None] = {}
    for qid, (man, sec_flt) in zip(qids, man_res):
        if man:
            manifests[qid] = man
            sections[qid] = sec_flt
            for pk in man.get("pack_keys") or []:
                pack_keys.add(str(pk))

    pack_map: dict[str, dict[str, Any]] = {}
    if pack_keys:
        fetched = await asyncio.gather(
            *[b2_storage.get_json("private", pk) for pk in sorted(pack_keys)],
            return_exceptions=True,
        )
        for data in fetched:
            if isinstance(data, dict):
                pack_map.update(data)

    questions_out: dict[str, Any] = {}
    for it in items:
        q_raw = pack_map.get(it.quid)
        if not isinstance(q_raw, dict):
            continue
        # C1 gate: the quid must actually belong to the attempted quiz's manifest
        # (fail closed if the manifest could not be loaded).
        man = manifests.get(it.quizId)
        if not isinstance(man, dict) or it.quid not in manifest_quids(man, sections.get(it.quizId)):
            continue
        single_man = {
            "meta": {**(man.get("meta") or {}), "section_order": ["_s"]},
            "sections": {"_s": [[it.lid or it.quid, it.quid]]},
        }
        try:
            assembled = assemble_question_bank_v4(single_man, {it.quid: q_raw})
            q_list = assembled["sections"].get("_s") or []
            if q_list:
                questions_out[it.quid] = q_list[0]
        except Exception as exc:
            logger.warning("hydrate_mistake_questions failed for quid=%s: %s", it.quid, exc)

    # C1: pre-completion reveals through live practice attempts apply the
    # ranked-attempt lock, mirroring /quizzes/{id}/check.
    revealed_practice_quizzes = {it.quizId for it in items if it.quid in questions_out} & practice_quiz_ids
    if revealed_practice_quizzes:
        await apply_practice_locks(user, revealed_practice_quizzes)

    return {"ok": True, "questions": questions_out}


@router.post("/resolve")
async def resolve_mistakes(body: ResolveQuidsReq, user: AuthUser = Depends(require_user)):
    quids = [q.strip() for q in body.quids if q.strip()][:500]
    if not quids:
        return {"ok": True, "resolved": 0}
    now_iso = datetime.now(timezone.utc).isoformat()
    rows = [
        {"user_id": user.id, "quid": q, "status": "resolved", "resolved_at": now_iso}
        for q in quids
    ]
    await db.insert("mistake_resolutions", rows, upsert=True)
    return {"ok": True, "resolved": len(rows)}


@router.post("/unresolve")
async def unresolve_mistakes(body: ResolveQuidsReq, user: AuthUser = Depends(require_user)):
    quids = [q.strip() for q in body.quids if q.strip()][:500]
    if quids:
        await db.delete("mistake_resolutions", {"user_id": db.eq_(user.id), "quid": db.in_(quids)})
    return {"ok": True}
