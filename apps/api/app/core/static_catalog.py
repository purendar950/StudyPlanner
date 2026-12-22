"""Static public catalog loader: serves public exam/board JSON from local seed -> jsDelivr CDN -> B2 fallback."""
from __future__ import annotations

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

DEFAULT_PUBLIC_CDN_BASE = "https://cdn.jsdelivr.net/gh/purendar950/StudyPlanner@main/b2-seed/public"
_CACHE_LOCK = Lock()
_MEM_CACHE: dict[str, tuple[float, Any]] = {}
_MAX_CACHE_ITEMS = 400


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

    # 2. Public GitHub + jsDelivr CDN (0 B2 Class B transactions)
    cdn_data = _fetch_cdn_sync(clean_key)
    if cdn_data is not None:
        with _CACHE_LOCK:
            if len(_MEM_CACHE) > _MAX_CACHE_ITEMS:
                _MEM_CACHE.clear()
            _MEM_CACHE[clean_key] = (now, cdn_data)
        return cdn_data

    # 3. Runtime-created public file fallback via B2
    data = b2_storage._get_json_sync("public", clean_key, ttl=ttl)
    with _CACHE_LOCK:
        if len(_MEM_CACHE) > _MAX_CACHE_ITEMS:
            _MEM_CACHE.clear()
        _MEM_CACHE[clean_key] = (now, data)
    return data


async def get_public_json(key: str, ttl: int = 1800) -> Any:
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
