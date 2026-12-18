"""Catalog builder for the planner's four mock kinds.

Reads the B2 v2 catalog (same source as catalog.py) and produces MockCatalogEntry
dicts. Pure transform functions are separated from the async loader so they can be
tested without I/O.
"""
from __future__ import annotations

from typing import Any
from urllib.parse import urlencode

from app.core.b2 import b2_storage


def entry_allowed(entry: dict[str, Any], user: Any = None) -> bool:
    """Whether the current user may start this mock. Overridable in tests/policy."""
    return not bool(entry.get("comingSoon"))


def build_test_url(e: dict[str, Any]) -> str:
    """Exact param order from launchTest (MocksHubClient.tsx:609-653)."""
    params: list[tuple[str, str]] = [
        ("id", str(e.get("id", ""))),
        ("ak", str(e.get("attemptsKey", ""))),
        ("b", str(e.get("board", ""))),
        ("run", "cbt"),
    ]
    if e.get("section"):
        params.append(("section", str(e["section"])))
    if e.get("catalogPath"):
        params.append(("p", str(e["catalogPath"])))
    return "/test?" + urlencode(params)


def make_entry(raw: dict[str, Any], kind: str, ak: str, board: str, catalog_path: str = "") -> dict[str, Any]:
    e = {
        "id": str(raw.get("id") or raw.get("linkStr") or ""),
        "title": str(raw.get("title") or "Untitled Mock"),
        "kind": kind,
        "exam": str(board),
        "board": str(board),
        "attemptsKey": str(ak),
        "section": str(raw.get("section") or ""),
        "catalogPath": catalog_path,
        "qs": int(raw.get("qs") or 0),
        "time": str(raw.get("time") or ""),
        "marks": int(raw.get("marks") or 0),
        "isPaid": str(raw.get("type") or "").lower() == "paid" or bool(raw.get("pkg")),
        "locked": False,
    }
    if not entry_allowed(e):
        e["locked"] = True
    e["testUrl"] = build_test_url(e)
    return e


def collect_flat(doc: dict[str, Any], board: str) -> dict[str, list[dict[str, Any]]]:
    """Full + sectional entries from a v2 board-exam document."""
    out: dict[str, list[dict[str, Any]]] = {"full": [], "sectional": []}
    ak = str(doc.get("attemptsKey") or board)
    lists = doc.get("lists") or {}
    if isinstance(lists, dict):
        raw_full = lists.get("full_mocks", {})
        items = raw_full.get("items", []) if isinstance(raw_full, dict) else raw_full
        for r in items or []:
            if isinstance(r, dict):
                out["full"].append(make_entry(r, "full", ak, board))
        # sectionals are expanded from config.sections of full mocks
        for node in _walk(doc):
            cfg = node.get("config") or {}
            secs = cfg.get("sections") or []
            for sec in secs:
                if isinstance(sec, dict) and sec.get("backendName"):
                    r = {"id": f"{doc.get('id', board)}-{sec['backendName']}".upper(),
                         "title": str(sec.get("name") or sec["backendName"]),
                         "section": str(sec["backendName"]),
                         "qs": sec.get("qs", 0), "time": sec.get("time", "")}
                    out["sectional"].append(make_entry(r, "sectional", ak, board))
    return out


def _walk(node: dict[str, Any]):
    for child in (node.get("children") or []):
        if isinstance(child, dict):
            yield child
            yield from _walk(child)
        elif isinstance(node.get("children"), dict):
            for v in (node["children"] or {}).values():
                if isinstance(v, dict):
                    yield v
                    yield from _walk(v)


def collect_tree(root: dict[str, Any], board: str, docs: dict[str, dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    """Chapter + topic entries from tree nodes (unit: subjects / topics)."""
    out: dict[str, list[dict[str, Any]]] = {"chapter": [], "topic": []}
    ak = str(root.get("attemptsKey") or board)

    def visit(node: dict[str, Any], path: list[str], current_docs: dict[str, dict[str, Any]]):
        src = node.get("src")
        if src and src in current_docs:
            visit(current_docs[src], path, current_docs)
            # keep going: some nodes carry both a src pointer and inline children/items
        unit = str(node.get("unit") or "")
        nid = str(node.get("id") or "")
        here = path + ([nid] if nid else [])
        items = node.get("items")
        if isinstance(items, dict) and items.get("id"):
            kind = "topic" if unit == "topics" or "topics" in here else "chapter"
            out[kind].append(make_entry(items, kind, ak, board, "/".join(here)))
        elif isinstance(items, list):
            for it in items:
                if isinstance(it, dict) and it.get("id"):
                    kind = "topic" if unit == "topics" or "topics" in here else "chapter"
                    out[kind].append(make_entry(it, kind, ak, board, "/".join(here)))
        for child in (node.get("children") or []):
            if isinstance(child, dict):
                visit(child, here, current_docs)

    # p= path starts at the exam's children, not the exam root id
    root_items = root.get("items")
    if isinstance(root_items, dict) and root_items.get("id"):
        out["chapter"].append(make_entry(root_items, "chapter", ak, board, ""))
    for child in (root.get("children") or []):
        if isinstance(child, dict):
            visit(child, [], docs)
    return out


async def build_mock_options(exam: str, board: str) -> dict[str, list[dict[str, Any]]]:
    """Load catalog docs from B2 and group all mocks into the four kinds."""
    docs: dict[str, dict[str, Any]] = {}
    keys = ["boards.json", f"{board}.json", f"{exam}-data.json",
            f"exam-{board}-sub-data.json", f"ssc-sub-{exam}-2016.json", "rrb-gc-maths-data.json"]
    for key in keys:
        try:
            data = await b2_storage.get_json("public", f"catalog/v2/{key}", ttl=120)
            if isinstance(data, dict):
                docs[key] = data
        except (FileNotFoundError, KeyError):
            continue

    result: dict[str, list[dict[str, Any]]] = {"full": [], "sectional": [], "chapter": [], "topic": []}
    exam_doc = docs.get(f"{exam}-data.json")
    if exam_doc:
        flat = collect_flat(exam_doc, board)
        for k in ("full", "sectional"):
            result[k].extend(flat[k])
        tree_docs = {k: v for k, v in docs.items() if k not in ("boards.json", f"{board}.json", f"{exam}-data.json")}
        tree = collect_tree(exam_doc, board, tree_docs)
        for k in ("chapter", "topic"):
            result[k].extend(tree[k])
    return result
