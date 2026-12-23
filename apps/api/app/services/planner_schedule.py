"""Pure mock scheduling helpers mirrored from apps/web/src/lib/mock-scheduler.ts."""
from __future__ import annotations

import re
from datetime import date, datetime, timedelta, timezone
from urllib.parse import urlencode, urlparse, parse_qsl

KINDS = ("full", "sectional", "chapter", "topic")
IST = timezone(timedelta(hours=5, minutes=30))


def today_ist() -> date:
    """Students are in India; the server clock is not necessarily."""
    return datetime.now(IST).date()


def validate_generate_request(start: str, target: str, days: list[int], mix: dict) -> None:
    """Raise ValueError on any invalid generation input."""
    if date.fromisoformat(target) < date.fromisoformat(start):
        raise ValueError("targetDate must be on or after startDate")
    if not any(int(mix.get(k, 0)) > 0 for k in KINDS):
        raise ValueError("at least one daily mock count must be positive")
    for k in KINDS:
        n = int(mix.get(k, 0))
        if n < 0 or n > 10:
            raise ValueError(f"mix.{k} must be between 0 and 10")
    if any(d < 0 or d > 6 for d in days):
        raise ValueError("daysOfWeek entries must be 0..6")


def with_pi(test_url: str, item_id: str) -> str:
    """Append the planner-item id to a canonical test URL."""
    parts = urlparse(test_url)
    q = dict(parse_qsl(parts.query, keep_blank_values=True))
    q["pi"] = item_id
    return f"{parts.path}?{urlencode(q)}"


def identity(entry: dict) -> str:
    return f"{entry.get('id', '')}|{str(entry.get('section', '')).lower()}|{entry.get('catalogPath', '')}"


def identity_from_row(row: dict) -> str:
    """Identity for a stored planner_items row (snake_case DB fields)."""
    return f"{row.get('quiz_id', '')}|{str(row.get('section') or '').lower()}|{row.get('catalog_path', '')}"


def pair_key(entry: dict) -> tuple[str, str]:
    """Path-independent (quiz_id, section) key matching planner_scope deduplication."""
    return (str(entry.get("id") or ""), str(entry.get("section") or "").strip().lower())


def _pairs_from_identities(existing: list[str] | set[str]) -> set[tuple[str, str]]:
    pairs: set[tuple[str, str]] = set()
    for ident in existing or ():
        parts = str(ident).split("|", 2)
        if parts[0]:
            sec = parts[1].strip().lower() if len(parts) > 1 else ""
            pairs.add((parts[0], sec))
    return pairs


def distribute(start: str, target: str, days: list[int], mix: dict, pool: list[dict], existing: list[str]) -> list[dict]:
    """Distribute daily mock mix over eligible dates (same rules as the TS lib)."""
    validate_generate_request(start, target, days, mix)
    used = set(existing)
    used_pairs = _pairs_from_identities(existing)
    by_kind = {k: [e for e in pool if e.get("kind") == k] for k in KINDS}
    out: list[dict] = []
    d = date.fromisoformat(start)
    end = date.fromisoformat(target)
    while d <= end:
        if (d.weekday() + 1) % 7 in days:  # convert Python Mon=0 -> JS getDay() Sun=0
            for k in KINDS:
                for _ in range(int(mix.get(k, 0))):
                    nxt = next(
                        (
                            e
                            for e in by_kind[k]
                            if identity(e) not in used and pair_key(e) not in used_pairs
                        ),
                        None,
                    )
                    if nxt is None:
                        break
                    used.add(identity(nxt))
                    used_pairs.add(pair_key(nxt))
                    out.append({"date": d.isoformat(), "entry": nxt})
        d += timedelta(days=1)
    return out


