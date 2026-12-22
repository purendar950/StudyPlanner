"""MMH catalog client: fetch MockMatrixHub catalog JSONs and diff for new mocks.

Public data host (no login needed for catalog metadata):
    https://data.mockmatrixhub.in/data/v2/<file>.json
It requires a browser-like User-Agent and a mockmatrixhub.in Referer.
"""
from __future__ import annotations

import json
from urllib.parse import urljoin

import httpx

# Board index/docs live on the site host; section/year docs on the data host.
SITE_BASE = "https://mockmatrixhub.in/data/exams/v2/"
DATA_BASE = "https://data.mockmatrixhub.in/data/"
HEADERS = {"User-Agent": "Mozilla/5.0", "Referer": "https://mockmatrixhub.in/"}
MAX_DOCS = 400


async def _http_get(url: str, headers: dict | None = None, timeout: float = 30.0) -> httpx.Response:
    async with httpx.AsyncClient(follow_redirects=True) as client:
        return await client.get(url, headers=headers or HEADERS, timeout=timeout)


async def fetch_mmh_doc(name: str) -> dict | None:
    """Fetch one MMH catalog JSON. Returns None for HTML fallbacks or errors."""
    if not name:
        return None
    url = name if name.startswith("http") else DATA_BASE + str(name).lstrip("/")
    try:
        r = await _http_get(url)
    except Exception:
        return None
    if r.status_code != 200:
        return None
    text = (r.text or "").lstrip()
    if not text.startswith("{"):      # the SPA HTML fallback for unknown paths
        return None
    try:
        data = json.loads(text)
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


def clean_src(src: str) -> str:
    """Src paths are relative to the data host root (/data/)."""
    return str(src or "").strip().lstrip("/")


def _iter_item_lists(node: dict):
    items = node.get("items")
    if items:
        yield items
    lists = node.get("lists")
    if isinstance(lists, dict):
        for v in lists.values():
            if isinstance(v, dict) and v.get("items"):
                yield v["items"]
            elif isinstance(v, list):
                yield v


def _infer_exam_from_id(tid: str, board: str) -> str:
    low = tid.lower()
    for prefix, slug in (
        ("cgl", "cgl"),
        ("chsl", "chsl"),
        ("mts", "mts"),
        ("cpo", "cpo"),
        ("steno", "steno"),
        ("gd", "gd"),
        ("ssc-sub", "ssc-sub"),
        ("ntpc-ug", "ntpc-ug"),
        ("ntpc", "ntpcg"),
        ("group-d", "group-d"),
        ("alp", "alp"),
        ("rrb-je", "rrb-je"),
        ("rrb-sub", "rrb-sub"),
        ("delhi-police", "delhi-police"),
        ("cop", "cop"),
    ):
        if low.startswith(prefix):
            return slug
    return "cgl" if board == "ssc" else ("ntpcg" if board == "railway" else "")


def collect_tests(
    node: dict,
    board: str,
    path: list[str],
    out: dict[str, dict],
    exam_id: str = "",
    src_file: str = "",
) -> None:
    """Walk a catalog node and record every test as {id|section: info}."""
    if not isinstance(node, dict):
        return
    for items in _iter_item_lists(node):
        seq = items.values() if isinstance(items, dict) else items
        for x in seq:
            if not isinstance(x, dict):
                continue
            # nodes with a src and no test info are containers (exam folders), not tests
            if x.get("src") and not x.get("linkStr") and not (x.get("qs") or x.get("totalQs")):
                continue
            raw = str(x.get("linkStr") or x.get("id") or "")
            if not raw or (raw.isdigit() and len(raw) == 4):   # bare year nodes
                continue
            # Real tests carry paper info; exam cards/containers are just a name.
            if not any(x.get(k) for k in ("qs", "totalQs", "marks", "time", "parts", "linkStr")):
                continue
            tid, _, q = raw.partition("&")
            section = ""
            for kv in q.split("&"):
                if kv.startswith("section="):
                    section = kv.split("=", 1)[1]
            key = f"{tid}|{section}"
            eff_exam = exam_id or _infer_exam_from_id(tid, board)
            out.setdefault(key, {
                "id": tid,
                "section": section,
                "title": str(x.get("title") or ""),
                "board": board,
                "exam": eff_exam,
                "src_file": src_file,
                "path": "/".join(path),
                "qs": int(x.get("qs") or x.get("totalQs") or 0),
                "type": str(x.get("type") or "").lower(),
            })
    for c in node.get("children") or []:
        if isinstance(c, dict):
            collect_tests(c, board, path, out, exam_id=exam_id, src_file=src_file)


