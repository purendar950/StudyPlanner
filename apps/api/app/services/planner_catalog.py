"""Catalog builder for the planner's four mock kinds.

Walks the real v2 catalog: lists are nested under children, subject/topic trees
live behind `src` links, and `unit` is inherited from ancestors. Produces
MockCatalogEntry dicts whose testUrl matches the app's launchTest contract.
"""
from __future__ import annotations

import asyncio

from collections.abc import Iterator
from typing import Any
from urllib.parse import urlencode

from app.core.b2 import b2_storage  # noqa: F401  (shared singleton; kept as a patch target)
from app.core.static_catalog import get_public_json


def entry_allowed(entry: dict[str, Any], user: Any = None) -> bool:
    """Entitlement check: a paid mock is locked unless the user has its pass."""
    if not entry.get("isPaid"):
        return not bool(entry.get("comingSoon"))
    if user is None:
        return False
    pkg = str(entry.get("pkg", "")).lower()
    passes = {str(p).lower() for p in (getattr(user, "active_pkgs", None) or set())}
    if getattr(user, "is_paid", False) or (pkg and pkg in passes):
        return not bool(entry.get("comingSoon"))
    return False


def build_test_url(e: dict[str, Any]) -> str:
    """Exact param order from launchTest (MocksHubClient.tsx:609-653)."""
    params: list[tuple[str, str]] = [
        ("id", str(e.get("id", ""))),
        ("ak", str(e.get("attemptsKey", ""))),
        ("b", str(e.get("board", ""))),
        ("run", str(e.get("run", "cbt"))),
    ]
    if e.get("section"):
        params.append(("section", str(e["section"])))
    if e.get("catalogPath"):
        params.append(("p", str(e["catalogPath"])))
    return "/test?" + urlencode(params)


def make_entry(raw: dict[str, Any], kind: str, ak: str, board: str, catalog_path: str = "",
               section: str = "", pkg: str = "", run: str = "cbt") -> dict[str, Any]:
    paid = str(raw.get("type") or "").lower() == "paid"  # matches catalog-server.ts:344
    e = {
        "id": str(raw.get("id") or raw.get("linkStr") or raw.get("commonId") or raw.get("baseId") or ""),
        "title": str(raw.get("title") or "Untitled Mock"),
        "kind": kind,
        "exam": str(board),
        "board": str(board),
        "attemptsKey": str(ak),
        "section": str(section or raw.get("section") or ""),
        "catalogPath": catalog_path,
        "run": run,
        "pkg": str(raw.get("pkg") or pkg),
        "qs": int(raw.get("qs") or 0),
        "time": str(raw.get("time") or ""),
        "marks": int(raw.get("marks") or 0),
        "isPaid": paid,
        "locked": False,
    }
    e["locked"] = not entry_allowed(e)
    e["testUrl"] = build_test_url(e)
    return e


def walk_nodes(node: dict[str, Any], inherited_unit: str = "", path: list[str] | None = None) -> Iterator[tuple[dict[str, Any], str, list[str]]]:
    """Yield (node, effective unit, p-path) for every node, inheriting unit/view."""
    here = list(path or [])
    nid = str(node.get("id") or "")
    if nid:
        here.append(nid)
    unit = str(node.get("unit") or inherited_unit)
    yield node, unit, here
    children = node.get("children") or []
    items = children.values() if isinstance(children, dict) else children
    for child in items:
        if isinstance(child, dict):
            yield from walk_nodes(child, unit, here)


def src_refs(node: dict[str, Any]) -> Iterator[str]:
    for n, _unit, _path in walk_nodes(node):
        src = n.get("src")
        if isinstance(src, str) and src.endswith(".json") and "/" not in src:
            yield src


def _sectional_entries(raw_full_items: list[dict[str, Any]], sec_defs: list[dict[str, Any]],
                       ak: str, board: str) -> list[dict[str, Any]]:
    """Sectionals use the real full-mock id with section=BACKENDNAME (catalog-server.ts:376-398)."""
    out: list[dict[str, Any]] = []
    for sec in sec_defs:
        backend = str(sec.get("backendName") or "")
        if not backend:
            continue
        for raw in raw_full_items:
            fid = str(raw.get("id") or raw.get("linkStr") or "")
            if not fid:
                continue
            out.append(make_entry(
                {**raw, "id": fid, "title": f"{raw.get('title', fid)} — {sec.get('name', backend)}"},
                "sectional", ak, board, section=backend, pkg=str(raw.get("pkg") or ""),
            ))
    return out


# Catalog container/exam slugs that are never real quiz ids.
CONTAINER_IDS = frozenset({
    "ssc-sub", "exam-ssc-sub", "ssc-sub-top", "cgl", "chsl", "mts", "cpo", "steno",
    "selection-post", "gd", "je", "delhi-police", "dp-head-constable",
    "challenge-75", "current-affairs", "vocab", "cgl-data", "pyq-mock", "tier1", "tier2",
    "tier-1", "tier-2", "cbt-1", "cbt-2", "paper-1", "paper-2", "all-topics",
    "full-mock", "full-mocks", "sectional-mock", "sectional-mocks",
    "chapter-wise", "topic-wise", "subject-wise",
    "group-d", "ntpc-ug", "rrb-sub", "rrb-sub-top", "rrb-sci-chapter", "rrb-section-controller",
    "rrb-je", "rrb-technician-gr1", "rrb-technician-gr3", "rrb-gc-maths",
    "rrb-station-master", "rpf-constable", "rpf-si",
    "upp-cop", "cop-section", "ib-acio", "ib-sa-exe", "ib-mts",
    "dsssb-aso", "dsssb-jja", "dsssb-junior-assistant", "dsssb-patwari", "dsssb-mts",
})


