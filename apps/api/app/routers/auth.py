import re
from typing import Any
from urllib.parse import urlparse

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from app.core.config import get_settings
from app.core.logging_utils import get_logger
from app.core.rate_limit import enforce_rate_limit
from app.core.supabase_db import db

router = APIRouter(prefix="/api/auth", tags=["auth"])
logger = get_logger("auth")

_USERNAME_RE = re.compile(r"^[A-Za-z0-9_.-]{3,30}$")


class LoginReq(BaseModel):
    identifier: str = Field(..., min_length=1, max_length=254)
    password: str = Field(..., min_length=1, max_length=200)


class ForgotPasswordReq(BaseModel):
    identifier: str = Field(..., min_length=1, max_length=254)
    redirect_to: str = Field(default="", max_length=300)


def _client_ip(request: Request) -> str:
    for hdr in ("x-vercel-forwarded-for", "cf-connecting-ip", "x-real-ip"):
        val = (request.headers.get(hdr) or "").strip()
        if val:
            return val.split(",")[-1].strip()[:64]
    xff_raw = (request.headers.get("x-forwarded-for") or "").strip()
    if xff_raw:
        parts = [p.strip() for p in xff_raw.split(",") if p.strip()]
        if parts:
            return parts[-1][:64]
    if request.client and request.client.host:
        return request.client.host[:64]
    return "unknown"


def _norm_key(raw: str) -> str:
    return raw.strip().lower()[:254]


async def _resolve_email_by_identifier(identifier: str) -> str | None:
    raw = identifier.strip()
    if not raw or "%" in raw:
        return None

    if "@" in raw:
        e = raw.lower()
        if len(e) > 254 or not re.fullmatch(r"[a-z0-9.!#$&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+", e):
            return None
        return e

    digits = re.sub(r"\D+", "", raw)
    if digits and len(digits) >= 10 and raw.lstrip("+").replace(" ", "").replace("-", "").isdigit():
        mobile = digits[-10:]
        rows, _ = await db.select(
            "profiles",
            select="email",
            filters={"mobile": db.eq_(mobile)},
            limit=1,
        )
        return str(rows[0]["email"]).strip().lower() if rows and rows[0].get("email") else None

    if _USERNAME_RE.fullmatch(raw):
        rows, _ = await db.select(
            "profiles",
            select="email",
            filters={"username": db.ilike_exact(raw)},
            limit=1,
        )
        return str(rows[0]["email"]).strip().lower() if rows and rows[0].get("email") else None

    return None


def _safe_redirect_url(raw_url: str, settings: Any) -> str | None:
    if not raw_url.strip():
        return None
    try:
        parsed = urlparse(raw_url.strip())
    except Exception:
        return None
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return None
    origin = f"{parsed.scheme}://{parsed.netloc}".lower()
    allowed = {o.rstrip("/").lower() for o in settings.cors_origin_list}
    allowed.update({"https://study-planner-sepia.vercel.app", "http://localhost:3000"})
    if origin not in allowed:
        return None
    path = parsed.path or "/reset-password"
    if path not in ("/reset-password", "/profile"):
        path = "/reset-password"
    return f"{origin}{path}"


@router.post("/login")
async def login_with_identifier(body: LoginReq, request: Request):
    settings = get_settings()
    if not settings.supabase_url or not settings.supabase_anon_key:
        raise HTTPException(status_code=503, detail="Authentication service is not configured.")

    ip = _client_ip(request)
    ident_key = _norm_key(body.identifier)
    await enforce_rate_limit(
        "login_ip", ip, limit=12, window_sec=60.0,
        detail="Too many authentication attempts. Please wait a minute and try again.",
    )
    await enforce_rate_limit(
        "login_id", ident_key, limit=6, window_sec=60.0,
        detail="Too many authentication attempts. Please wait a minute and try again.",
    )

    email = await _resolve_email_by_identifier(body.identifier)
    if not email:
        raise HTTPException(status_code=401, detail="Invalid login credentials.")

    client = await db.get_client()
    res = await client.post(
        f"{settings.supabase_url.rstrip('/')}/auth/v1/token?grant_type=password",
        headers={
            "apikey": settings.supabase_anon_key,
            "Content-Type": "application/json",
        },
        json={"email": email, "password": body.password},
        timeout=15.0,
    )
    if res.status_code != 200:
        try:
            err = res.json()
            msg = str(err.get("error_description") or err.get("msg") or "")
            if "not confirmed" in msg.lower():
                raise HTTPException(
                    status_code=403,
                    detail="Please confirm your email address from your inbox before signing in.",
                )
        except HTTPException:
            raise
        except Exception:
            pass
        raise HTTPException(status_code=401, detail="Invalid login credentials.")

    data = res.json() or {}
    access_token = data.get("access_token")
    refresh_token = data.get("refresh_token")
    if not access_token or not refresh_token:
        raise HTTPException(status_code=401, detail="Sign in did not return a valid session.")

    return {
        "ok": True,
        "access_token": access_token,
        "refresh_token": refresh_token,
        "expires_in": data.get("expires_in"),
        "token_type": data.get("token_type") or "bearer",
    }


@router.post("/forgot-password")
async def forgot_password(body: ForgotPasswordReq, request: Request):
    settings = get_settings()
    if not settings.supabase_url or not settings.supabase_anon_key:
        raise HTTPException(status_code=503, detail="Authentication service is not configured.")

    ip = _client_ip(request)
    ident_key = _norm_key(body.identifier)
    await enforce_rate_limit(
        "reset_ip", ip, limit=6, window_sec=300.0,
        detail="Too many password reset requests. Please try again later.",
    )
    await enforce_rate_limit(
        "reset_id", ident_key, limit=3, window_sec=300.0,
        detail="Too many password reset requests. Please try again later.",
    )

    email = await _resolve_email_by_identifier(body.identifier)
    if email:
        safe_redirect = _safe_redirect_url(body.redirect_to, settings)
        params = {"redirect_to": safe_redirect} if safe_redirect else None
        try:
            client = await db.get_client()
            await client.post(
                f"{settings.supabase_url.rstrip('/')}/auth/v1/recover",
                headers={
                    "apikey": settings.supabase_anon_key,
                    "Content-Type": "application/json",
                },
                params=params,
                json={"email": email},
                timeout=15.0,
            )
        except Exception as exc:
            logger.warning("Password recovery request failed for ip=%s: %s", ip, exc)

    return {
        "ok": True,
        "message": "If an account matches that identifier, a password reset link has been sent.",
    }
