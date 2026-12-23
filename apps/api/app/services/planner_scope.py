"""Scoped catalog lookup + scheduling for the mocks page "add to planner" flow.

The mocks page lets a user add a whole test-series folder (e.g. CGL Tier I) or
a single test series (e.g. 2023) to their planner. This module resolves that
catalog path against the real v2 catalog (lazy-loading `src` documents and
inheriting config/unit like the web hub-engine), builds the test-type counts
for the picker, and picks the next unscheduled entries for a schedule request.
"""
from __future__ import annotations

import asyncio
import re
import time
from datetime import date, timedelta
from typing import Any

from app.services import planner_catalog as pc
from app.services import planner_schedule

KINDS = ("full", "sectional", "chapter", "topic")
MAX_SCOPE_DOCS = 60
MAX_SCOPE_DEPTH = 16
MAX_SCOPE_ENTRIES = 10000
MAX_SCHEDULE_COUNT = 200
MAX_PER_DAY = 5
NEXT_LIMIT = 20
TYPE_LABELS = {"full": "Full mocks", "chapter": "Chapter-wise", "topic": "Topic-wise"}
SECTION_LABELS = {
    "REASONING": "Reasoning",
    "GK": "General Awareness",
    "GA": "General Awareness",
    "MATH": "Maths",
    "MATHS": "Maths",
    "ENGLISH": "English",
    "COMPUTER": "Computer",
    "HINDI": "Hindi",
    "SCIENCE": "Science",
}


class ScopeNotFound(LookupError):
    """The requested catalog path does not exist for this exam/board."""


async def fetch_doc(name: str) -> dict[str, Any] | None:
    return await pc.fetch_doc(name)


async def load_root_doc(exam: str, board: str) -> dict[str, Any] | None:
    """Load the exam root the same way the mocks page boots (board item src first)."""
    _key, doc = await pc.resolve_root_doc(exam, board)
    return doc


def _raw_children(raw: dict[str, Any]) -> list[dict[str, Any]]:
    kids = raw.get("children")
    if isinstance(kids, dict):
        return [{"id": k, **v} for k, v in kids.items() if isinstance(v, dict)]
    if isinstance(kids, list):
        return [c for c in kids if isinstance(c, dict)]
    return []


def _raw_lists(raw: dict[str, Any]) -> list[tuple[str, list[dict[str, Any]]]]:
    out: list[tuple[str, list[dict[str, Any]]]] = []
    lists = raw.get("lists")
    entries: list[tuple[str, Any]] = []
    if isinstance(lists, list):
        for i, entry in enumerate(lists):
            if isinstance(entry, dict):
                entries.append((str(entry.get("key") or entry.get("id") or f"list{i + 1}"), entry.get("items")))
    elif isinstance(lists, dict):
        for key, val in lists.items():
            entries.append((str(key), val.get("items") if isinstance(val, dict) else val))
    for key, items in entries:
        if isinstance(items, dict):
            items = [items]
        if isinstance(items, list):
            clean = [x for x in items if isinstance(x, dict)]
            if clean:
                out.append((key, clean))
    return out


def list_kind(key: str) -> str:
    """Map a list key to a mock kind, mirroring planner_catalog.collect_all."""
    lk = str(key or "").lower()
    if "full" in lk:
        return "full"
    if "section" in lk:
        return "sectional"
    return "chapter"


