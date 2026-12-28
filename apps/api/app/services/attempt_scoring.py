import asyncio
from datetime import datetime, timedelta, timezone
import re
from typing import Any

from fastapi import HTTPException

from app.core.b2 import b2_storage
from app.core.logging_utils import get_logger
from app.core.security import AuthUser
from app.core.supabase_db import db
from app.services.overrides import load_overrides
from app.services.quiz_assembler import _fill_lang, parse_response_stream

IST = timezone(timedelta(hours=5, minutes=30))

logger = get_logger("scoring")


def safe_display_name(raw: str | None) -> str:
    s = str(raw or "").strip()
    if not s or "@" in s:
        return "Aspirant"
    return s[:60]


def num_out(val: float) -> int | float:
    r = round(val, 2)
    return int(r) if r == int(r) else r


def enforce_quiz_access(man: dict[str, Any], user: AuthUser) -> None:
    meta = man.get("meta") or {}
    live_from_raw = meta.get("live_from")
    if live_from_raw:
        try:
            live_from = datetime.fromisoformat(str(live_from_raw).replace("Z", "+00:00"))
            if live_from.tzinfo is None:
                # Admin-entered times without an offset are Indian Standard Time;
                # comparing a naive datetime with an aware one raises TypeError.
                live_from = live_from.replace(tzinfo=IST)
            if datetime.now(timezone.utc) < live_from:
                raise HTTPException(status_code=403, detail="This test is not live yet")
        except ValueError:
            pass

    if str(meta.get("type") or "").lower() == "paid":
        pkg_raw = meta.get("pkg")
        required_pkgs = (
            [str(pkg_raw)] if isinstance(pkg_raw, str) and pkg_raw
            else [str(p) for p in (pkg_raw or []) if p]
        )
        active = {str(p).lower() for p in user.active_pkgs}
        if "rrb" in active:
            active.add("railway")
        if "railway" in active:
            active.add("rrb")
        allowed = user.is_paid and (
            not required_pkgs
            or "all" in active
            or any(p.lower() in active for p in required_pkgs)
        )
        if not allowed:
            raise HTTPException(
                status_code=402,
                detail="Premium pass required",
                headers={"X-SP-Pkg": ",".join(required_pkgs)},
            )


def resolve_scored_sections(
    man: dict[str, Any],
    sec_filter: str | None,
    client_sections: dict[str, Any] | None,
) -> list[str]:
    meta = man.get("meta") or {}
    raw_sections = man.get("sections") or {}
    order = list(meta.get("section_order") or [])
    all_names = [n for n in order if n in raw_sections] + [n for n in raw_sections if n not in order]

    if sec_filter:
        matched = [n for n in all_names if n.lower() == sec_filter.lower()]
        if not matched:
            raise HTTPException(status_code=404, detail="Section not found in quiz")
        return matched

    name_by_lower = {n.lower(): n for n in all_names}
    groups: list[list[str]] = []
    raw_groups = meta.get("optional_groups")
    if isinstance(raw_groups, list) and len(raw_groups) > 0:
        for grp in raw_groups:
            if not isinstance(grp, list):
                continue
            cleaned = [name_by_lower[str(g).strip().lower()] for g in grp if str(g).strip().lower() in name_by_lower]
            if len(cleaned) > 1:
                groups.append(cleaned)
    else:
        raw_opt = str(meta.get("optional_subject") or "").strip()
        if raw_opt:
            parts = [
                name_by_lower[s.strip().lower()]
                for s in re.split(r"[/,|]+", raw_opt)
                if s.strip().lower() in name_by_lower
            ]
            if len(parts) > 1:
                groups.append(parts)

    if not groups:
        return all_names

    cli_lower = {str(k).lower() for k in (client_sections or {}).keys()}
    hidden: set[str] = set()
    for grp in groups:
        chosen = next((c for c in grp if c.lower() in cli_lower), grp[0])
        for c in grp:
            if c != chosen:
                hidden.add(c)
    return [n for n in all_names if n not in hidden]


