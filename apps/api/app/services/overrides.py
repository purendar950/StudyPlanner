import asyncio
import json
import time
from typing import Any

from fastapi import HTTPException
import httpx

from app.core.b2 import b2_storage
from app.core.supabase_db import db

OVERRIDES_KEY = "overrides/question-overrides.json"
OVERRIDES_CACHE_TTL_SEC = 600.0
_overrides_lock = asyncio.Lock()
_overrides_cache: tuple[float, dict[str, dict[str, Any]]] | None = None


def invalidate_overrides_cache() -> None:
    """Clear the merged in-process question overrides cache after admin writes."""
    global _overrides_cache
    _overrides_cache = None


def _is_missing_table_error(exc: httpx.HTTPStatusError) -> bool:
    if exc.response is None:
        return False
    if exc.response.status_code == 404:
        return True
    txt = exc.response.text or ""
    return "PGRST205" in txt or "42P01" in txt


async def _load_b2_overrides(fresh: bool = False) -> dict[str, dict[str, Any]]:
    try:
        doc = await b2_storage.get_json("private", OVERRIDES_KEY, ttl=(0 if fresh else 600))
    except FileNotFoundError:
        return {}
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Question overrides storage unavailable: {exc}",
        ) from exc

    if not isinstance(doc, dict):
        raise HTTPException(
            status_code=503,
            detail="Question overrides document in storage is malformed.",
        )
    return {str(k): v for k, v in doc.items() if isinstance(v, dict)}


async def _load_pg_overrides() -> tuple[bool, dict[str, dict[str, Any]]]:
    try:
        rows, _ = await db.select(
            "question_overrides",
            select="quid,patch,pack_key,reason,updated_by,updated_at",
            limit=2000,
        )
    except httpx.HTTPStatusError as exc:
        if _is_missing_table_error(exc):
            return False, {}
        raise
    out: dict[str, dict[str, Any]] = {}
    for r in rows:
        quid = str(r.get("quid") or "")
        if not quid:
            continue
        out[quid] = {
            "patch": r.get("patch") if isinstance(r.get("patch"), dict) else {},
            "pack_key": r.get("pack_key") or "",
            "reason": r.get("reason") or "",
            "updated_by": r.get("updated_by") or "",
            "updated_at": r.get("updated_at") or "",
        }
    return True, out


async def load_overrides(fresh: bool = False) -> dict[str, dict[str, Any]]:
    """Load merged question overrides from Postgres (when provisioned) + strict B2 JSON."""
    global _overrides_cache
    if not fresh and _overrides_cache is not None:
        ts, cached_doc = _overrides_cache
        if (time.monotonic() - ts) < OVERRIDES_CACHE_TTL_SEC:
            return cached_doc

    async with _overrides_lock:
        if not fresh and _overrides_cache is not None:
            ts, cached_doc = _overrides_cache
            if (time.monotonic() - ts) < OVERRIDES_CACHE_TTL_SEC:
                return cached_doc

        pg_res, b2_res = await asyncio.gather(
            _load_pg_overrides(),
            _load_b2_overrides(fresh=fresh),
            return_exceptions=True,
        )
        if isinstance(pg_res, BaseException):
            raise pg_res
        has_pg, pg_doc = pg_res
        if isinstance(b2_res, BaseException):
            if isinstance(b2_res, HTTPException) and has_pg and not fresh:
                _overrides_cache = (time.monotonic(), pg_doc)
                return pg_doc
            raise b2_res

        merged = {**b2_res, **pg_doc}
        _overrides_cache = (time.monotonic(), merged)
        return merged


async def upsert_override(quid: str, record: dict[str, Any], actor_id: str | None = None) -> None:
    """Persist a single question override atomically to Postgres (if provisioned) and strict B2."""
    pg_ok = False
    try:
        await db.insert(
            "question_overrides",
            {
                "quid": quid,
                "patch": record.get("patch") or {},
                "pack_key": str(record.get("pack_key") or ""),
                "reason": str(record.get("reason") or ""),
                "updated_by": str(record.get("updated_by") or ""),
                "updated_by_id": actor_id,
                "updated_at": str(record.get("updated_at") or ""),
            },
            upsert=True,
        )
        pg_ok = True
    except httpx.HTTPStatusError as exc:
        if not _is_missing_table_error(exc):
            raise

    if pg_ok:
        invalidate_overrides_cache()
    try:
        b2_doc = await _load_b2_overrides(fresh=True)
        b2_doc[quid] = record
        raw = json.dumps(b2_doc, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        await b2_storage.upload_bytes("private", OVERRIDES_KEY, raw, "application/json")
        b2_storage.purge_cache(OVERRIDES_KEY)
        invalidate_overrides_cache()
    except HTTPException:
        if not pg_ok:
            raise


async def delete_override(quid: str) -> None:
    """Delete a question override from Postgres and/or strict B2 storage."""
    removed_pg = False
    try:
        existing, _ = await db.select(
            "question_overrides",
            select="quid",
            filters={"quid": f"eq.{quid}"},
            limit=1,
        )
        if existing:
            await db.delete("question_overrides", {"quid": f"eq.{quid}"})
            removed_pg = True
    except httpx.HTTPStatusError as exc:
        if not _is_missing_table_error(exc):
            raise

    b2_doc = await _load_b2_overrides(fresh=True)
    removed_b2 = False
    if quid in b2_doc:
        del b2_doc[quid]
        raw = json.dumps(b2_doc, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        await b2_storage.upload_bytes("private", OVERRIDES_KEY, raw, "application/json")
        b2_storage.purge_cache(OVERRIDES_KEY)
        removed_b2 = True

    if removed_pg or removed_b2:
        invalidate_overrides_cache()

    if not removed_pg and not removed_b2:
        raise HTTPException(status_code=404, detail="Override not found")