class ScopeNode:
    """One catalog node with inherited config/unit/pkg, like the web hub-engine."""

    def __init__(self, raw: dict[str, Any], parent: ScopeNode | None = None, board: str = "") -> None:
        self.raw = raw
        self.parent = parent
        self.board = str(board or (parent.board if parent else "") or "")
        self.id = str(raw.get("id") or "")
        # The exam root is never part of catalog paths (matches client pathIdsOf).
        self.path = ([] if parent is None else list(parent.path)) + (
            [self.id] if self.id and parent is not None else []
        )
        self.title = str(raw.get("title") or self.id)
        self.unit = str(raw.get("unit") or (parent.unit if parent else "") or "")
        self.view = str(raw.get("view") or "")
        self.src = str(raw.get("src") or "")
        self.attempts_key = str(
            raw.get("attemptsKey") or (parent.attempts_key if parent else "") or self.board
        )
        pkg_raw = raw.get("pkg")
        if pkg_raw in (None, ""):
            pkg_raw = parent.pkg if parent else ""
        self.pkg = str(pkg_raw or "")
        inherited_cfg = dict(parent.effective_cfg) if parent else {}
        own_cfg = raw.get("config") if isinstance(raw.get("config"), dict) else {}
        self.effective_cfg: dict[str, Any] = {**inherited_cfg, **own_cfg}
        self.lists = _raw_lists(raw)
        self.items = raw.get("items")
        self.children = [ScopeNode(child, parent=self) for child in _raw_children(raw)]
        self.loaded = not (
            self.src
            and not self.children
            and not self.lists
            and self.items in (None, [], {})
        )

    def child(self, seg: str) -> ScopeNode | None:
        want = str(seg or "").strip().lower()
        if not want:
            return None
        for child in self.children:
            if child.id.lower() == want or child.title.lower() == want:
                return child
        return None

    def merge_raw(self, raw: dict[str, Any]) -> None:
        """Merge a lazily loaded `src` document into this node (hub-engine semantics)."""
        if not self.title and raw.get("title"):
            self.title = str(raw["title"])
        if not self.unit and raw.get("unit"):
            self.unit = str(raw["unit"])
        if not self.view and raw.get("view"):
            self.view = str(raw["view"])
        if raw.get("attemptsKey"):
            self.attempts_key = str(raw["attemptsKey"])
        if not self.pkg and raw.get("pkg"):
            self.pkg = str(raw["pkg"])
        if isinstance(raw.get("config"), dict):
            self.effective_cfg = {**self.effective_cfg, **raw["config"]}
        existing_ids = {c.id for c in self.children if c.id}
        for child_raw in _raw_children(raw):
            cid = str(child_raw.get("id") or "")
            if cid and cid in existing_ids:
                continue
            self.children.append(ScopeNode(child_raw, parent=self))
            if cid:
                existing_ids.add(cid)
        self.lists.extend(_raw_lists(raw))
        if raw.get("items") is not None:
            self.items = raw["items"]

    async def ensure_loaded(self, budget: list[int]) -> None:
        if self.loaded or not self.src:
            self.loaded = True
            return
        self.loaded = True  # guard against cyclic src links
        if budget[0] <= 0:
            return
        budget[0] -= 1
        raw = await fetch_doc(self.src)
        if raw:
            self.merge_raw(raw)


async def load_subtree(node: ScopeNode, budget: list[int], depth: int = 0) -> None:
    """Expand a scope subtree level-by-level, fetching all `src` docs per level in parallel."""
    frontier: list[tuple[ScopeNode, int]] = [(node, depth)]
    while frontier:
        to_fetch: list[ScopeNode] = []
        next_level: list[tuple[ScopeNode, int]] = []
        for cur, cur_depth in frontier:
            if cur_depth > MAX_SCOPE_DEPTH:
                continue
            if not cur.loaded and cur.src:
                cur.loaded = True  # guard against cyclic src links
                if budget[0] > 0:
                    budget[0] -= 1
                    to_fetch.append(cur)
                else:
                    next_level.extend((c, cur_depth + 1) for c in cur.children)
            else:
                cur.loaded = True
                next_level.extend((c, cur_depth + 1) for c in cur.children)

        if to_fetch:
            depth_by_id = {id(cur): cur_depth for cur, cur_depth in frontier}
            fetched = await asyncio.gather(*(fetch_doc(cur.src) for cur in to_fetch))
            for cur, raw in zip(to_fetch, fetched):
                if raw:
                    cur.merge_raw(raw)
                d = depth_by_id.get(id(cur), depth)
                next_level.extend((c, d + 1) for c in cur.children)

        frontier = next_level


