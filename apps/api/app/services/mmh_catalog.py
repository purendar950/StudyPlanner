"""MMH catalog client: fetch MockMatrixHub catalog JSONs and diff for new mocks.

Public data host (no login needed for catalog metadata):
    https://data.mockmatrixhub.in/data/v2/<file>.json
It requires a browser-like User-Agent and a mockmatrixhub.in Referer.
"""
from __future__ import annotations

import json
from urllib.parse import parse_qs, unquote_plus, urljoin, urlparse

import httpx

# Board index/docs live on the site host; section/year docs on the data host.
SITE_BASE = "https://mockmatrixhub.in/data/exams/v2/"
DATA_BASE = "https://data.mockmatrixhub.in/data/"
WHATS_NEW_URL = "https://mockmatrixhub.in/whats-new.json"
HEADERS = {"User-Agent": "Mozilla/5.0", "Referer": "https://mockmatrixhub.in/"}
MAX_DOCS = 2000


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
    def _wrap(val):
        if isinstance(val, dict) and any(k in val for k in ("id", "linkStr", "src", "qs", "totalQs")):
            return [val]
        return val

    items = node.get("items")
    if items:
        yield _wrap(items)
    lists = node.get("lists")
    if isinstance(lists, dict):
        for v in lists.values():
            if isinstance(v, dict) and v.get("items"):
                yield _wrap(v["items"])
            elif isinstance(v, list):
                yield v