async def load_question_bank_for_manifest(man: dict[str, Any], allow_missing: bool = False) -> dict[str, dict[str, Any]]:
    pack_keys = list(man.get("pack_keys") or [])
    question_bank: dict[str, dict[str, Any]] = {}
    if pack_keys:
        packs = await asyncio.gather(
            *[b2_storage.get_json("private", pk, ttl=21600) for pk in pack_keys],
            return_exceptions=allow_missing,
        )
        for pack_data in packs:
            if isinstance(pack_data, dict):
                question_bank.update(pack_data)

    try:
        ov_doc = await load_overrides(fresh=False)
        if isinstance(ov_doc, dict) and ov_doc:
            for sec_val in (man.get("sections") or {}).values():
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
    except Exception as exc:
        logger.warning("Failed applying question overrides during scoring: %s", exc)

    return question_bank


async def score_attempt_from_manifest(
    man: dict[str, Any],
    sec_filter: str | None,
    client_sections: dict[str, Any] | None,
    response_stream: str,
    client_time_taken: int | float | None,
    is_custom: bool = False,
) -> dict[str, Any]:
    meta = man.get("meta") or {}
    raw_sections = man.get("sections") or {}
    ordered_names = resolve_scored_sections(man, sec_filter, client_sections)
    question_bank = await load_question_bank_for_manifest(man, allow_missing=is_custom)
    parsed_tokens = parse_response_stream(response_stream)

    is_standalone_sec = bool(sec_filter) or len(ordered_names) <= 1
    qual_set = set() if is_standalone_sec else {str(s).lower() for s in (meta.get("qualifying_sections") or [])}
    cli_sec_by_lower = {str(k).lower(): v for k, v in (client_sections or {}).items() if isinstance(v, dict)}

    total_correct = 0
    total_wrong = 0
    total_marks = 0.0
    max_total_marks = 0.0
    sum_token_time = 0
    sectional_data: dict[str, dict[str, Any]] = {}
    q_details: dict[str, dict[str, Any]] = {}
    solutions: dict[str, dict[str, Any]] = {}

    topic_counts: dict[str, dict[str, int]] = {}
    tok_idx = 0
    for s_name in ordered_names:
        sec_val = raw_sections.get(s_name)
        items = sec_val if isinstance(sec_val, list) else (sec_val or {}).get("questions", [])
        s_cor = 0
        s_wr = 0
        s_score = 0.0
        s_max = 0.0
        s_tok_time = 0
        counted_items = 0

        for entry in items:
            if not isinstance(entry, (list, tuple)) or len(entry) < 2:
                continue
            lid, quid = str(entry[0]), str(entry[1])
            raw_q = question_bank.get(quid)
            if not raw_q and is_custom:
                continue
            if not raw_q:
                raise HTTPException(status_code=503, detail=f"Question {quid} missing from question bank")

            counted_items += 1
            q_body = dict(raw_q)
            c_score = entry[2] if len(entry) >= 3 and entry[2] is not None else meta.get("correct_score", 2)
            n_score = entry[3] if len(entry) >= 4 and entry[3] is not None else meta.get("negative_score", 0.5)
            q_body["correct_score"] = c_score
            q_body["negative_score"] = n_score
            if len(entry) >= 5 and isinstance(entry[4], dict):
                for k, v in entry[4].items():
                    if v is None:
                        q_body.pop(k, None)
                    else:
                        q_body[k] = v

            cor = float(q_body.get("correct_score") if q_body.get("correct_score") is not None else 2)
            neg = float(q_body.get("negative_score") if q_body.get("negative_score") is not None else 0.5)
            ans_key = str(q_body.get("answer") or "").strip()

            ans, q_sec, _ = parsed_tokens[tok_idx] if tok_idx < len(parsed_tokens) else ("0", 0, False)
            tok_idx += 1
            q_sec = max(0, min(1800, int(q_sec or 0)))
            s_tok_time += q_sec
            sum_token_time += q_sec

            ans = str(ans or "0").strip()
            s_max += cor
            if ans and ans != "0":
                if ans_key and ans == ans_key:
                    s_cor += 1
                    s_score += cor
                    outcome = "right"
                else:
                    s_wr += 1
                    is_third = abs(neg - cor / 3.0) < 0.01
                    s_score -= (cor / 3.0) if is_third else neg
                    outcome = "wrong"
            else:
                ans = "0"
                outcome = "skip"

            # Collect only topic totals while the authoritative answers and
            # overrides are already in memory. Never expose these on leaderboards.
            topic = q_body.get("topic")
            if isinstance(topic, dict):
                topic = topic.get("en") or topic.get("hi")
            if isinstance(topic, str) and s_name.lower() not in qual_set:
                label = " ".join(topic.split())[:80]
                if label and label.casefold() not in {"general", "unknown", "n/a"}:
                    counts = topic_counts.setdefault(label, {"right": 0, "wrong": 0, "skipped": 0})
                    counts["skipped" if outcome == "skip" else outcome] += 1

            q_details[lid] = {"outcome": outcome, "ans": ans, "time": q_sec}
            solutions[lid] = {
                "answer": ans_key,
                "solution_text": _fill_lang(q_body.get("solution_text")),
                "solution_image": q_body.get("solution_image") or "",
                "solution_video": q_body.get("solution_video") or "",
            }

        cli_sec = cli_sec_by_lower.get(s_name.lower())
        sec_time = s_tok_time
        if isinstance(cli_sec, dict) and cli_sec.get("timeTaken") is not None:
            try:
                sec_time = max(s_tok_time, min(86400, int(cli_sec.get("timeTaken") or 0)))
            except Exception:
                sec_time = s_tok_time

        s_score_r = round(s_score, 2)
        sectional_data[s_name] = {
            "score": s_score_r,
            "total": num_out(s_max),
            "correct": s_cor,
            "wrong": s_wr,
            "unattempted": counted_items - (s_cor + s_wr),
            "timeTaken": sec_time,
        }

        if s_name.lower() not in qual_set:
            total_correct += s_cor
            total_wrong += s_wr
            total_marks += s_score
            max_total_marks += s_max

    try:
        raw_tt = max(0, min(86400, int(client_time_taken or 0)))
    except Exception:
        raw_tt = 0
    time_taken = min(86400, max(sum_token_time, raw_tt))

    return {
        "score": round(total_marks, 2),
        "totalMarks": num_out(max_total_marks),
        "correct": total_correct,
        "wrong": total_wrong,
        "timeTaken": time_taken,
        "sections": sectional_data,
        "topicCounts": topic_counts,
        "qDetails": q_details,
        "solutions": solutions,
    }