async def resolve_scope(exam: str, board: str, path_ids: list[str]) -> tuple[ScopeNode, list[int]]:
    """Resolve a catalog path (ids from the exam root, e.g. pyq-mock/tier1)."""
    root_raw = await load_root_doc(exam, board)
    if not root_raw:
        raise ScopeNotFound("Catalog not found for this exam")
    board_l = str(board or "").strip().lower() or "ssc"
    budget = [MAX_SCOPE_DOCS]
    root = ScopeNode(root_raw, parent=None, board=board_l)
    cur = root
    for seg in path_ids:
        child = cur.child(seg)
        if child is None:
            await cur.ensure_loaded(budget)
            child = cur.child(seg)
        if child is None:
            raise ScopeNotFound(f"Catalog path not found: {'/'.join(path_ids)}")
        cur = child
    return cur, budget


_SCOPE_CACHE: dict[tuple[str, str, tuple[str, ...]], tuple[float, ScopeNode]] = {}
_SCOPE_CACHE_TTL = 300.0
_SCOPE_CACHE_MAX = 32


async def load_scope(exam: str, board: str, path_ids: list[str]) -> ScopeNode:
    """Resolve a catalog path and load every `src` document under that scope.

    The resolved tree is cached in-process for a minute so repeated
    add-to-planner taps don't re-walk the whole catalog.
    """
    key = (str(exam).lower(), str(board).lower(), tuple(path_ids))
    now = time.monotonic()
    hit = _SCOPE_CACHE.get(key)
    if hit and now - hit[0] < _SCOPE_CACHE_TTL:
        return hit[1]
    scope, budget = await resolve_scope(exam, board, path_ids)
    await load_subtree(scope, budget)
    if len(_SCOPE_CACHE) >= _SCOPE_CACHE_MAX:
        oldest = min(_SCOPE_CACHE, key=lambda k: _SCOPE_CACHE[k][0])
        _SCOPE_CACHE.pop(oldest, None)
    _SCOPE_CACHE[key] = (now, scope)
    return scope


def build_tree_from_docs(
    root_raw: dict[str, Any], docs: dict[str, dict[str, Any]], board: str = ""
) -> ScopeNode:
    """Build a ScopeNode tree from an exam root doc, merging reachable `src` docs.

    Synchronous counterpart of `load_scope` for callers that already hold the
    loaded docs map (e.g. the planner's mock-options catalog builder).
    """
    root = ScopeNode(root_raw, parent=None, board=str(board or "ssc"))
    budget = [MAX_SCOPE_DOCS]

    def expand(node: ScopeNode, stack: set[str]) -> None:
        if node.src and budget[0] > 0:
            clean = pc.clean_doc_name(node.src)
            raw = docs.get(clean) if clean in docs else docs.get(node.src)
            if isinstance(raw, dict) and clean not in stack:
                stack.add(clean)
                budget[0] -= 1
                node.merge_raw(raw)
                node.loaded = True
                for child in list(node.children):
                    expand(child, stack)
                stack.discard(clean)
                return
        for child in list(node.children):
            expand(child, stack)

    expand(root, set())
    return root


def is_series_node(node: ScopeNode) -> bool:
    """A test series is a leaf node holding a non-empty full-mock list."""
    if node.children:
        return False
    return any(list_kind(key) == "full" and bool(items) for key, items in node.lists)


def _section_defs(node: ScopeNode) -> list[dict[str, Any]]:
    defs = node.effective_cfg.get("sections") or []
    if not isinstance(defs, list):
        return []
    return [s for s in defs if isinstance(s, dict)]


def _section_backend(sec: dict[str, Any]) -> str:
    return str(sec.get("backendName") or sec.get("id") or "").strip()


def _int(value: Any) -> int:
    try:
        return int(value or 0)
    except (TypeError, ValueError):
        return 0


def part_meta(node: ScopeNode, raw: dict[str, Any], i: int) -> dict[str, Any]:
    """Questions, time, marks and demo status of one part (mirrors hub-engine.ts)."""
    chain, cur = [], node
    while cur:
        chain.append(cur.raw.get("config") or {})
        cur = cur.parent
    cfg: dict[str, Any] = {}
    for c in reversed(chain):
        cfg.update(c)
    spec = raw["parts"][i]
    own = spec if isinstance(spec, dict) else {}
    part_qs = _int(cfg.get("partQs")) or 25
    qs = (_int(own.get("qs")) or part_qs) if own else _int(spec)
    minutes = max(1, int(qs * float(cfg.get("timePerQ") or 0.6) + 0.5))
    time = own.get("time") or (qs == part_qs and raw.get("timePerPart")) or f"{minutes} Min"
    meta = {"qs": qs, "time": time, "marks": _int(own.get("marks")) or int(qs * float(cfg.get("marksPerQ") or 2))}
    if not raw.get("manualType") and i < int(raw.get("freeParts", 2)):
        meta["type"] = "free"
    return meta


