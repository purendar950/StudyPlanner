import asyncio
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from pathlib import Path
import re
import time
from typing import Any

from fastapi import HTTPException

from app.core.config import get_settings
from app.core.security import AuthUser
from app.core.static_catalog import get_public_json, purge_public_catalog_cache
from app.core.supabase_db import db

IST = timezone(timedelta(hours=5, minutes=30))

FREE_DEMO_PER_SERIES = 2
EXEMPT_SLUGS = {
    "vocab",
    "vocab-data",
    "vocab-data.json",
    "vocab-matrix",
    "current-affairs",
    "current-affairs-data",
    "current-affairs-data.json",
}

_INDEX_LOCK = asyncio.Lock()
_INDEX_CACHE: tuple[float, dict[str, tuple[str, list[str]]]] | None = None
_INDEX_TTL_SEC = 600.0


def infer_pkg_for_filename(filename: str) -> str:
    low = Path(filename).stem.lower()
    if any(k in low for k in ("vocab", "current-affairs")):
        return ""
    if any(k in low for k in ("cop", "upp-cop", "computer")):
        return "cop"
    if any(k in low for k in ("rrb", "ntpc", "group-d", "alp", "railway")):
        return "rrb"
    if "dsssb" in low:
        return "dsssb"
    if re.search(r"(^|[-_])ib($|[-_])", low):
        return "ib"
    return "ssc"


def is_exempt_catalog(name_or_id: str) -> bool:
    clean = Path(str(name_or_id or "").strip().lower()).name
    stem = clean[:-5] if clean.endswith(".json") else clean
    return clean in EXEMPT_SLUGS or stem in EXEMPT_SLUGS or stem.startswith("ssc-vocab") or stem.startswith("current-affairs")