def calc_percentile(rank: int, total: int) -> str:
    if total <= 0 or rank <= 0:
        return "0.00"
    if total == 1:
        return "100.00"
    return f"{(max(0, total - rank) / (total - 1) * 100):.2f}"


async def compute_rank_and_toppers(
    quiz_id: str,
    score: float,
    time_taken: int,
    full_marks: float = 0,
    at_no: int = 1,
    user_id: str | None = None,
) -> dict[str, Any]:
    first_only_filter = {"quiz_id": db.eq_(quiz_id), "status": "eq.completed", "at_no": "eq.1"}
    (
        (_, total_count),
        (_, higher_score_count),
        (_, tie_faster_count),
        (top_rows, _),
        (all_rows, _),
        (q_stats_rows, _),
    ) = await asyncio.gather(
        db.select("attempts", select="id", filters=first_only_filter, limit=1, count_exact=True),
        db.select("attempts", select="id", filters={**first_only_filter, "score": f"gt.{score}"}, limit=1, count_exact=True),
        db.select(
            "attempts",
            select="id",
            filters={**first_only_filter, "score": f"eq.{score}", "time_taken": f"lt.{time_taken}"},
            limit=1,
            count_exact=True,
        ),
        db.select(
            "attempts",
            select="username,score,time_taken,correct,wrong,sections",
            filters=first_only_filter,
            order="score.desc,time_taken.asc",
            limit=10,
        ),
        db.select("attempts", select="user_id,score,time_taken,correct,wrong", filters=first_only_filter, limit=2000),
        db.select(
            "question_stats",
            select="local_id,correct_count,wrong_count,skip_count,opt1_count,opt2_count,opt3_count,opt4_count,total_time_sec,timed_count",
            filters={"quiz_id": db.eq_(quiz_id)},
        ),
    )

    total = total_count or 0
    is_first_attempt = int(at_no or 1) == 1
    standing_rank = (higher_score_count or 0) + (tie_faster_count or 0) + 1 if total > 0 else 0
    standing_pct = calc_percentile(standing_rank, total)
    rank = standing_rank if is_first_attempt else 0
    percentile = standing_pct if is_first_attempt else "0.00"

    toppers = [
        {
            "name": safe_display_name(r.get("username")),
            "score": float(r.get("score") or 0),
            "timeTaken": int(r.get("time_taken") or 0),
            "correct": int(r.get("correct") or 0),
            "wrong": int(r.get("wrong") or 0),
            "sections": r.get("sections") or {},
        }
        for r in top_rows
    ]

    threshold = full_marks * 0.25 if full_marks > 0 else float("-inf")
    serious_scores = [float(r["score"]) for r in all_rows if r.get("score") is not None and float(r["score"]) > threshold]
    if not serious_scores and all_rows:
        serious_scores = [float(r["score"]) for r in all_rows if r.get("score") is not None]
    avg_score = round(sum(serious_scores) / len(serious_scores), 2) if serious_scores else None

    times = [int(r.get("time_taken") or 0) for r in all_rows if int(r.get("time_taken") or 0) > 0]
    avg_time = round(sum(times) / len(times)) if times else None

    accs = []
    for r in all_rows:
        c = int(r.get("correct") or 0)
        w = int(r.get("wrong") or 0)
        if c + w > 0:
            accs.append(c / (c + w) * 100.0)
    avg_acc = round(sum(accs) / len(accs), 1) if accs else None

    buckets: list[dict[str, Any]] = []
    if full_marks > 0 and all_rows:
        labels = ["0–20%", "20–40%", "40–60%", "60–80%", "80–100%"]
        counts = [0, 0, 0, 0, 0]
        for r in all_rows:
            pct = max(0.0, min(100.0, float(r.get("score") or 0) / full_marks * 100.0))
            b_idx = min(4, int(pct // 20))
            counts[b_idx] += 1
        buckets = [{"label": lbl, "count": cnt} for lbl, cnt in zip(labels, counts)]

    question_stats = {
        r["local_id"]: {
            "correct": int(r.get("correct_count") or 0),
            "wrong": int(r.get("wrong_count") or 0),
            "skip": int(r.get("skip_count") or 0),
            "opt1": int(r.get("opt1_count") or 0),
            "opt2": int(r.get("opt2_count") or 0),
            "opt3": int(r.get("opt3_count") or 0),
            "opt4": int(r.get("opt4_count") or 0),
            "avgTime": (
                round(int(r.get("total_time_sec") or 0) / int(r.get("timed_count") or 1))
                if int(r.get("timed_count") or 0) > 0
                else None
            ),
        }
        for r in q_stats_rows
    }

    score_pool = sorted(
        [round(float(r["score"]), 2) for r in all_rows if r.get("score") is not None],
        reverse=True,
    )

    state_name: str | None = None
    state_rank: int | None = None
    state_projected_rank: int | None = None
    state_total: int | None = None
    state_percentile: str | None = None

    if user_id and all_rows:
        try:
            u_prof, _ = await db.select(
                "profiles",
                select="state",
                filters={"id": db.eq_(user_id)},
                limit=1,
            )
            raw_state = str((u_prof[0].get("state") if u_prof else "") or "").strip()
            if raw_state:
                state_name = raw_state
                st_profiles, _ = await db.select(
                    "profiles",
                    select="id",
                    filters={"state": db.eq_(raw_state)},
                    limit=5000,
                )
                state_uids = {str(p.get("id") or "") for p in st_profiles if p.get("id")}
                state_uids.add(str(user_id))
                st_rows = [r for r in all_rows if str(r.get("user_id") or "") in state_uids]
                if st_rows:
                    st_tot = len(st_rows)
                    st_higher = sum(
                        1
                        for r in st_rows
                        if float(r.get("score") or 0) > float(score)
                        or (float(r.get("score") or 0) == float(score) and int(r.get("time_taken") or 0) < int(time_taken or 0))
                    )
                    st_standing = st_higher + 1
                    state_total = st_tot
                    state_projected_rank = st_standing
                    state_rank = st_standing if is_first_attempt else 0
                    state_percentile = calc_percentile(st_standing, st_tot) if is_first_attempt else "0.00"
        except Exception as exc:
            logger.debug("State leaderboard lookup skipped for user=%s: %s", user_id, exc)

    return {
        "rank": rank,
        "percentile": percentile,
        "isFirstAttempt": is_first_attempt,
        "projectedRank": standing_rank,
        "projectedPercentile": standing_pct,
        "total": total,
        "stateName": state_name,
        "stateRank": state_rank,
        "stateProjectedRank": state_projected_rank,
        "stateTotal": state_total,
        "statePercentile": state_percentile,
        "avgScore": avg_score,
        "avgTime": avg_time,
        "avgAcc": avg_acc,
        "topperScore": toppers[0]["score"] if toppers else float(score),
        "buckets": buckets,
        "scorePool": score_pool,
        "toppers": toppers,
        "questionStats": question_stats,
    }