def _infer_exam_from_id(tid: str, board: str) -> str:
    low = tid.lower()
    if low.startswith("rrb-sub-") and "-top-" in low:
        return "rrb-sub-top"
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
                    section = unquote_plus(kv.split("=", 1)[1]).strip()
            key = f"{tid}|{section}"
            eff_exam = exam_id or _infer_exam_from_id(tid, board)
            is_subj = (
                "sub" in eff_exam.lower()
                or "sub" in str(src_file or "").lower()
                or "top" in str(src_file or "").lower()
                or "top" in tid.lower()
                or bool(section)
            )
            out.setdefault(key, {
                "id": tid,
                "section": section,
                "title": str(x.get("title") or ""),
                "board": board,
                "exam": eff_exam,
                "src_file": src_file,
                "path": "/".join(path),
                "qs": int(x.get("qs") or x.get("totalQs") or 0),
                "revision": str(x.get("version") or x.get("updatedAt") or x.get("updated_at") or ""),
                "type": str(x.get("type") or "").lower(),
                "list_key": "chapter_sets" if is_subj else "full_mocks",
                "kind": "subject" if is_subj else "full",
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


def identity(item: dict) -> tuple[str, str]:
    return (str(item.get("id") or "").strip().casefold(),
            "".join(str(item.get("section") or "").casefold().split()))


def manifest_id(item: dict, known: dict[str, str], *, exact_section: bool = False) -> str:
    """Check section aliases before whole papers. Never replace a whole paper with one section."""
    tid, compact = identity(item)
    if not tid:
        return ""
    section = " ".join(str(item.get("section") or "").casefold().split())
    candidates = []
    if section:
        candidates.extend([f"{tid}-{compact}", f"{tid}-{section.replace(' ', '-')}",
                           f"{tid}-{section}", f"{tid}|{section}"])
    if not section or not exact_section:
        candidates.append(tid)
    if not section:
        candidates.append(tid + "|")
    return next((known[c] for c in candidates if c in known), "")


def _covered(item: dict, known: set[str]) -> bool:
    return bool(manifest_id(item, {k.casefold(): k for k in known}))


def _partition(out: dict, known: set[str]) -> tuple[list, list]:
    lookup = {k.casefold(): k for k in known}
    new, existing = [], []
    for row in out.values():
        (existing if manifest_id(row, lookup) else new).append(row)
    return new, existing


async def _resolve_child_doc(
    src: str,
    parent_url: str,
    seen: set[str],
) -> tuple[str, dict | None, str]:
    """Resolve a child `src` reference cleanly without wasting HTML fallback requests."""
    raw = str(src or "").strip()
    if not raw:
        return "", None, ""
    stripped = raw.lstrip("/")
    candidates: list[str] = []
    if raw.startswith("http"):
        candidates.append(raw)
    elif stripped.startswith("v2/"):
        candidates.extend([DATA_BASE + stripped, urljoin(parent_url, raw)])
    elif DATA_BASE in parent_url:
        candidates.extend([urljoin(parent_url, raw), DATA_BASE + "v2/" + stripped, DATA_BASE + stripped])
    else:
        candidates.extend([DATA_BASE + "v2/" + stripped, DATA_BASE + stripped, urljoin(parent_url, raw)])

    for target in dict.fromkeys(candidates):
        if target in seen:
            continue
        seen.add(target)
        child = await fetch_mmh_doc(target)
        if child:
            clean_rel = target.rsplit("/data/", 1)[-1].lstrip("/")
            if clean_rel.startswith("v2/"):
                clean_rel = clean_rel[3:]
            return target, child, clean_rel
    return "", None, ""


async def fetch_whats_new() -> list[dict]:
    """Fetch mockmatrixhub.in/whats-new.json ticker items."""
    try:
        r = await _http_get(WHATS_NEW_URL)
    except Exception:
        return []
    if r.status_code != 200:
        return []
    text = (r.text or "").lstrip()
    if not text.startswith("["):
        return []
    try:
        data = json.loads(text)
    except ValueError:
        return []
    if not isinstance(data, list):
        return []
    return [x for x in data if isinstance(x, dict) and (x.get("title") or x.get("link"))]


async def _walk_subtree(
    board: str,
    start_doc: dict,
    start_url: str,
    start_path: list[str],
    exam_id: str,
    src_file: str,
    out: dict[str, dict],
    *,
    seen: set[str],
    max_docs: int = 120,
    filter_src_substr: str = "",
) -> None:
    queue: list[tuple[dict, list[str], str, str, str]] = [(start_doc, start_path, start_url, exam_id, src_file)]
    visited = 0
    while queue and visited < max_docs:
        doc, path, url, cur_exam, cur_src = queue.pop(0)
        visited += 1
        collect_tests(doc, board, path, out, exam_id=cur_exam, src_file=cur_src)
        for src, child_exam in _src_refs_with_exam(doc, board, cur_exam):
            if filter_src_substr and doc is start_doc and filter_src_substr not in str(src).lower() and filter_src_substr not in str(child_exam).lower():
                continue
            target, child, clean_rel = await _resolve_child_doc(src, url, seen)
            if child:
                tail = target.rsplit("/", 1)[-1].replace(".json", "")
                queue.append((child, path + [tail], target, child_exam or cur_exam, clean_rel))


async def _resolve_subpath(
    board: str,
    root_doc: dict,
    root_url: str,
    subpath: str,
    exam_id: str,
    src_file: str,
    seen: set[str],
) -> tuple[dict, str, list[str], str, str]:
    """Follow `/exams/mocks.html?<exam>&b=<board>&p=<subpath>` segments down to the leaf container."""
    cur_doc, cur_url, cur_exam, cur_src = root_doc, root_url, exam_id, src_file
    path = [board] + ([exam_id] if exam_id else [])
    for seg in [s.strip() for s in subpath.split("/") if s.strip()]:
        children = cur_doc.get("children") or []
        if isinstance(children, dict):
            children = list(children.values())
        match = next(
            (c for c in children if isinstance(c, dict) and str(c.get("id") or "").strip().lower() == seg.lower()),
            None,
        )
        if not match:
            break
        path.append(seg)
        if match.get("src"):
            target, child, clean_rel = await _resolve_child_doc(str(match["src"]), cur_url, seen)
            if not child:
                break
            cur_doc, cur_url, cur_src = child, target, clean_rel
        else:
            cur_doc = match
    return cur_doc, cur_url, path, cur_exam, cur_src


async def check_whats_new(known: set[str], max_docs_per_entry: int = 120) -> dict:
    """Resolve mockmatrixhub.in/whats-new.json links into uncovered tests."""
    entries = await fetch_whats_new()
    errors: list[str] = []
    if not entries:
        return {"entries": [], "items": [], "errors": ["whats-new.json unavailable or empty"]}

    out: dict[str, dict] = {}
    board_cache: dict[str, dict | None] = {}

    async def get_board(bid: str) -> dict | None:
        if bid not in board_cache:
            board_cache[bid] = await fetch_mmh_doc(SITE_BASE + f"{bid}.json")
        return board_cache[bid]

    for entry in entries:
        wn_title = str(entry.get("title") or "").strip()
        wn_date = str(entry.get("date") or "").strip()
        link = str(entry.get("link") or "").strip()
        u = urlparse(link)
        raw_q = u.query or ""
        entry_out: dict[str, dict] = {}
        seen: set[str] = set()

        if "test.html" in (u.path or ""):
            qs = parse_qs(raw_q)
            tid = str((qs.get("id") or [""])[0]).strip()
            sec = str((qs.get("section") or [""])[0]).strip()
            if tid:
                entry_out[f"{tid}|{sec}"] = {
                    "id": tid,
                    "section": sec,
                    "title": wn_title or tid,
                    "board": str((qs.get("b") or ["ssc"])[0]).lower() or "ssc",
                    "exam": _infer_exam_from_id(tid, "ssc"),
                    "src_file": "",
                    "path": "whats-new",
                    "qs": 0,
                    "type": "",
                }
        elif "/exams/mocks" in (u.path or "") and raw_q:
            qs = parse_qs(raw_q)
            exam_param = raw_q.split("&")[0].split("=")[0].strip()
            board_id = str((qs.get("b") or ["ssc"])[0]).strip().lower() or "ssc"
            subpath = str((qs.get("p") or [""])[0]).strip()
            bdoc = await get_board(board_id)
            root_src = ""
            if bdoc:
                for it in bdoc.get("items") or []:
                    if isinstance(it, dict) and str(it.get("id") or "").lower() == exam_param.lower():
                        root_src = str(it.get("src") or "")
                        break
            if not root_src:
                root_src = f"v2/{exam_param}-data.json"
            target, root_doc, clean_rel = await _resolve_child_doc(root_src, SITE_BASE + f"{board_id}.json", seen)
            if root_doc:
                if subpath:
                    leaf, leaf_url, lpath, lexam, lsrc = await _resolve_subpath(
                        board_id, root_doc, target, subpath, exam_param, clean_rel, seen
                    )
                else:
                    leaf, leaf_url, lpath, lexam, lsrc = root_doc, target, [board_id, exam_param], exam_param, clean_rel
                await _walk_subtree(
                    board_id, leaf, leaf_url, lpath, lexam, lsrc, entry_out,
                    seen=seen, max_docs=max_docs_per_entry,
                )
            else:
                errors.append(f"What's New target unavailable: {link}")
        elif "/exams/" in (u.path or "") or link in ("/", ""):
            boards = await fetch_mmh_doc(SITE_BASE + "boards.json")
            want_top = "top" in wn_title.lower()
            want_year = next((y for y in ("2026", "2027", "2025") if y in wn_title), "")
            board_ids = [
                str(b.get("id") or "")
                for b in (boards or {}).get("boards") or []
                if isinstance(b, dict) and b.get("id") and not b.get("comingSoon")
            ]
            for bid in board_ids:
                bdoc = await get_board(bid)
                if not bdoc:
                    continue
                for bit in bdoc.get("items") or []:
                    if not isinstance(bit, dict) or not bit.get("src"):
                        continue
                    ex_id = str(bit.get("id") or "")
                    t, edoc, erel = await _resolve_child_doc(str(bit["src"]), SITE_BASE + f"{bid}.json", seen)
                    if not edoc:
                        continue
                    if want_top:
                        for src, ce in _src_refs_with_exam(edoc, bid, ex_id):
                            if "top" not in src.lower() and "top" not in str(ex_id).lower():
                                continue
                            tt, tdoc, trel = await _resolve_child_doc(src, t, seen)
                            if tdoc:
                                sub_doc, sub_url, spath, sexam, ssrc = (
                                    await _resolve_subpath(bid, tdoc, tt, want_year, ce or ex_id, trel, seen)
                                    if want_year else (tdoc, tt, [bid, ex_id], ce or ex_id, trel)
                                )
                                await _walk_subtree(bid, sub_doc, sub_url, spath, sexam, ssrc, entry_out, seen=seen, max_docs=40)
                    else:
                        await _walk_subtree(bid, edoc, t, [bid, ex_id], ex_id, erel, entry_out, seen=seen, max_docs=30)

        for key, item in entry_out.items():
            is_subj = ("sub" in str(item.get("exam") or "").lower()) or ("sub" in str(item.get("src_file") or "").lower()) or ("top" in str(item.get("src_file") or "").lower()) or ("top" in str(item.get("id") or "").lower())
            item["whats_new"] = True
            item["whats_new_title"] = wn_title
            item["whats_new_date"] = wn_date
            item["list_key"] = "chapter_sets" if is_subj else "full_mocks"
            item["kind"] = "subject" if is_subj else "full"
            out.setdefault(key, item)

    items, existing = _partition(out, known)
    # Sort newest What's New date first, then board/id/section ascending
    items.sort(key=lambda x: (x["board"], x["id"], x["section"]))
    items.sort(key=lambda x: str(x.get("whats_new_date") or ""), reverse=True)
    return {"entries": entries, "items": items, "existing": existing, "errors": errors}


async def check_for_new(known: set[str]) -> dict:
    """Fetch every board catalog and return tests that are not in `known`."""
    out: dict[str, dict] = {}
    errors: list[str] = []
    boards = await fetch_mmh_doc(SITE_BASE + "boards.json")
    board_ids = []
    for b in (boards or {}).get("boards") or []:
        if isinstance(b, dict) and (str(b.get("comingSoon")).lower() == "true"
                                    or str(b.get("badge")).strip().upper() == "COMING SOON"):
            continue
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
            target, child, clean_rel = await _resolve_child_doc(src, url, seen)
            if child:
                tail = target.rsplit("/", 1)[-1].replace(".json", "")
                queue.append((board, child, path + [tail], target, child_exam or exam_id, clean_rel))
    if queue:
        errors.append("Catalogue scan reached its document limit")
    items, existing = _partition(out, known)
    items.sort(key=lambda x: (x["board"], x["id"], x["section"]))
    return {"items": items, "existing": existing, "errors": errors}