def _apply_policy_to_list_items(items: Any, default_pkg: str) -> None:
    if isinstance(items, dict):
        # Compact topic spec: force first 2 parts free, remaining parts paid
        parts = items.get("parts")
        total_qs = int(items.get("totalQs") or 0)
        part_qs = int(items.get("partQs") or 25) or 25
        part_count = len(parts) if isinstance(parts, list) and parts else (
            max(1, (total_qs + part_qs - 1) // part_qs) if total_qs > 0 else 1
        )
        if not items.get("manualType"):
            items["type"] = "free"
            if part_count > FREE_DEMO_PER_SERIES:
                items["freeParts"] = FREE_DEMO_PER_SERIES
            if isinstance(parts, list):
                for idx, spec in enumerate(parts):
                    if isinstance(spec, dict):
                        spec["type"] = "free" if idx < FREE_DEMO_PER_SERIES else "paid"
        if default_pkg and not items.get("pkg"):
            items["pkg"] = default_pkg
        return

    if isinstance(items, list):
        has_compact = any(
            isinstance(x, dict) and (x.get("parts") is not None or x.get("totalQs") is not None or x.get("baseId") is not None or x.get("commonId") is not None)
            for x in items
        )
        if has_compact:
            for it in items:
                if isinstance(it, dict):
                    _apply_policy_to_list_items(it, default_pkg)
            return

        total = len(items)
        for idx, it in enumerate(items):
            if not isinstance(it, dict):
                continue
            if not it.get("manualType"):
                it["type"] = "free" if idx < FREE_DEMO_PER_SERIES else "paid"
                if total > FREE_DEMO_PER_SERIES and idx < FREE_DEMO_PER_SERIES:
                    it["isDemo"] = True
            if default_pkg and not it.get("pkg"):
                it["pkg"] = default_pkg


def _walk_apply_policy(node: Any, inherited_pkg: str) -> None:
    if not isinstance(node, dict):
        return
    cur_pkg = str(node.get("pkg") or inherited_pkg or "").strip()

    if "lists" in node and isinstance(node["lists"], dict):
        for list_val in node["lists"].values():
            if isinstance(list_val, list):
                _apply_policy_to_list_items(list_val, cur_pkg)
            elif isinstance(list_val, dict) and "items" in list_val:
                _apply_policy_to_list_items(list_val["items"], cur_pkg)
    elif "lists" in node and isinstance(node["lists"], list):
        for list_val in node["lists"]:
            if isinstance(list_val, dict) and "items" in list_val:
                _apply_policy_to_list_items(list_val["items"], cur_pkg)

    if "items" in node and node["items"] is not None:
        _apply_policy_to_list_items(node["items"], cur_pkg)

    children = node.get("children")
    if isinstance(children, list):
        for ch in children:
            _walk_apply_policy(ch, cur_pkg)
    elif isinstance(children, dict):
        for ch in children.values():
            _walk_apply_policy(ch, cur_pkg)


def apply_paid_series_policy(raw_doc: Any, filename: str) -> Any:
    if not isinstance(raw_doc, dict):
        return raw_doc
    if Path(filename).name.lower() == "boards.json":
        return raw_doc
    if isinstance(raw_doc.get("items"), list) and "board" in raw_doc:
        # Board index (<board>.json)
        return raw_doc
    if is_exempt_catalog(filename) or is_exempt_catalog(str(raw_doc.get("id") or "")):
        return raw_doc

    doc = deepcopy(raw_doc)
    pkg = str(doc.get("pkg") or "").strip() or infer_pkg_for_filename(filename)
    if pkg and not doc.get("pkg"):
        doc["pkg"] = pkg
    _walk_apply_policy(doc, pkg)
    return doc


def _normalize_pkg_list(raw_pkg: Any) -> list[str]:
    if isinstance(raw_pkg, str) and raw_pkg.strip():
        return [raw_pkg.strip().lower()]
    if isinstance(raw_pkg, list):
        return [str(p).strip().lower() for p in raw_pkg if str(p).strip()]
    return []


def _extract_access_from_items(
    items: Any,
    cfg: dict[str, Any],
    inherited_pkg: list[str],
    out: dict[str, tuple[str, list[str]]],
    exempt: bool,
) -> None:
    if isinstance(items, dict):
        base_id = str(items.get("id") or items.get("commonId") or items.get("baseId") or "").strip()
        if not base_id:
            return
        pkgs = _normalize_pkg_list(items.get("pkg")) or inherited_pkg
        parts = items.get("parts")
        total_qs = int(items.get("totalQs") or 0)
        part_qs = int(cfg.get("partQs") or 25) or 25
        part_count = len(parts) if isinstance(parts, list) and parts else (
            max(1, (total_qs + part_qs - 1) // part_qs) if total_qs > 0 else 1
        )
        raw_free_parts = items.get("freeParts")
        free_parts = (
            part_count if exempt
            else int(raw_free_parts) if raw_free_parts is not None else FREE_DEMO_PER_SERIES
        )
        for idx in range(part_count):
            p_num = idx + 1
            p_type = "free" if (exempt or p_num <= free_parts) else "paid"
            if isinstance(parts, list) and idx < len(parts) and isinstance(parts[idx], dict) and parts[idx].get("type"):
                if exempt:
                    p_type = "free"
                elif items.get("manualType"):
                    p_type = "paid" if str(parts[idx]["type"]).lower() == "paid" else "free"
            out[f"{base_id}-part-{p_num}".lower()] = (p_type, pkgs)
        return

    if isinstance(items, list):
        has_compact = any(
            isinstance(x, dict) and (x.get("parts") is not None or x.get("totalQs") is not None or x.get("baseId") is not None or x.get("commonId") is not None)
            for x in items
        )
        if has_compact:
            for it in items:
                if isinstance(it, dict):
                    _extract_access_from_items(it, cfg, inherited_pkg, out, exempt)
            return

        sec_defs = cfg.get("sections") if isinstance(cfg.get("sections"), list) else []
        for idx, it in enumerate(items):
            if not isinstance(it, dict):
                continue
            mid = str(it.get("id") or it.get("linkStr") or "").strip()
            if not mid:
                continue
            pkgs = _normalize_pkg_list(it.get("pkg")) or inherited_pkg
            m_type = "free" if exempt else ("free" if idx < FREE_DEMO_PER_SERIES else "paid")
            if it.get("manualType") and not exempt:
                m_type = "paid" if str(it.get("type") or "").lower() == "paid" else "free"
            out[mid.lower()] = (m_type, pkgs)
            if not it.get("no_sectional") and it.get("sections") is not False:
                for sd in sec_defs:
                    if not isinstance(sd, dict):
                        continue
                    sec_slug = str(sd.get("backendName") or sd.get("name") or sd.get("id") or "").replace(" ", "").lower()
                    if sec_slug:
                        out[f"{mid.lower()}-{sec_slug}"] = (m_type, pkgs)


def _walk_extract_access(
    node: Any,
    parent_cfg: dict[str, Any],
    inherited_pkg: list[str],
    out: dict[str, tuple[str, list[str]]],
    exempt: bool,
    refs: set[str],
) -> None:
    if not isinstance(node, dict):
        return
    cfg = {**parent_cfg, **(node.get("config") or {})}
    pkgs = _normalize_pkg_list(node.get("pkg")) or inherited_pkg
    if node.get("src"):
        refs.add(str(node["src"]).strip().lstrip("/"))

    lists = node.get("lists")
    if isinstance(lists, dict):
        for lv in lists.values():
            if isinstance(lv, list):
                _extract_access_from_items(lv, cfg, pkgs, out, exempt)
            elif isinstance(lv, dict) and "items" in lv:
                _extract_access_from_items(lv["items"], cfg, pkgs, out, exempt)
    elif isinstance(lists, list):
        for lv in lists:
            if isinstance(lv, dict) and "items" in lv:
                _extract_access_from_items(lv["items"], cfg, pkgs, out, exempt)

    if node.get("items") is not None:
        _extract_access_from_items(node["items"], cfg, pkgs, out, exempt)

    children = node.get("children")
    if isinstance(children, list):
        for ch in children:
            _walk_extract_access(ch, cfg, pkgs, out, exempt, refs)
    elif isinstance(children, dict):
        for ch in children.values():
            _walk_extract_access(ch, cfg, pkgs, out, exempt, refs)


def invalidate_catalog_access_cache() -> None:
    global _INDEX_CACHE
    _INDEX_CACHE = None
    purge_public_catalog_cache()


async def _load_catalog_json(rel: str) -> dict[str, Any] | None:
    clean = rel.lstrip("/")
    if clean.startswith("v2/"):
        clean = clean[3:]
    key = f"catalog/v2/{clean}"
    try:
        data = await get_public_json(key, ttl=3600)
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def _load_prebuilt_access_index() -> dict[str, tuple[str, list[str]]] | None:
    """Load precomputed static access index bundled with apps/api (0 B2 transactions)."""
    idx_path = Path(__file__).resolve().parents[1] / "data" / "catalog_access_index.json"
    if not idx_path.is_file():
        return None
    try:
        import json as _json

        raw = _json.loads(idx_path.read_text(encoding="utf-8"))
        entries = raw.get("entries") if isinstance(raw, dict) else None
        if not isinstance(entries, dict) or not entries:
            return None
        out: dict[str, tuple[str, list[str]]] = {}
        for k, val in entries.items():
            if isinstance(val, (list, tuple)) and len(val) >= 2:
                p_type = "free" if str(val[0]).lower() == "free" else "paid"
                pkgs = [str(p).lower() for p in (val[1] or []) if str(p).strip()]
                out[str(k).lower()] = (p_type, pkgs)
        return out
    except Exception:
        return None


async def get_catalog_access_index() -> dict[str, tuple[str, list[str]]]:
    global _INDEX_CACHE
    now = time.time()
    if _INDEX_CACHE and (now - _INDEX_CACHE[0]) < _INDEX_TTL_SEC:
        return _INDEX_CACHE[1]

    async with _INDEX_LOCK:
        now = time.time()
        if _INDEX_CACHE and (now - _INDEX_CACHE[0]) < _INDEX_TTL_SEC:
            return _INDEX_CACHE[1]

        prebuilt = _load_prebuilt_access_index()
        if prebuilt is not None:
            try:
                rt_rows = await db.select_all(
                    "catalog_runtime_items",
                    select="id,quiz_type,pkg",
                )
                for rr in rt_rows or []:
                    rid = str(rr.get("id") or "").strip().lower()
                    if rid:
                        rtype = "paid" if str(rr.get("quiz_type") or "").lower() == "paid" else "free"
                        rpkg = str(rr.get("pkg") or "ssc").strip().lower()
                        prebuilt[rid] = (rtype, [rpkg] if rpkg else [])
            except Exception:
                if get_settings().catalog_overlay:
                    raise HTTPException(503, "Live access rules unavailable") from None
            if get_settings().catalog_overlay:
                overrides = await db.select_all("sp_catalog_docs", filters={"id": "like.access/*"})
                for row in overrides:
                    doc = row["doc"]
                    prebuilt[row["id"][7:]] = (doc["type"], _normalize_pkg_list(doc["pkg"]))
            _INDEX_CACHE = (time.time(), prebuilt)
            return prebuilt

        out: dict[str, tuple[str, list[str]]] = {}
        seen_files: set[str] = set()
        queue: list[str] = []

        # Seed queue from local fallback catalog files first (always present cleanly)
        settings = get_settings()
        local_v2 = settings.fallback_root / "public" / "catalog" / "v2"
        if local_v2.is_dir():
            for p in sorted(local_v2.glob("*.json")):
                queue.append(p.name)

        boards_doc = await _load_catalog_json("boards.json")
        if boards_doc and isinstance(boards_doc.get("boards"), list):
            for brd in boards_doc["boards"]:
                if isinstance(brd, dict) and brd.get("id") and not brd.get("comingSoon"):
                    queue.append(f"{str(brd['id']).lower()}.json")

        while queue:
            batch = []
            while queue and len(batch) < 25:
                fn = queue.pop(0).lstrip("/")
                if fn.startswith("v2/"):
                    fn = fn[3:]
                if fn not in seen_files:
                    seen_files.add(fn)
                    batch.append(fn)
            if not batch:
                continue

            docs = await asyncio.gather(*[_load_catalog_json(fn) for fn in batch], return_exceptions=True)
            for fn, doc in zip(batch, docs):
                if not isinstance(doc, dict):
                    continue
                if isinstance(doc.get("items"), list) and "board" in doc:
                    for it in doc["items"]:
                        if isinstance(it, dict) and it.get("src"):
                            queue.append(str(it["src"]))
                    continue
                exempt = is_exempt_catalog(fn) or is_exempt_catalog(str(doc.get("id") or ""))
                refs: set[str] = set()
                default_pkg = infer_pkg_for_filename(fn)
                pkgs = _normalize_pkg_list(doc.get("pkg")) or ([default_pkg] if default_pkg else [])
                _walk_extract_access(doc, doc.get("config") or {}, pkgs, out, exempt, refs)
                for r in refs:
                    queue.append(r)

        _INDEX_CACHE = (time.time(), out)
        return out


def _user_has_pkg_access(required_pkgs: list[str], user: AuthUser) -> bool:
    active = {str(p).lower() for p in user.active_pkgs}
    if "rrb" in active:
        active.add("railway")
    if "railway" in active:
        active.add("rrb")
    return bool(
        user.is_paid
        and (not required_pkgs or "all" in active or any(p.lower() in active for p in required_pkgs))
    )


def _meta_effective_type(meta: dict[str, Any]) -> str:
    """Real paid/free status of a manifest.

    C2: the RRB->SSC/Railway migration scripts wrote `meta.type: "free"` into
    every test manifest while parking the real status in `catalogType` (which
    nothing read). Always honour `catalogType` when present.
    """
    raw = str(meta.get("catalogType") or meta.get("type") or "").strip().lower()
    return "paid" if raw == "paid" else "free"


def _strictest_part_policy(
    access_map: dict[str, tuple[str, list[str]]],
    base_id: str,
) -> tuple[str, list[str]] | None:
    """C2 guard for partitioned series: a base-ID request spans ALL parts.

    The access index registers only `{base}-part-N` ids for partitioned
    (compact-spec) series, so the bare base id used to fall through to the
    manifest-type fallback — which the migration scripts had flattened to
    "free" — granting every paid part for free. When any part of the series is
    paid, the base id must be at least as strict as that part.
    """
    prefix = f"{str(base_id).lower()}-part-"
    saw_any_part = False
    saw_paid = False
    paid_pkgs: list[str] = []
    for pid, (p_type, p_pkgs) in access_map.items():
        if pid.startswith(prefix):
            saw_any_part = True
            if p_type == "paid":
                saw_paid = True
                if p_pkgs:
                    paid_pkgs = p_pkgs
    if saw_any_part and saw_paid:
        return "paid", paid_pkgs
    if saw_any_part:
        return "free", []
    return None


async def enforce_effective_quiz_access(
    quiz_id: str,
    man: dict[str, Any],
    user: AuthUser,
    resolved_section: str | None = None,
) -> tuple[str, list[str]]:
    """Enforce access and return the resolved policy for derivative tests."""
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

    clean_q = "".join(c for c in str(quiz_id or "") if c.isalnum() or c in ("-", "_"))
    # Custom mocks & AI builder mocks handle their own ownership/tier rules
    if clean_q.startswith("CUSTOM-") or str(meta.get("attemptsKey") or "").lower() == "ai-builder":
        from app.services.attempt_scoring import enforce_quiz_access

        enforce_quiz_access(man, user)
        checked = set()
        for src in (man.get("sources") or {}).values():
            key = (src["id"], src["section"])
            if key in checked:
                continue
            checked.add(key)
            if src["id"].startswith("CUSTOM-"):
                raise HTTPException(403, "Nested custom mocks are not supported")
            enforce_quiz_access({"meta": {"type": src["access"], "pkg": src["packages"]}}, user)
            await enforce_effective_quiz_access(src["id"], {"meta": src["meta"]}, user, src["section"])
        return _meta_effective_type(meta), _normalize_pkg_list(meta.get("pkg"))

    if clean_q.startswith("BANK-") and meta.get("board") in ("ssc", "railway", "english", "ga") and meta.get("id") == clean_q:
        packages = [meta["board"]] if meta["board"] in ("ssc", "railway") else []
        if not _user_has_pkg_access(packages, user):
            raise HTTPException(402, "Premium pass required")
        return "paid", packages

    base_id = str(meta.get("id") or clean_q)
    effective_id = clean_q
    if resolved_section:
        sec_slug = resolved_section.replace(" ", "").lower()
        if not effective_id.lower().endswith(f"-{sec_slug}"):
            effective_id = f"{base_id}-{sec_slug}"

    # Look up policy in dynamic catalog access index
    access_map = await get_catalog_access_index()
    entry = (
        access_map.get(effective_id.lower())
        or access_map.get(clean_q.lower())
        or access_map.get(base_id.lower())
    )

    # Check explicit PART-N demo rule on partitioned topics (parts 1..2 are FREE DEMO, 3+ PAID)
    m_part = re.search(r"(?:^|-)part-(\d+)$", effective_id, re.I)
    if m_part:
        part_num = int(m_part.group(1))
        exempt = is_exempt_catalog(base_id) or base_id.upper().startswith("SSC-VOCAB") or base_id.upper().startswith("CA-")
        if not exempt:
            if entry is not None:
                eff_type, req_pkgs = entry
            else:
                # Fail closed: beyond the demo count, or when the manifest's real
                # (catalog) type is paid, a part is paid even if unindexed.
                eff_type = (
                    "paid"
                    if (part_num > FREE_DEMO_PER_SERIES or _meta_effective_type(meta) == "paid")
                    else "free"
                )
                req_pkgs = _normalize_pkg_list(meta.get("pkg")) or [infer_pkg_for_filename(base_id)]
        else:
            eff_type = "free"
            req_pkgs = []
    elif entry is not None:
        eff_type, req_pkgs = entry
    else:
        # Unindexed quiz: honour the manifest's REAL type (catalogType first —
        # C2: `type` was flattened to "free" by the migration scripts), and
        # never let a partitioned series' bare base id undercut its paid parts.
        if is_exempt_catalog(base_id) or is_exempt_catalog(clean_q):
            eff_type = "free"
            req_pkgs = []
        else:
            eff_type = _meta_effective_type(meta)
            req_pkgs = _normalize_pkg_list(meta.get("pkg"))
            if eff_type != "paid":
                part_policy = _strictest_part_policy(access_map, base_id)
                if part_policy is not None:
                    eff_type, part_pkgs = part_policy
                    if eff_type == "paid" and part_pkgs:
                        req_pkgs = part_pkgs
            else:
                req_pkgs = req_pkgs or [infer_pkg_for_filename(base_id)]

    if eff_type == "paid" and not _user_has_pkg_access(req_pkgs, user):
        raise HTTPException(
            status_code=402,
            detail="Premium pass required",
            headers={"X-SP-Pkg": ",".join(req_pkgs)},
        )
    return eff_type, req_pkgs
