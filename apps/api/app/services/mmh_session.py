"""Server-side MMH session storage.

The admin's MockMatrixHub password is never stored. Only the Supabase access
token (with its expiry) is kept in the private B2 bucket, so imports can call
MMH's authenticated test API until the token expires.
"""
from __future__ import annotations

import base64
import json
import time

import httpx

from app.core.b2 import b2_storage
from app.core.config import get_settings

SESSION_KEY = "catalog/mmh-session.json"


async def _http_post(url: str, headers: dict, json_body: dict, timeout: float = 30.0) -> httpx.Response:
    async with httpx.AsyncClient(follow_redirects=True) as client:
        return await client.post(url, headers=headers, json=json_body, timeout=timeout)


def _jwt_exp(token: str) -> int:
    try:
        payload = token.split(".")[1]
        payload += "=" * (-len(payload) % 4)
        return int(json.loads(base64.urlsafe_b64decode(payload)).get("exp") or 0)
    except Exception:
        return 0


async def save_session(
    token: str,
    expires_at: int,
    username: str,
    refresh_token: str = "",
) -> None:
    payload: dict = {"access_token": token, "expires_at": int(expires_at), "username": username}
    if refresh_token:
        payload["refresh_token"] = refresh_token
    raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    await b2_storage.upload_bytes("private", SESSION_KEY, raw, "application/json")
    b2_storage.purge_cache(SESSION_KEY)


async def load_session() -> dict | None:
    try:
        data = await b2_storage.get_json("private", SESSION_KEY, ttl=0)
    except Exception:      # missing file or B2 unavailable (cap, network)
        return None
    if not isinstance(data, dict) or not data.get("access_token"):
        return None
    return data


async def clear_session() -> None:
    await b2_storage.upload_bytes("private", SESSION_KEY, b"{}", "application/json")
    b2_storage.purge_cache(SESSION_KEY)


async def mmh_password_login(email: str, password: str) -> dict:
    """Sign in to MMH's Supabase auth and return the token info (not the password)."""
    s = get_settings()
    url = f"{s.mmh_auth_url.rstrip('/')}/auth/v1/token?grant_type=password"
    headers = {"apikey": s.mmh_anon_key, "Authorization": f"Bearer {s.mmh_anon_key}",
               "Content-Type": "application/json"}
    r = await _http_post(url, headers, {"email": email, "password": password})
    if r.status_code != 200:
        try:
            msg = r.json().get("error_description") or r.json().get("msg") or r.json().get("message")
        except Exception:
            msg = None
        raise ValueError(msg or f"MMH login failed (HTTP {r.status_code})")
    j = r.json()
    token = str(j.get("access_token") or "")
    if not token:
        raise ValueError("MMH login returned no access token")
    expires_at = int(j.get("expires_at") or 0) or _jwt_exp(token) or int(time.time()) + 3600
    refresh_token = str(j.get("refresh_token") or "")
    meta = ((j.get("user") or {}).get("user_metadata") or {})
    username = str(meta.get("username") or meta.get("full_name") or email.split("@")[0])
    out = {"access_token": token, "expires_at": expires_at, "username": username}
    if refresh_token:
        out["refresh_token"] = refresh_token
    return out


async def refresh_session(refresh_token: str, username: str = "") -> dict:
    """Exchange a Supabase refresh_token for a fresh access_token and persist rotation."""
    s = get_settings()
    if not refresh_token:
        raise ValueError("Missing MMH refresh token")
    url = f"{s.mmh_auth_url.rstrip('/')}/auth/v1/token?grant_type=refresh_token"
    headers = {
        "apikey": s.mmh_anon_key,
        "Authorization": f"Bearer {s.mmh_anon_key}",
        "Content-Type": "application/json",
    }
    r = await _http_post(url, headers, {"refresh_token": refresh_token})
    if r.status_code != 200:
        raise ValueError(f"MMH refresh failed (HTTP {r.status_code})")
    j = r.json()
    token = str(j.get("access_token") or "")
    if not token:
        raise ValueError("MMH refresh returned no access token")
    expires_at = int(j.get("expires_at") or 0) or _jwt_exp(token) or int(time.time()) + 3600
    new_refresh = str(j.get("refresh_token") or refresh_token)
    meta = ((j.get("user") or {}).get("user_metadata") or {})
    eff_user = str(meta.get("username") or meta.get("full_name") or username or "admin")
    await save_session(token, expires_at, eff_user, refresh_token=new_refresh)
    return {
        "access_token": token,
        "expires_at": expires_at,
        "username": eff_user,
        "refresh_token": new_refresh,
    }


async def ensure_valid_session(min_ttl_seconds: int = 90) -> dict | None:
    """Return an active MMH session, transparently refreshing expired tokens if refresh_token exists."""
    sess = await load_session()
    if not sess:
        return None
    now = int(time.time())
    if int(sess.get("expires_at") or 0) > now + min_ttl_seconds:
        return sess
    rt = str(sess.get("refresh_token") or "")
    if not rt:
        return None
    try:
        return await refresh_session(rt, str(sess.get("username") or ""))
    except Exception:
        return None
