from collections import OrderedDict, deque
import time
import hashlib
import os

from fastapi import HTTPException

from app.core.config import get_settings
from app.core.logging_utils import get_logger
from app.core.supabase_db import db

logger = get_logger("rate_limit")

_MEM_WINDOWS: dict[str, deque[float]] = {}
_MEM_MARKS: OrderedDict[str, float] = OrderedDict()


async def _redis_incr_window(key: str, window_sec: int) -> int | None:
    settings = get_settings()
    url = settings.upstash_redis_rest_url.strip().rstrip("/")
    token = settings.upstash_redis_rest_token.strip()
    if not url or not token:
        return None
    try:
        client = await db.get_client()
        res = await client.post(
            f"{url}/pipeline",
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
            json=[["INCR", key], ["EXPIRE", key, str(max(1, int(window_sec))), "NX"]],
            timeout=2.0,
        )
        if res.status_code != 200:
            return None
        arr = res.json()
        if isinstance(arr, list) and arr and isinstance(arr[0], dict):
            return int(arr[0].get("result") or 0)
    except Exception as exc:
        logger.warning("Rate limit backend unavailable (%s)", type(exc).__name__)
    return None


async def _redis_set_mark(key: str, ttl_sec: int) -> bool:
    settings = get_settings()
    url = settings.upstash_redis_rest_url.strip().rstrip("/")
    token = settings.upstash_redis_rest_token.strip()
    if not url or not token:
        return False
    try:
        client = await db.get_client()
        res = await client.post(
            f"{url}/set/{key}/1/EX/{max(1, int(ttl_sec))}",
            headers={"Authorization": f"Bearer {token}"},
            timeout=2.0,
        )
        return res.status_code == 200
    except Exception as exc:
        logger.warning("Upstash set_mark fallback to memory: %s", exc)
        return False


async def _redis_has_mark(key: str) -> bool | None:
    settings = get_settings()
    url = settings.upstash_redis_rest_url.strip().rstrip("/")
    token = settings.upstash_redis_rest_token.strip()
    if not url or not token:
        return None
    try:
        client = await db.get_client()
        res = await client.get(
            f"{url}/get/{key}",
            headers={"Authorization": f"Bearer {token}"},
            timeout=2.0,
        )
        if res.status_code != 200:
            return None
        data = res.json()
        return data.get("result") is not None
    except Exception:
        return None


_SHARED = {"login_ip", "login_id", "reset_ip", "reset_id", "upi_submit", "coupon_check",
           "support_send", "ai_chat", "ai_models", "ai_cfg_save"}


async def _shared_hits(key: str, seconds: int) -> int | None:
    """A single atomic Postgres call for expensive operations across instances."""
    try:
        client = await db.get_client()
        response = await client.post(
            db._rest_url("rpc/sp_hit_window"), headers=db._headers(),
            json={"p_key": hashlib.sha256(key.encode()).hexdigest(), "p_seconds": seconds},
            timeout=2.0,
        )
        response.raise_for_status()
        return int(response.json())
    except Exception as exc:
        logger.warning("Shared counter unavailable, using local window (%s)", type(exc).__name__)
        return None


async def enforce_rate_limit(
    bucket: str,
    key: str,
    limit: int,
    window_sec: float,
    detail: str = "Too many requests. Please slow down and try again.",
) -> None:
    """Use Upstash if configured, otherwise share sensitive limits through Postgres."""
    full_key = f"rl:{bucket}:{key}"
    redis_count = await _redis_incr_window(full_key, int(window_sec))
    if redis_count is None and bucket in _SHARED and (os.getenv("VERCEL_ENV") == "production" or get_settings().app_env.lower() in {"production", "prod"}):
        redis_count = await _shared_hits(full_key, int(window_sec))
    if redis_count is not None:
        if redis_count > limit:
            raise HTTPException(status_code=429, detail=detail)
        return

    now = time.monotonic()
    q = _MEM_WINDOWS.get(full_key)
    if q is None:
        q = deque()
        _MEM_WINDOWS[full_key] = q
    cutoff = now - window_sec
    while q and q[0] < cutoff:
        q.popleft()
    if len(q) >= limit:
        raise HTTPException(status_code=429, detail=detail)
    q.append(now)

    if len(_MEM_WINDOWS) > 5000:
        stale = [k for k, v in list(_MEM_WINDOWS.items())[:1000] if not v or v[-1] < cutoff]
        for k in stale:
            _MEM_WINDOWS.pop(k, None)


async def mark_key_ttl(key: str, ttl_sec: float = 600.0) -> None:
    now = time.monotonic()
    _MEM_MARKS[key] = now + ttl_sec
    _MEM_MARKS.move_to_end(key)
    while len(_MEM_MARKS) > 5000:
        _MEM_MARKS.popitem(last=False)
    await _redis_set_mark(f"mark:{key}", int(ttl_sec))


async def is_key_marked(key: str) -> bool:
    exp = _MEM_MARKS.get(key)
    if exp is not None:
        if time.monotonic() <= exp:
            return True
        _MEM_MARKS.pop(key, None)
    r_hit = await _redis_has_mark(f"mark:{key}")
    return bool(r_hit)