def assign_video_dates(
    videos: list[dict],
    start_date: date,
    target_date: date | None = None,
    videos_per_day: int = 1,
) -> list[tuple[dict, str]]:
    """Assign YYYY-MM-DD dates chronologically to videos.

    When target_date >= start_date, balances total lecture duration evenly across the
    available days so a long one-shot lecture isn't crammed alongside short lectures.
    Otherwise falls back to fixed videos_per_day pacing.
    """
    if not videos:
        return []
    per_day = max(1, int(videos_per_day or 1))
    if target_date is None or target_date < start_date:
        return [
            (v, (start_date + timedelta(days=i // per_day)).isoformat())
            for i, v in enumerate(videos)
        ]

    span_days = (target_date - start_date).days + 1
    if span_days <= 1 or len(videos) == 1:
        return [(v, start_date.isoformat()) for v in videos]

    durations = [max(5, round(int(v.get("duration_sec") or 0) / 60) or 45) for v in videos]
    total_min = sum(durations)
    day_target_min = max(15.0, total_min / span_days)

    out: list[tuple[dict, str]] = []
    day_idx = 0
    day_used = 0.0
    n = len(videos)

    for i, (v, dur_min) in enumerate(zip(videos, durations)):
        remaining_vids = n - i
        remaining_days = span_days - day_idx
        if (
            day_used > 0
            and day_idx < span_days - 1
            and (
                (day_used + dur_min > day_target_min * 1.15)
                or (remaining_vids <= remaining_days)
            )
        ):
            day_idx += 1
            day_used = 0.0
        out.append((v, (start_date + timedelta(days=day_idx)).isoformat()))
        day_used += dur_min
    return out


def plan_overdue_reschedule(
    rows: list[dict],
    start_date: date,
    per_day: int = 3,
) -> list[tuple[str, str]]:
    """Compute (item_id, new_scheduled_date) shifts for overdue todo/in_progress items.

    Preserves original chronological order and respects existing daily task load up to per_day.
    """
    cap = max(1, min(15, int(per_day or 3)))
    start_iso = start_date.isoformat()

    overdue: list[dict] = []
    daily_load: dict[str, int] = {}

    for r in rows or []:
        st = str(r.get("status") or "todo")
        if st == "done":
            continue
        sd = str(r.get("scheduled_date") or "")[:10]
        if not sd:
            continue
        if sd < start_iso:
            if r.get("id"):
                overdue.append(r)
        else:
            daily_load[sd] = daily_load.get(sd, 0) + 1

    if not overdue:
        return []

    overdue.sort(key=lambda r: (str(r.get("scheduled_date") or ""), str(r.get("created_at") or ""), str(r.get("id") or "")))

    moves: list[tuple[str, str]] = []
    cur = start_date
    for r in overdue:
        cur_iso = cur.isoformat()
        # Advance to the next day with remaining capacity (guard against huge loops)
        hops = 0
        while daily_load.get(cur_iso, 0) >= cap and hops < 365:
            cur += timedelta(days=1)
            cur_iso = cur.isoformat()
            hops += 1
        moves.append((str(r["id"]), cur_iso))
        daily_load[cur_iso] = daily_load.get(cur_iso, 0) + 1
    return moves


def assign_selected_dates(
    count: int,
    start_date: date,
    per_day: int = 1,
    days_of_week: list[int] | None = None,
    same_day: bool = False,
) -> list[str]:
    """Assign YYYY-MM-DD dates for manually selected mocks."""
    if count <= 0:
        return []
    if same_day:
        return [start_date.isoformat()] * count
    cap = max(1, min(10, int(per_day or 1)))
    allowed = {int(d) for d in (days_of_week or [0, 1, 2, 3, 4, 5, 6]) if 0 <= int(d) <= 6}
    if not allowed:
        allowed = {0, 1, 2, 3, 4, 5, 6}
    out: list[str] = []
    cur = start_date
    used_today = 0
    hops = 0
    while len(out) < count and hops < 730:
        if (cur.weekday() + 1) % 7 in allowed:  # Python Mon=0 -> JS Sun=0
            out.append(cur.isoformat())
            used_today += 1
            if used_today >= cap:
                cur += timedelta(days=1)
                used_today = 0
        else:
            cur += timedelta(days=1)
            used_today = 0
        hops += 1
    while len(out) < count:
        out.append(start_date.isoformat())
    return out


def series_key(row: dict) -> str:
    """Items sharing a key form one course or mock series. Own tasks have none."""
    qid = str(row.get("quiz_id") or "")
    if qid.startswith("yt:"):
        return qid.rsplit(":", 1)[0]
    if not qid or qid.startswith("custom:"):
        return ""
    ak = dict(parse_qsl(urlparse(str(row.get("test_url") or "")).query)).get("ak", "")
    # PART-n are pieces of one topic; only sectionals use section as a separate series
    section = str(row.get("section") or "").lower() if row.get("mock_kind") == "sectional" else ""
    return f"{ak}|{row.get('mock_kind')}|{section}|{row.get('catalog_path') or ''}"


def plan_pull_forward(done: dict, rows: list[dict], position: dict[str, int]) -> list[dict]:
    """Each later unstarted item takes the date slot of the one before it."""
    key = series_key(done)
    if not key:
        return []

    def rank(r: dict) -> tuple:
        video = str(r.get("quiz_id") or "").rsplit(":", 1)[-1]
        return (str(r.get("scheduled_date"))[:10], position.get(video, 0),
                str(r.get("created_at") or ""),
                [int(t) if t.isdigit() else t for t in re.split(r"(\d+)", str(r.get("title") or ""))])

    later = sorted(
        (r for r in rows if r["id"] != done["id"] and series_key(r) == key
         and str(r.get("status") or "todo") == "todo" and rank(r) > rank(done)),
        key=rank,
    )
    slot = str(done["scheduled_date"])[:10]
    moves = []
    for r in later:
        day = str(r["scheduled_date"])[:10]
        if day != slot:
            moves.append({"id": str(r["id"]), "from": day, "to": slot})
        slot = day
    return moves


def schedule_by_topic(start: date, entries: list[dict], per_day: int) -> list[str]:
    """One topic per day; a topic bigger than per_day continues on the next day."""
    day, used, topic, out = start, 0, None, []
    for e in entries:
        key = e.get("catalogPath")
        if out and (key != topic or used >= max(1, per_day)):
            day, used = day + timedelta(days=1), 0
        topic, used = key, used + 1
        out.append(day.isoformat())
    return out