def _src_refs_with_exam(node: dict, board: str, parent_exam: str = "") -> list[tuple[str, str]]:
    refs: list[tuple[str, str]] = []
    if not isinstance(node, dict):
        return refs
    cur_exam = parent_exam
    if node.get("src"):
        refs.append((str(node["src"]), cur_exam or str(node.get("id") or "")))
    for items in _iter_item_lists(node):
        seq = items.values() if isinstance(items, dict) else items
        for v in seq:
            if isinstance(v, dict) and v.get("src"):
                item_exam = cur_exam or (str(v.get("id") or "") if node.get("board") else "")
                refs.append((str(v["src"]), item_exam))
    for c in node.get("children") or []:
        if isinstance(c, dict):
            refs.extend(_src_refs_with_exam(c, board, cur_exam))
    return refs


def _covered(item: dict, known: set[str]) -> bool:
    """A test counts as known if any manifest alias for it exists."""
    tid = str(item.get("id") or "")
    sec = str(item.get("section") or "")
    cands = {tid, f"{tid}|{sec}"}
    if sec:
        sl = sec.lower()
        cands |= {f"{tid}-{sl}", f"{tid}-{sl.replace(' ', '-')}"}
    return bool(cands & known)


async def check_for_new(known: set[str]) -> dict:
    """Fetch every board catalog and return tests that are not in `known`."""
    out: dict[str, dict] = {}
    errors: list[str] = []
    boards = await fetch_mmh_doc(SITE_BASE + "boards.json")
    board_ids = []
    for b in (boards or {}).get("boards") or []:
        bid = str(b.get("id") or "") if isinstance(b, dict) else str(b)
        if bid:
            board_ids.append(bid)
    if not board_ids:
        errors.append("boards.json unavailable")
    queue: list[tuple[str, dict, list[str], str, str, str]] = []
    for b in board_ids:
        url = SITE_BASE + f"{b}.json"
        doc = await fetch_mmh_doc(url)
        if doc:
            queue.append((b, doc, [b], url, "", ""))
        else:
            errors.append(f"{b}.json unavailable")
    seen: set[str] = set()
    count = 0
    while queue and count < MAX_DOCS:
        board, doc, path, url, exam_id, src_file = queue.pop(0)
        count += 1
        collect_tests(doc, board, path, out, exam_id=exam_id, src_file=src_file)
        for src, child_exam in _src_refs_with_exam(doc, board, exam_id):
            # src paths are resolved relative to the referencing doc first, then
            # from the data-host root (the app uses both bases).
            raw = str(src).strip()
            candidates = [urljoin(url, raw), DATA_BASE + raw.lstrip("/")]
            if not raw.startswith("v2/"):
                candidates.append(DATA_BASE + "v2/" + raw.lstrip("/"))
            for target in dict.fromkeys(candidates):
                if target in seen:
                    continue
                seen.add(target)
                child = await fetch_mmh_doc(target)
                if child:
                    clean_rel = target.rsplit("/data/", 1)[-1].lstrip("/")
                    if clean_rel.startswith("v2/"):
                        clean_rel = clean_rel[3:]
                    tail = target.rsplit("/", 1)[-1].replace(".json", "")
                    queue.append((board, child, path + [tail], target, child_exam or exam_id, clean_rel))
                    break
    items = [v for v in out.values() if not _covered(v, known)]
    items.sort(key=lambda x: (x["board"], x["id"], x["section"]))
    return {"items": items, "errors": errors}
