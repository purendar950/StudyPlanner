from collections import OrderedDict
from dataclasses import dataclass
from datetime import datetime, timezone
import time
import jwt
from fastapi import Depends, Header, HTTPException

from app.core.config import get_settings
from app.core.supabase_db import db

ENTITLEMENT_CACHE_TTL_SECONDS = 30.0
_MAX_CACHE_ENTRIES = 2000
JWKS_TTL_SECONDS = 600.0
_JWKS_ALGS = {"ES256", "RS256"}
_jwks: dict[str, jwt.PyJWK] = {}
_jwks_fetched_at = float("-inf")
_user_cache: OrderedDict[str, tuple[float, "AuthUser"]] = OrderedDict()


def invalidate_user_cache(user_id: str) -> None:
    """Drop cached profile/entitlement entry for user_id after pass, role, or profile mutations."""
    _user_cache.pop(str(user_id), None)


@dataclass
class AuthUser:
    id: str
    email: str
    username: str
    full_name: str
    role: str
    is_paid: bool
    passes: list[dict]
    active_pkgs: set[str]


def _parse_ts(val: str | None) -> int:
    if not val:
        return 0
    try:
        dt = datetime.fromisoformat(val.replace("Z", "+00:00"))
        return int(dt.timestamp())
    except Exception:
        return 0


async def _signing_key(kid: str) -> jwt.PyJWK | None:
    """Supabase public key for kid, or None when it is unknown or the keys cannot be fetched."""
    global _jwks, _jwks_fetched_at
    now = time.monotonic()
    if now - _jwks_fetched_at > JWKS_TTL_SECONDS:
        _jwks_fetched_at = now
        try:
            keys = await db.fetch_jwks()
            _jwks = {k["kid"]: jwt.PyJWK(k) for k in keys if k.get("kid") and k.get("alg") in _JWKS_ALGS}
        except Exception:
            _jwks_fetched_at = now - JWKS_TTL_SECONDS + 30
    return _jwks.get(kid)


async def _decode_supabase_jwt(token: str) -> str:
    settings = get_settings()
    try:
        header = jwt.get_unverified_header(token)
        alg = str(header.get("alg") or "").upper()
    except jwt.PyJWTError as exc:
        raise HTTPException(status_code=401, detail="Invalid or expired session") from exc

    if settings.supabase_jwt_secret and alg == "HS256":
        try:
            payload = jwt.decode(
                token,
                settings.supabase_jwt_secret,
                algorithms=["HS256"],
                options={"verify_aud": False},
            )
            sub = payload.get("sub")
            if sub:
                return str(sub)
        except jwt.PyJWTError as exc:
            raise HTTPException(status_code=401, detail="Invalid or expired session") from exc

    if alg in _JWKS_ALGS and header.get("kid"):
        key = await _signing_key(str(header["kid"]))
        if key is not None and key.algorithm_name == alg:
            try:
                payload = jwt.decode(
                    token,
                    key,
                    algorithms=[alg],
                    audience="authenticated",
                    issuer=f"{settings.supabase_url.rstrip('/')}/auth/v1",
                    leeway=10,
                    options={"require": ["exp", "sub"]},
                )
                return str(payload["sub"])
            except jwt.PyJWTError as exc:
                raise HTTPException(status_code=401, detail="Invalid or expired session") from exc

    user_obj = await db.verify_token_remote(token)
    if not user_obj or not user_obj.get("id"):
        raise HTTPException(status_code=401, detail="Invalid or expired session")
    return str(user_obj["id"])


async def load_user_with_passes(user_id: str, *, use_cache: bool = True) -> AuthUser:
    uid = str(user_id)
    now_mono = time.monotonic()
    if use_cache:
        cached = _user_cache.get(uid)
        if cached is not None:
            ts, cached_user = cached
            if (now_mono - ts) < ENTITLEMENT_CACHE_TTL_SECONDS:
                _user_cache.move_to_end(uid)
                return cached_user
            _user_cache.pop(uid, None)

    rows, _ = await db.select(
        "profiles",
        select="id,email,username,full_name,role,is_paid,expires_at,user_passes(package_id,exp,packages(name,package_items(pkg)))",
        filters={"id": f"eq.{uid}"},
        limit=1,
    )
    if not rows:
        _user_cache.pop(uid, None)
        raise HTTPException(status_code=401, detail="User profile not found")

    row = rows[0]
    now_s = int(datetime.now(timezone.utc).timestamp())
    passes: list[dict] = []
    active_pkgs: set[str] = set()

    all_access_ids = {"all", "all-access", "all-exams", "complete", "complete-all-exams", "pro-all"}
    for up in row.get("user_passes") or []:
        exp_s = _parse_ts(up.get("exp"))
        pkg_id = str(up.get("package_id") or "")
        pkg_meta = up.get("packages") or {}
        includes = sorted(
            [item["pkg"] for item in (pkg_meta.get("package_items") or []) if item.get("pkg")]
        )
        if pkg_id.strip().lower() in all_access_ids and "all" not in {x.lower() for x in includes}:
            includes = sorted(set(includes) | {"all"})
        passes.append({
            "id": pkg_id,
            "name": pkg_meta.get("name") or pkg_id,
            "exp": exp_s,
            "includes": includes,
        })
        if exp_s > now_s:
            active_pkgs.update(includes)

    legacy_exp = _parse_ts(row.get("expires_at"))
    legacy_paid = bool(row.get("is_paid")) and (legacy_exp == 0 or legacy_exp > now_s)
    is_paid = legacy_paid or any(p["exp"] > now_s for p in passes)

    raw_un = str(row.get("username") or "").strip()
    raw_fn = str(row.get("full_name") or "").strip()
    safe_un = (
        raw_un
        if raw_un and "@" not in raw_un
        else (raw_fn if raw_fn and "@" not in raw_fn else "Aspirant")
    )

    user_obj = AuthUser(
        id=str(row["id"]),
        email=row.get("email") or "",
        username=safe_un,
        full_name=row.get("full_name") or "",
        role=row.get("role") or "user",
        is_paid=is_paid,
        passes=passes,
        active_pkgs=active_pkgs,
    )
    _user_cache[uid] = (time.monotonic(), user_obj)
    _user_cache.move_to_end(uid)
    while len(_user_cache) > _MAX_CACHE_ENTRIES:
        _user_cache.popitem(last=False)
    return user_obj


async def _resolve_user(authorization: str | None, *, use_cache: bool) -> AuthUser:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Login required")
    token = authorization.split(" ", 1)[1].strip()
    if not token:
        raise HTTPException(status_code=401, detail="Login required")
    uid = await _decode_supabase_jwt(token)
    return await load_user_with_passes(uid, use_cache=use_cache)


async def require_user(authorization: str | None = Header(default=None)) -> AuthUser:
    return await _resolve_user(authorization, use_cache=True)


async def require_fresh_user(authorization: str | None = Header(default=None)) -> AuthUser:
    """Bypass entitlement/role cache for profile views and admin/owner mutations."""
    return await _resolve_user(authorization, use_cache=False)


async def optional_user(authorization: str | None = Header(default=None)) -> AuthUser | None:
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    try:
        return await require_user(authorization)
    except HTTPException:
        return None


async def require_admin(user: AuthUser = Depends(require_fresh_user)) -> AuthUser:
    if user.role not in ("admin", "owner"):
        raise HTTPException(status_code=403, detail="Admin access required")
    return user


async def require_owner(user: AuthUser = Depends(require_fresh_user)) -> AuthUser:
    if user.role != "owner":
        raise HTTPException(status_code=403, detail="Owner access required")
    return user
