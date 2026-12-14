from dataclasses import dataclass
from datetime import datetime, timezone
import jwt
from fastapi import Depends, Header, HTTPException

from app.core.config import get_settings
from app.core.supabase_db import db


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


async def _decode_supabase_jwt(token: str) -> str:
    settings = get_settings()
    if settings.supabase_jwt_secret:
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

    user_obj = await db.verify_token_remote(token)
    if not user_obj or not user_obj.get("id"):
        raise HTTPException(status_code=401, detail="Invalid or expired session")
    return str(user_obj["id"])


async def load_user_with_passes(user_id: str) -> AuthUser:
    rows, _ = await db.select(
        "profiles",
        select="id,email,username,full_name,role,is_paid,expires_at,user_passes(package_id,exp,packages(name,package_items(pkg)))",
        filters={"id": f"eq.{user_id}"},
        limit=1,
    )
    if not rows:
        raise HTTPException(status_code=401, detail="User profile not found")

    row = rows[0]
    now_s = int(datetime.now(timezone.utc).timestamp())
    passes: list[dict] = []
    active_pkgs: set[str] = set()

    for up in row.get("user_passes") or []:
        exp_s = _parse_ts(up.get("exp"))
        pkg_meta = up.get("packages") or {}
        includes = sorted(
            [item["pkg"] for item in (pkg_meta.get("package_items") or []) if item.get("pkg")]
        )
        passes.append({
            "id": str(up.get("package_id")),
            "name": pkg_meta.get("name") or str(up.get("package_id")),
            "exp": exp_s,
            "includes": includes,
        })
        if exp_s > now_s:
            active_pkgs.update(includes)

    legacy_exp = _parse_ts(row.get("expires_at"))
    legacy_paid = bool(row.get("is_paid")) and (legacy_exp == 0 or legacy_exp > now_s)
    is_paid = legacy_paid or any(p["exp"] > now_s for p in passes)

    return AuthUser(
        id=str(row["id"]),
        email=row.get("email") or "",
        username=row.get("username") or row.get("email") or "User",
        full_name=row.get("full_name") or "",
        role=row.get("role") or "user",
        is_paid=is_paid,
        passes=passes,
        active_pkgs=active_pkgs,
    )


async def require_user(authorization: str | None = Header(default=None)) -> AuthUser:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Login required")
    token = authorization.split(" ", 1)[1].strip()
    if not token:
        raise HTTPException(status_code=401, detail="Login required")
    uid = await _decode_supabase_jwt(token)
    return await load_user_with_passes(uid)


async def optional_user(authorization: str | None = Header(default=None)) -> AuthUser | None:
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    try:
        return await require_user(authorization)
    except HTTPException:
        return None


async def require_admin(user: AuthUser = Depends(require_user)) -> AuthUser:
    if user.role not in ("admin", "owner"):
        raise HTTPException(status_code=403, detail="Admin access required")
    return user


async def require_owner(user: AuthUser = Depends(require_user)) -> AuthUser:
    if user.role != "owner":
        raise HTTPException(status_code=403, detail="Owner access required")
    return user
