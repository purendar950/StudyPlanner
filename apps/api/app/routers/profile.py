import asyncio
from datetime import datetime, timezone
import re
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.core.config import get_settings
from app.core.security import AuthUser, invalidate_user_cache, require_fresh_user, require_user
from app.core.supabase_db import db

router = APIRouter(prefix="/api/profile", tags=["profile"])


class UpdateProfileReq(BaseModel):
    username: str | None = None
    full_name: str | None = None
    email: str | None = None
    mobile: str | None = None


def _clean_mobile(raw: str | None) -> str | None:
    if raw is None:
        return None
    digits = re.sub(r"\D+", "", raw)
    if not digits:
        return ""
    if len(digits) > 10 and digits.startswith("91"):
        digits = digits[-10:]
    if len(digits) != 10:
        raise HTTPException(status_code=400, detail="Enter a valid 10-digit mobile number.")
    return digits


def _clean_username(raw: str | None) -> str | None:
    if raw is None:
        return None
    u = raw.strip()
    if not u:
        raise HTTPException(status_code=400, detail="Username cannot be empty.")
    if not re.fullmatch(r"[A-Za-z0-9_.-]{3,30}", u):
        raise HTTPException(status_code=400, detail="Username must be 3–30 chars (letters, numbers, _ . -).")
    return u


def _clean_email(raw: str | None) -> str | None:
    if raw is None:
        return None
    e = raw.strip().lower()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", e):
        raise HTTPException(status_code=400, detail="Enter a valid email address.")
    return e


async def _update_auth_user(user_id: str, email: str | None = None, metadata: dict[str, Any] | None = None) -> None:
    settings = get_settings()
    if not settings.supabase_url or not settings.supabase_service_role_key:
        return
    body: dict[str, Any] = {}
    if email:
        body["email"] = email
        body["email_confirm"] = True
    if metadata:
        body["user_metadata"] = metadata
    if not body:
        return
    client = await db.get_client()
    res = await client.put(
        f"{settings.supabase_url.rstrip('/')}/auth/v1/admin/users/{user_id}",
        headers={
            "apikey": settings.supabase_service_role_key,
            "Authorization": f"Bearer {settings.supabase_service_role_key}",
            "Content-Type": "application/json",
        },
        json=body,
        timeout=15.0,
    )
    if res.status_code >= 400:
        detail = res.text[:180]
        try:
            detail = res.json().get("msg") or res.json().get("message") or detail
        except Exception:
            pass
        raise HTTPException(status_code=400, detail=f"Auth update rejected: {detail}")


@router.get("/me")
async def get_my_profile(user: AuthUser = Depends(require_fresh_user)):
    (prof_rows, _), (passes_rows, _), (pkg_rows, _), (pay_rows, _) = await asyncio.gather(
        db.select(
            "profiles",
            select="id,email,username,full_name,mobile,role,is_paid,expires_at,created_at",
            filters={"id": f"eq.{user.id}"},
            limit=1,
        ),
        db.select(
            "user_passes",
            select="id,package_id,exp,packages(id,name,package_items(pkg))",
            filters={"user_id": f"eq.{user.id}"},
            order="exp.desc",
        ),
        db.select(
            "packages",
            select="id,name,package_items(pkg),package_plans(id,plan_name,duration_days,price_inr,sale_price,sale_till,is_active)",
            order="created_at.asc",
        ),
        db.select(
            "payments",
            select="id,plan_id,order_id,amount_paid,status,created_at,package_plans(plan_name,duration_days,package_id)",
            filters={"user_id": f"eq.{user.id}"},
            order="created_at.desc",
            limit=50,
        ),
    )
    prof = prof_rows[0] if prof_rows else {
        "id": user.id,
        "email": user.email,
        "username": "",
        "full_name": "",
        "mobile": "",
        "role": user.role,
        "is_paid": False,
        "expires_at": None,
        "created_at": None,
    }

    passes_rows_iter = passes_rows
    now_s = int(datetime.now(timezone.utc).timestamp())
    passes: list[dict[str, Any]] = []
    for up in passes_rows_iter:
        pkg_info = up.get("packages") or {}
        items = [
            str(x.get("pkg") or "").strip()
            for x in (pkg_info.get("package_items") or [])
            if isinstance(x, dict) and x.get("pkg")
        ]
        exp_iso = up.get("exp")
        exp_ts = 0
        if exp_iso:
            try:
                exp_ts = int(datetime.fromisoformat(str(exp_iso).replace("Z", "+00:00")).timestamp())
            except Exception:
                exp_ts = 0
        passes.append(
            {
                "id": str(up.get("package_id") or ""),
                "name": str(pkg_info.get("name") or up.get("package_id") or "Pass"),
                "exp": exp_ts,
                "expIso": exp_iso,
                "active": exp_ts > now_s,
                "includes": sorted(set(items)),
            }
        )

    catalog_packages: list[dict[str, Any]] = []
    for pk in pkg_rows:
        catalog_packages.append(
            {
                "id": pk.get("id"),
                "name": pk.get("name"),
                "includes": sorted(
                    {
                        str(x.get("pkg") or "")
                        for x in (pk.get("package_items") or [])
                        if isinstance(x, dict) and x.get("pkg")
                    }
                ),
                "plans": [pl for pl in (pk.get("package_plans") or []) if pl.get("is_active", True)],
            }
        )

    receipts: list[dict[str, Any]] = []
    for py in pay_rows:
        pl = py.get("package_plans") or {}
        receipts.append(
            {
                "id": py.get("id"),
                "orderId": py.get("order_id") or str(py.get("id") or "")[:12].upper(),
                "planId": py.get("plan_id"),
                "planName": pl.get("plan_name") or py.get("plan_id") or "StudyPlanner Pass",
                "durationDays": pl.get("duration_days"),
                "amount": float(py.get("amount_paid") or 0),
                "status": py.get("status") or "paid",
                "createdAt": py.get("created_at"),
            }
        )

    return {
        "profile": prof,
        "passes": passes,
        "catalogPackages": catalog_packages,
        "payments": receipts,
    }


