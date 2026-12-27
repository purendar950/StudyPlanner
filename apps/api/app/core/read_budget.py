"""Count origin requests only. Class B reservations are atomic across API instances when enabled."""
from collections import Counter
from contextvars import ContextVar
from datetime import datetime, timezone
import logging
from threading import Lock

from fastapi import HTTPException
import httpx

from app.core.config import get_settings
from app.core.supabase_db import db

feature = ContextVar("b2_feature", default="background")
_lock = Lock()
_counts = Counter()
_day = ""
_http = httpx.Client(timeout=5, follow_redirects=False)
log = logging.getLogger("storage")


def _today():
    return datetime.now(timezone.utc).date().isoformat()


def _reset():
    global _day
    today = _today()
    if _day != today:
        _counts.clear()
        _day = today


def record(event, n=1):
    with _lock:
        _reset()
        _counts[event] += n


def snapshot():
    with _lock:
        _reset()
        return {"utc_day": _day, "instance": dict(_counts), "shared": get_settings().b2_shared_budget}


def reserve(*, fallback=False):
    s = get_settings()
    if not fallback and getattr(s, "strg_enabled", False):
        record("strg_read")
        return
    route = feature.get()
    cap = {"background": 2000, "active": 2500}.get(route, 2250)
    if s.b2_shared_budget:
        try:
            res = _http.post(s.supabase_url.rstrip("/") + "/rest/v1/rpc/sp_reserve_read",
                             json={"category": route}, headers=db._headers())
            res.raise_for_status()
            used = int(res.json())
        except (httpx.HTTPError, ValueError, TypeError):
            record("budget_error")
            raise HTTPException(503, "Storage budget unavailable. Try again shortly.") from None
    else:
        # Local guard for single-instance installations. This is not an account-wide counter.
        with _lock:
            _reset()
            used = _counts["reserved"] + 1
            if used <= cap:
                _counts["reserved"] = used
    if used <= 0 or used > cap:
        record("blocked")
        raise HTTPException(503, "Daily storage allowance reserved for active tests. Try again later.")
    if used in (1500, 2000, 2250, 2500):
        log.warning("Storage read threshold %d reached", used)
    record("class_b." + route)
