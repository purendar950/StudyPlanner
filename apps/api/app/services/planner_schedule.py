"""Pure mock scheduling helpers mirrored from apps/web/src/lib/mock-scheduler.ts."""
from __future__ import annotations

from datetime import date, timedelta
from urllib.parse import urlencode, urlparse, parse_qsl

KINDS = ("full", "sectional", "chapter", "topic")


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