@router.patch("/me")
async def update_my_profile(body: UpdateProfileReq, user: AuthUser = Depends(require_user)):
    updates: dict[str, Any] = {}
    auth_meta: dict[str, Any] = {}

    if body.username is not None:
        clean_u = _clean_username(body.username)
        dup_u, _ = await db.select(
            "profiles",
            select="id",
            filters={"username": f"ilike.{clean_u}", "id": f"neq.{user.id}"},
            limit=1,
        )
        if dup_u:
            raise HTTPException(status_code=409, detail="That username is already taken.")
        updates["username"] = clean_u
        auth_meta["username"] = clean_u

    if body.full_name is not None:
        fn = body.full_name.strip()
        if not fn:
            raise HTTPException(status_code=400, detail="Full name cannot be empty.")
        updates["full_name"] = fn[:80]
        auth_meta["full_name"] = fn[:80]

    if body.mobile is not None:
        clean_m = _clean_mobile(body.mobile)
        if clean_m:
            dup_m, _ = await db.select(
                "profiles",
                select="id",
                filters={"mobile": f"eq.{clean_m}", "id": f"neq.{user.id}"},
                limit=1,
            )
            if dup_m:
                raise HTTPException(status_code=409, detail="That mobile number is already linked to another account.")
        updates["mobile"] = clean_m or None
        auth_meta["mobile"] = clean_m or ""

    new_email = None
    if body.email is not None:
        new_email = _clean_email(body.email)
        dup_e, _ = await db.select(
            "profiles",
            select="id",
            filters={"email": f"ilike.{new_email}", "id": f"neq.{user.id}"},
            limit=1,
        )
        if dup_e:
            raise HTTPException(status_code=409, detail="That email address is already linked to another account.")
        updates["email"] = new_email

    if not updates:
        raise HTTPException(status_code=400, detail="No profile fields provided.")

    if new_email or auth_meta:
        await _update_auth_user(user.id, email=new_email, metadata=auth_meta or None)

    updates["updated_at"] = datetime.now(timezone.utc).isoformat()
    rows = await db.update("profiles", {"id": f"eq.{user.id}"}, updates)
    invalidate_user_cache(user.id)
    return {"ok": True, "profile": rows[0] if rows else updates}


@router.get("/payments")
async def get_my_payments(user: AuthUser = Depends(require_fresh_user)):
    data = await get_my_profile(user)
    return {"ok": True, "payments": data["payments"]}


@router.delete("/me")
async def delete_my_account(user: AuthUser = Depends(require_user)):
    settings = get_settings()
    if not settings.supabase_url or not settings.supabase_service_role_key:
        raise HTTPException(status_code=503, detail="Account deletion service is not configured.")
    client = await db.get_client()
    res = await client.delete(
        f"{settings.supabase_url.rstrip('/')}/auth/v1/admin/users/{user.id}",
        headers={
            "apikey": settings.supabase_service_role_key,
            "Authorization": f"Bearer {settings.supabase_service_role_key}",
        },
        timeout=15.0,
    )
    if res.status_code >= 400:
        raise HTTPException(status_code=502, detail="Could not delete user account cleanly.")
    invalidate_user_cache(user.id)
    return {"ok": True}
