"""Catalog builder for the planner's four mock kinds.

Walks the real v2 catalog: lists are nested under children, subject/topic trees
live behind `src` links, and `unit` is inherited from ancestors. Produces
MockCatalogEntry dicts whose testUrl matches the app's launchTest contract.
"""
from __future__ import annotations

from collections.abc import Iterator
from typing import Any
from urllib.parse import urlencode

from app.core.b2 import b2_storage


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


def collect_all(docs: dict[str, dict[str, Any]], board: str, user: Any = None) -> dict[str, list[dict[str, Any]]]:
    """Collect all four kinds from every loaded catalog document."""
    out: dict[str, list[dict[str, Any]]] = {"full": [], "sectional": [], "chapter": [], "topic": []}
    seen: set[tuple[str, str]] = set()

    def add(e: dict[str, Any]) -> None:
        # The catalog index keys tests by (id, section); p= only decorates the URL.
        # Container/exam nodes use lowercase slugs; real quiz ids are uppercase with
        # hyphens/digits (e.g. CGL-2023-PYQ-MOCK-01, TESTBOOK-SSC-CGL-...).
        qid = e["id"]
        container = qid.lower() in {
            "ssc-sub", "exam-ssc-sub", "ssc-sub-top", "cgl", "chsl", "mts", "cpo", "steno",
            "selection-post", "gd", "je", "delhi-police", "dp-head-constable",
            "challenge-75", "current-affairs", "vocab", "cgl-data", "pyq-mock", "tier1", "tier2",
        }
        if not qid or container or not (qid.upper() == qid and ("-" in qid or any(ch.isdigit() for ch in qid))):
            return
        key = (qid, e["section"])
        seen.add(key)
        e["locked"] = not entry_allowed(e, user)
        e["testUrl"] = build_test_url(e)
        out[e["kind"]].append(e)

    for doc in docs.values():
        if not isinstance(doc, dict):
            continue
        ak = str(doc.get("attemptsKey") or board)
        pkg = str(doc.get("pkg") or "")
        for node, unit, path in walk_nodes(doc):
            # lists anywhere in the tree (real full_mocks live under children)
            lists = node.get("lists") or {}
            if isinstance(lists, dict):
                for key, val in lists.items():
                    items = val.get("items", []) if isinstance(val, dict) else val
                    if not isinstance(items, list):
                        continue
                    lk = str(key).lower()
                    kind = "full" if "full" in lk else "sectional" if "section" in lk else "chapter"
                    for raw in items:
                        if isinstance(raw, dict):
                            add(make_entry(raw, kind, ak, board, "/".join(path), pkg=pkg))
                # sectionals: config.sections on a node + full-mock list items in its subtree
                cfg = node.get("config") or {}
                sec_defs = [s for s in (cfg.get("sections") or []) if isinstance(s, dict)]
                if sec_defs:
                    full_items: list[dict[str, Any]] = []
                    for sub, _u, _p in walk_nodes(node):
                        sub_lists = sub.get("lists") or {}
                        if isinstance(sub_lists, dict):
                            for lk, val in sub_lists.items():
                                if "full" in str(lk).lower():
                                    its = val.get("items", []) if isinstance(val, dict) else val
                                    full_items.extend([x for x in (its or []) if isinstance(x, dict)])
                    for e in _sectional_entries(full_items, sec_defs, ak, board):
                        add(e)
            # leaf items — kind from inherited unit (topics wins over subjects)
            items = node.get("items")
            has_children = bool(node.get("children"))
            raw_items = items if isinstance(items, list) else [items] if isinstance(items, dict) else []
            if not has_children:
                for raw in raw_items:
                    if not isinstance(raw, dict) or not raw.get("id"):
                        continue
                    # ssc-sub trees end in all-topics leaves (topic-wise);
                    # subject/chapter files put items directly on the chapter node.
                    kind = "topic" if ("all-topics" in path or "topics" in path) else "chapter"
                    parts = raw.get("parts")
                    if isinstance(parts, list) and parts:
                        # parts become PART-N sections (catalog-server.ts:314)
                        for i in range(len(parts)):
                            add(make_entry(
                                {**raw, "id": raw.get("commonId") or raw.get("baseId") or raw["id"]},
                                kind, ak, board, "/".join(path), section=f"PART-{i + 1}",
                                pkg=str(raw.get("pkg") or pkg), run="practice",
                            ))
                    else:
                        add(make_entry(raw, kind, ak, board, "/".join(path), pkg=pkg,
                                       run="practice" if kind != "full" else "cbt"))
    return out


async def load_catalog_docs(exam: str, board: str, limit: int = 80) -> dict[str, dict[str, Any]]:
    """Load board/exam docs plus every `src` link transitively."""
    docs: dict[str, dict[str, Any]] = {}
    seeds = [f"{board}.json", f"{exam}-data.json", f"exam-{board}-sub-data.json",
             f"ssc-sub-{exam}-2016.json", "rrb-gc-maths-data.json"]
    queue = list(seeds)
    while queue and len(docs) < limit:
        key = queue.pop(0)
        if key in docs:
            continue
        try:
            data = await b2_storage.get_json("public", f"catalog/v2/{key}", ttl=120)
        except (FileNotFoundError, KeyError):
            continue
        if not isinstance(data, dict):
            continue
        docs[key] = data
        for src in src_refs(data):
            if src not in docs and src not in queue:
                queue.append(src)
    return docs


async def build_mock_options(exam: str, board: str, user: Any = None) -> dict[str, list[dict[str, Any]]]:
    """Load catalog docs and group all mocks into the four kinds."""
    docs = await load_catalog_docs(exam, board)
    return collect_all(docs, board, user)
