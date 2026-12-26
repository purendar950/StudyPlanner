"""Versioned public catalogue and admin updates. Never request static files from B2."""
from __future__ import annotations

from functools import lru_cache
import gzip
from pathlib import Path
import json
import os
from threading import Lock
import time
from typing import Any
import urllib.error
import urllib.request

from fastapi.concurrency import run_in_threadpool

from app.core.b2 import b2_storage
from app.core.config import get_settings
from app.core.supabase_db import db

DEFAULT_PUBLIC_CDN_BASE = "https://cdn.jsdelivr.net/gh/purendar950/StudyPlanner@main/b2-seed/public"
_CACHE_LOCK = Lock()
_MEM_CACHE: dict[str, tuple[float, Any]] = {}
_MAX_CACHE_ITEMS = 400


@lru_cache(maxsize=1)
def public_snapshot() -> dict:
    with gzip.open(Path(__file__).resolve().parents[1] / "data" / "catalog.json.gz", "rt") as f:
        return json.load(f)


async def runtime_items() -> list[dict]:
    return await db.select_all("catalog_runtime_items", select="id,board,exam,src_file,kind,quiz_type,pkg,entry")


async def read_flags():
    if not get_settings().catalog_overlay:
        return await b2_storage.get_json("public", "catalog/app-flags.json", ttl=600)
    rows, _ = await db.select("sp_catalog_docs", filters={"id": "eq.catalog/app-flags.json"}, limit=1)
    return rows[0]["doc"] if rows else {}


def _cdn_base() -> str:
    return (os.environ.get("CATALOG_CDN_BASE") or DEFAULT_PUBLIC_CDN_BASE).strip().rstrip("/")


def _fetch_cdn_sync(clean_key: str) -> Any | None:
    base = _cdn_base()
    if not base or not base.startswith("https://"):
        return None
    url = f"{base}/{clean_key}"
    req = urllib.request.Request(
        url,
        headers={"Accept": "application/json", "User-Agent": "StudyPlanner-Catalog/1.0"},
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=6.0) as res:
            if res.status == 200:
                return json.loads(res.read().decode("utf-8"))
    except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, ValueError):
        return None
    except Exception:
        return None
    return None


def _get_public_json_sync(key: str, ttl: int = 1800) -> Any:
    clean_key = key.lstrip("/")
    now = time.time()
    with _CACHE_LOCK:
        hit = _MEM_CACHE.get(clean_key)
        if hit and (now - hit[0]) < ttl:
            return hit[1]

    # 1. Local seed inside deployment/dev workspace (0 network, 0 B2)
    settings = get_settings()
    local_file = settings.fallback_root / "public" / clean_key
    if local_file.is_file():
        data = json.loads(local_file.read_text(encoding="utf-8"))
        with _CACHE_LOCK:
            if len(_MEM_CACHE) > _MAX_CACHE_ITEMS:
                _MEM_CACHE.clear()
            _MEM_CACHE[clean_key] = (now, data)
        return data

    data = public_snapshot()["docs"].get(clean_key)
    if data is None:
        data = _fetch_cdn_sync(clean_key)
    if data is None:
        raise FileNotFoundError(clean_key)
    with _CACHE_LOCK:
        if len(_MEM_CACHE) > _MAX_CACHE_ITEMS:
            _MEM_CACHE.clear()
        _MEM_CACHE[clean_key] = (now, data)
    return data


async def get_public_json(key: str, ttl: int = 1800) -> Any:
    if not key.startswith("catalog/") or ".." in key or "\\" in key:
        raise FileNotFoundError(key)
    if get_settings().catalog_overlay:
        rows, _ = await db.select("sp_catalog_docs", filters={"id": db.eq_(key)}, limit=1)
        if rows:
            return rows[0]["doc"]
    return await run_in_threadpool(_get_public_json_sync, key, ttl)


def purge_public_catalog_cache(prefix: str | None = None) -> int:
    with _CACHE_LOCK:
        if not prefix:
            n = len(_MEM_CACHE)
            _MEM_CACHE.clear()
            return n
        clean = prefix.lstrip("/")
        victims = [k for k in _MEM_CACHE if k.startswith(clean)]
        for k in victims:
            _MEM_CACHE.pop(k, None)
        return len(victims)