def is_quiz_entry_id(qid: str) -> bool:
    """True for real quiz ids, never container/exam slugs.

    The catalog index keys tests by (id, section); p= only decorates the URL.
    Some real quizzes (e.g. chsl-25-12nov-s2) use lowercase ids, while callers
    already restrict traversal to quiz lists/leaf items; reject only known
    container slugs and bare single-word keys without hyphens or digits.
    """
    q = str(qid or "").strip()
    if not q or len(q) > 120 or " " in q or "/" in q:
        return False
    if q.lower() in CONTAINER_IDS:
        return False
    return "-" in q or any(ch.isdigit() for ch in q)


def _root_doc_key(docs: dict[str, dict[str, Any]], board: str, exam: str = "") -> str | None:
    """Pick the exam root document from loaded docs (board item src first)."""
    exam_l = str(exam or "").strip().lower()
    board_l = str(board or "").strip().lower()
    board_doc = docs.get(f"{board_l}.json") if board_l else None
    if isinstance(board_doc, dict):
        items = board_doc.get("items") or []
        if isinstance(items, dict):
            items = list(items.values())
        for item in items:
            if not isinstance(item, dict):
                continue
            iid = str(item.get("id") or "").lower()
            src = str(item.get("src") or "").strip()
            if not src:
                continue
            clean = src if src.endswith(".json") else f"{src}.json"
            if clean in docs and (not exam_l or iid == exam_l):
                return clean
    if exam_l:
        for key in (f"{exam_l}-data.json", f"{exam_l}.json"):
            if key in docs:
                return key
    for key in docs:
        if key.endswith("-data.json"):
            return key
    return next(iter(docs), None)


def collect_all(
    docs: dict[str, dict[str, Any]], board: str, user: Any = None, exam: str = ""
) -> dict[str, list[dict[str, Any]]]:
    """Collect all four kinds by walking the exam's catalog tree (src-aware)."""
    out: dict[str, list[dict[str, Any]]] = {"full": [], "sectional": [], "chapter": [], "topic": []}
    root_key = _root_doc_key(docs, board, exam)
    root_raw = docs.get(root_key) if root_key else None
    if not isinstance(root_raw, dict):
        return out
    from app.services import planner_scope  # local import: planner_scope imports this module

    root = planner_scope.build_tree_from_docs(root_raw, docs, board=str(board or ""))
    for e in planner_scope.collect_entries(root):
        e["locked"] = not entry_allowed(e, user)
        e["testUrl"] = build_test_url(e)
        out[e["kind"]].append(e)
    return out


def clean_doc_name(name: str) -> str:
    clean = str(name or "").strip().replace("v2/", "").lstrip("/")
    if clean and not clean.endswith(".json"):
        clean += ".json"
    return clean


async def fetch_doc(name: str) -> dict[str, Any] | None:
    clean = clean_doc_name(name)
    if not clean:
        return None
    try:
        data = await get_public_json(f"catalog/v2/{clean}", ttl=3600)
    except (FileNotFoundError, KeyError):
        return None
    return data if isinstance(data, dict) else None


async def resolve_root_doc(exam: str, board: str) -> tuple[str, dict[str, Any] | None]:
    """Resolve (doc filename, doc) for the exam root the mocks page boots from."""
    exam_l = str(exam or "").strip().lower()
    board_l = str(board or "").strip().lower()
    if not exam_l:
        return "", None
    if board_l:
        board_doc = await fetch_doc(f"{board_l}.json")
        if board_doc:
            items = board_doc.get("items") or []
            if isinstance(items, dict):
                items = list(items.values())
            for item in items:
                if not isinstance(item, dict):
                    continue
                if str(item.get("id") or "").lower() == exam_l and item.get("src"):
                    clean = clean_doc_name(str(item["src"]))
                    doc = await fetch_doc(clean)
                    if doc:
                        return clean, doc
    key = f"{exam_l}-data.json"
    return key, await fetch_doc(key)


async def load_catalog_docs(exam: str, board: str, limit: int = 160) -> dict[str, dict[str, Any]]:
    """Load the exam root doc plus every `src` doc reachable from its tree."""
    docs: dict[str, dict[str, Any]] = {}
    root_key, root = await resolve_root_doc(exam, board)
    if not root:
        return docs
    docs[root_key] = root
    queue = [src for src in src_refs(root) if src != root_key]
    while queue and len(docs) < limit:
        level = [k for k in dict.fromkeys(queue) if k not in docs][: max(1, limit - len(docs))]
        queue = []
        fetched = await asyncio.gather(*(fetch_doc(k) for k in level))
        for key, data in zip(level, fetched):
            if not data:
                continue
            docs[key] = data
            for src in src_refs(data):
                if src not in docs and src not in queue:
                    queue.append(src)
    return docs


async def build_mock_options(exam: str, board: str, user: Any = None) -> dict[str, list[dict[str, Any]]]:
    """Load catalog docs and group all mocks of this exam into the four kinds."""
    docs = await load_catalog_docs(exam, board)
    return collect_all(docs, board, user, exam=exam)