def drop_mixed(entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Leave out "All Mixed" folders, unless they are all that was asked for."""
    kept = [e for e in entries
            if str(e.get("catalogPath") or "").rsplit("/", 1)[-1] not in {"all-mixed", "all-topics"}]
    return kept or entries


def collect_entries(scope: ScopeNode) -> list[dict[str, Any]]:
    """All planner-catalog entries inside a scope subtree, in catalog order."""
    out: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()

    def add(e: dict[str, Any]) -> None:
        if len(out) >= MAX_SCOPE_ENTRIES:
            return
        qid = e["id"]
        if not pc.is_quiz_entry_id(qid):
            return
        key = (qid, str(e.get("section") or "").strip().lower())
        if key in seen:
            return
        seen.add(key)
        out.append(e)

    def walk(node: ScopeNode) -> None:
        if len(out) >= MAX_SCOPE_ENTRIES:
            return
        catalog_path = "/".join(node.path)
        node_pkg = str(node.pkg or "")
        full_items: list[dict[str, Any]] = []
        for key, items in node.lists:
            kind = list_kind(key)
            for raw in items:
                if kind == "full":
                    full_items.append(raw)
                add(pc.make_entry(raw, kind, node.attempts_key, node.board, catalog_path, pkg=node_pkg))
        if full_items:
            # Sectionals reuse the full-mock id with section=<backendName> and
            # inherit the node's config.sections (CGL Tier I/II sections).
            for sec in _section_defs(node):
                backend = _section_backend(sec)
                if not backend:
                    continue
                for raw in full_items:
                    if raw.get("no_sectional") or raw.get("sections") is False:
                        continue
                    fid = str(raw.get("id") or raw.get("linkStr") or "")
                    if not fid:
                        continue
                    sec_patch = {
                        "id": fid,
                        "title": f"{raw.get('title') or fid} — {sec.get('name') or backend}",
                    }
                    for metric in ("qs", "time", "marks"):
                        if sec.get(metric) not in (None, ""):
                            sec_patch[metric] = sec[metric]
                    add(pc.make_entry(
                        {**raw, **sec_patch},
                        "sectional", node.attempts_key, node.board, catalog_path,
                        section=backend, pkg=str(raw.get("pkg") or node_pkg),
                    ))
        if not node.children and node.items:
            raw_items = node.items if isinstance(node.items, list) else [node.items]
            in_topics = node.unit == "topics" or "all-topics" in node.path or "topics" in node.path
            kind = "topic" if in_topics else "chapter"
            for raw in raw_items:
                if not isinstance(raw, dict) or not raw.get("id"):
                    continue
                raw_pkg = str(raw.get("pkg") or node_pkg)
                parts = raw.get("parts")
                if isinstance(parts, list) and parts:
                    for i in range(len(parts)):
                        add(pc.make_entry(
                            {**raw, **part_meta(node, raw, i), "id": raw.get("commonId") or raw.get("baseId") or raw["id"]},
                            kind, node.attempts_key, node.board, catalog_path,
                            section=f"PART-{i + 1}", pkg=raw_pkg, run="practice",
                        ))
                else:
                    add(pc.make_entry(raw, kind, node.attempts_key, node.board, catalog_path,
                                      pkg=raw_pkg, run="practice"))
        for child in node.children:
            walk(child)

    walk(scope)
    return out


def existing_index(rows: list[dict[str, Any]] | None) -> tuple[set[str], set[tuple[str, str]]]:
    """Index existing planner items: full identity strings + (quiz_id, section) pairs.

    Catalog paths can differ between the AI generator (docs walked on their own)
    and the mocks page (path from the exam root), so pair matching keeps
    \"already in planner\" detection reliable across both entry points.
    """
    ids: set[str] = set()
    pairs: set[tuple[str, str]] = set()
    for r in rows or []:
        if not isinstance(r, dict):
            continue
        qid = str(r.get("quiz_id") or "")
        if not qid:
            continue
        sec = str(r.get("section") or "").strip().lower()
        ids.add(f"{qid}|{sec}|{r.get('catalog_path') or ''}")
        pairs.add((qid, sec))
    return ids, pairs


def is_scheduled(entry: dict[str, Any], existing: tuple[set[str], set[tuple[str, str]]] | None) -> bool:
    if not existing:
        return False
    ids, pairs = existing
    sec = str(entry.get("section") or "").strip().lower()
    # Already attempted (stored as "<id>" or "<id>-<section slug>")
    slug = "".join(sec.split())
    attempt_id = str(entry.get("id") or "") + (f"-{slug}" if slug else "")
    if ("@attempted", attempt_id.lower()) in pairs:
        return True
    if planner_schedule.identity(entry) in ids:
        return True
    return (str(entry.get("id") or ""), sec) in pairs


def available_entries(
    entries: list[dict[str, Any]],
    *,
    kind: str,
    section: str = "",
    existing: tuple[set[str], set[tuple[str, str]]] | None = None,
) -> list[dict[str, Any]]:
    """Unscheduled entries of the requested kind (and backend section for sectionals)."""
    want_sec = str(section or "").strip().lower()
    out: list[dict[str, Any]] = []
    for e in entries:
        if str(e.get("kind") or "") != kind:
            continue
        if kind == "sectional" and str(e.get("section") or "").strip().lower() != want_sec:
            continue
        if is_scheduled(e, existing):
            continue
        out.append(e)
    return out


def pick_entries(
    entries: list[dict[str, Any]],
    *,
    kind: str,
    section: str = "",
    existing: tuple[set[str], set[tuple[str, str]]] | None = None,
    count: int = 1,
) -> list[dict[str, Any]]:
    """Pick the first `count` unscheduled entries of the requested kind/section."""
    return available_entries(entries, kind=kind, section=section, existing=existing)[:max(0, int(count))]


def build_types(
    scope: ScopeNode,
    entries: list[dict[str, Any]],
    existing: tuple[set[str], set[tuple[str, str]]] | None = None,
) -> list[dict[str, Any]]:
    """Group entries into selectable test types with counts + next-up previews."""
    existing = existing or (set(), set())
    sec_defs = _section_defs(scope)
    sec_meta: dict[str, dict[str, Any]] = {}
    for sd in sec_defs:
        key = _section_backend(sd).upper()
        if key and key not in sec_meta:
            sec_meta[key] = sd

    groups: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for e in entries:
        kind = str(e.get("kind") or "full")
        section = str(e.get("section") or "").strip()
        key = ("sectional", section.upper()) if kind == "sectional" else (kind, "")
        groups.setdefault(key, []).append(e)

    ordered: list[tuple[str, str]] = []
    if ("full", "") in groups:
        ordered.append(("full", ""))
    for sd in sec_defs:
        backend = _section_backend(sd).upper()
        if backend and ("sectional", backend) in groups and ("sectional", backend) not in ordered:
            ordered.append(("sectional", backend))
    for key in sorted(k for k in groups if k[0] == "sectional" and k not in ordered):
        ordered.append(key)
    for kind in ("chapter", "topic"):
        if (kind, "") in groups:
            ordered.append((kind, ""))

    types: list[dict[str, Any]] = []
    for kind, section in ordered:
        rows = groups[(kind, section)]
        unscheduled = [r for r in rows if not is_scheduled(r, existing)]
        unlocked = sum(1 for r in rows if not r.get("locked"))
        if kind == "sectional":
            meta = sec_meta.get(section) or {}
            label = str(meta.get("name") or SECTION_LABELS.get(section) or section.title() or "Sectional")
            qs = _int(meta.get("qs") or rows[0].get("qs"))
            time = str(meta.get("time") or rows[0].get("time") or "")
            marks = _int(meta.get("marks") or rows[0].get("marks"))
            key = f"sectional:{section}"
            section_out = str(rows[0].get("section") or section)
        else:
            label = TYPE_LABELS.get(kind, kind.title())
            qs = _int(rows[0].get("qs"))
            time = str(rows[0].get("time") or "")
            marks = _int(rows[0].get("marks"))
            key = kind
            section_out = ""
        types.append({
            "key": key,
            "kind": kind,
            "section": section_out,
            "label": label,
            "count": len(rows),
            "unlocked": unlocked,
            "locked": len(rows) - unlocked,
            "available": len(unscheduled),
            "scheduled": len(rows) - len(unscheduled),
            "qs": qs,
            "time": time,
            "marks": marks,
            "next": [
                {"title": str(r.get("title") or "Mock"), "locked": bool(r.get("locked"))}
                for r in unscheduled[:NEXT_LIMIT]
            ],
        })
    return types


def scope_payload(
    scope: ScopeNode,
    *,
    exam: str,
    board: str,
    user: Any = None,
    existing: tuple[set[str], set[tuple[str, str]]] | None = None,
) -> dict[str, Any]:
    entries = collect_entries(scope)
    for entry in entries:
        entry["locked"] = not pc.entry_allowed(entry, user)
    unlocked = sum(1 for e in entries if not e.get("locked"))
    return {
        "scope": {
            "path": "/".join(scope.path),
            "title": scope.title,
            "parentTitle": scope.parent.title if scope.parent is not None else "",
            "exam": exam,
            "board": board,
            "isSeries": is_series_node(scope),
            "hasSeriesChildren": any(is_series_node(c) for c in scope.children),
            "mocks": len(entries),
            "unlocked": unlocked,
            "locked": len(entries) - unlocked,
        },
        "types": build_types(scope, entries, existing=existing),
    }


def schedule_dates(start: date, count: int, per_day: int = 1) -> list[str]:
    """Dates for `count` mocks starting at `start`, `per_day` per calendar day."""
    step = max(1, min(int(per_day or 1), MAX_PER_DAY))
    return [(start + timedelta(days=i // step)).isoformat() for i in range(max(0, int(count)))]


def parse_minutes(time_text: Any) -> int | None:
    """Parse catalog durations like '60 Min' into planner duration_min."""
    m = re.search(r"(\d+(?:\.\d+)?)\s*(min|mins|minute|minutes|hr|hrs|hour|hours)?", str(time_text or "").lower())
    if not m:
        return None
    n = float(m.group(1))
    unit = m.group(2) or ""
    minutes = n * 60 if unit.startswith(("hr", "hour")) else n
    return int(round(minutes)) or None


def prepare_entry(entry: dict[str, Any], run_mode: str = "cbt") -> dict[str, Any]:
    """Copy an entry with the requested run mode and its canonical test URL."""
    e = dict(entry)
    if str(e.get("kind") or "full") in ("chapter", "topic"):
        e["run"] = str(e.get("run") or "practice")
    else:
        e["run"] = str(run_mode or e.get("run") or "cbt")
    e["testUrl"] = pc.build_test_url(e)
    return e


def build_item_rows(
    *,
    plan_id: str,
    user_id: str,
    scheduled: list[tuple[str, dict[str, Any]]],
    run_mode: str = "cbt",
) -> list[dict[str, Any]]:
    """Build planner_items rows for (date, entry) pairs in schedule order."""
    rows: list[dict[str, Any]] = []
    for sched_date, entry in scheduled:
        e = prepare_entry(entry, run_mode)
        rows.append({
            "plan_id": plan_id,
            "user_id": user_id,
            "quiz_id": e["id"],
            "section": str(e.get("section") or ""),
            "title": str(e.get("title") or "Mock"),
            "test_url": str(e.get("testUrl") or ""),
            "scheduled_date": str(sched_date),
            "status": "todo",
            "priority": "medium",
            "source": "test",
            "mock_kind": str(e.get("kind") or "full"),
            "catalog_path": str(e.get("catalogPath") or ""),
            "duration_min": parse_minutes(e.get("time")),
        })
    return rows
