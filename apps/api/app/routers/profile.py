import asyncio
from datetime import datetime, timezone
import re
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.core.config import get_settings
from app.core.security import AuthUser, invalidate_user_cache, require_fresh_user, require_user
from app.core.supabase_db import db
from app.services.billing_store import load_billing_config, load_orders_index

router = APIRouter(prefix="/api/profile", tags=["profile"])


class UpdateProfileReq(BaseModel):
    username: str | None = None
    full_name: str | None = None
    email: str | None = None
    mobile: str | None = None
    state: str | None = None
    target_exam: str | None = None
    onboarding_completed: bool | None = None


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
    if not e or "%" in e or len(e) > 254:
        raise HTTPException(status_code=400, detail="Enter a valid email address.")
    if not re.fullmatch(r"[a-z0-9.!#$&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+", e):
        raise HTTPException(status_code=400, detail="Enter a valid email address.")
    return e


async def _update_auth_user(user_id: str, metadata: dict[str, Any] | None = None) -> None:
    settings = get_settings()
    if not settings.supabase_url or not settings.supabase_service_role_key or not metadata:
        return
    body: dict[str, Any] = {"user_metadata": metadata}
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


def _clean_short_choice(raw: str | None, field_name: str, max_len: int = 80) -> str | None:
    if raw is None:
        return None
    val = " ".join(raw.strip().split())
    if not val:
        raise HTTPException(status_code=400, detail=f"{field_name} cannot be empty.")
    if len(val) > max_len:
        raise HTTPException(status_code=400, detail=f"{field_name} must be {max_len} characters or fewer.")
    return val


async def _fetch_profile_row_safe(user_id: str):
    try:
        return await db.select(
            "profiles",
            select="id,email,username,full_name,mobile,state,target_exam,onboarding_completed,role,is_paid,expires_at,created_at",
            filters={"id": f"eq.{user_id}"},
            limit=1,
        )
    except Exception:
        return await db.select(
            "profiles",
            select="id,email,username,full_name,mobile,role,is_paid,expires_at,created_at",
            filters={"id": f"eq.{user_id}"},
            limit=1,
        )


@router.get("/me")
async def get_my_profile(user: AuthUser = Depends(require_fresh_user)):
    (prof_rows, _), (passes_rows, _), (pkg_rows, _), (pay_rows, _) = await asyncio.gather(
        _fetch_profile_row_safe(user.id),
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
        "state": "",
        "target_exam": "",
        "onboarding_completed": False,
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
        pkg_id_str = str(up.get("package_id") or "")
        norm_items = sorted(set(items))
        if pkg_id_str.strip().lower() in {"all", "all-access", "all-exams", "complete", "complete-all-exams", "pro-all"} and "all" not in {x.lower() for x in norm_items}:
            norm_items = sorted(set(norm_items) | {"all"})
        passes.append(
            {
                "id": pkg_id_str,
                "name": str(pkg_info.get("name") or pkg_id_str or "Pass"),
                "exp": exp_ts,
                "expIso": exp_iso,
                "active": exp_ts > now_s,
                "includes": norm_items,
            }
        )

    billing_cfg = await load_billing_config(fresh=False)
    all_orders: dict[str, dict[str, Any]] = {}
    if pay_rows:
        try:
            all_orders = await load_orders_index(fresh=False)
        except Exception:
            all_orders = {}
    billing_plans_by_id = {str(p.get("id")): p for p in (billing_cfg.get("plans") or []) if p.get("id")}

    catalog_packages: list[dict[str, Any]] = []
    for pk in pkg_rows:
        enriched_plans: list[dict[str, Any]] = []
        for pl in (pk.get("package_plans") or []):
            if not pl.get("is_active", True):
                continue
            bp = billing_plans_by_id.get(str(pl.get("id") or ""))
            enriched_plans.append(
                {
                    **pl,
                    "mrp_inr": bp.get("mrp_inr") if bp else None,
                    "description": bp.get("description") if bp else "",
                    "badge": bp.get("badge") if bp else "",
                }
            )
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
                "plans": enriched_plans,
            }
        )

    # Ensure configured billing plans are always visible even if Supabase packages table is empty
    by_pkg_id = {str(c.get("id")): c for c in catalog_packages}
    for bp in billing_cfg.get("plans") or []:
        if not bp.get("is_active", True):
            continue
        pkg_id = str(bp.get("package_id") or "all-access")
        plan_entry = {
            "id": bp.get("id"),
            "plan_name": bp.get("plan_name"),
            "duration_days": bp.get("duration_days"),
            "price_inr": bp.get("price_inr"),
            "mrp_inr": bp.get("mrp_inr"),
            "description": bp.get("description") or "",
            "badge": bp.get("badge") or "",
            "is_active": True,
        }
        if pkg_id not in by_pkg_id:
            pkg_obj = {
                "id": pkg_id,
                "name": bp.get("package_name") or "Complete All-Exams Pass",
                "includes": list(bp.get("includes") or ["all"]),
                "plans": [plan_entry],
            }
            catalog_packages.append(pkg_obj)
            by_pkg_id[pkg_id] = pkg_obj
        else:
            existing_ids = {str(p.get("id")) for p in by_pkg_id[pkg_id].get("plans") or []}
            if str(bp.get("id")) not in existing_ids:
                by_pkg_id[pkg_id]["plans"].append(plan_entry)

    receipts: list[dict[str, Any]] = []
    for py in pay_rows:
        pl = py.get("package_plans") or {}
        oid = str(py.get("order_id") or str(py.get("id") or "")[:12].upper())
        ord_meta = all_orders.get(oid) or {}
        receipts.append(
            {
                "id": py.get("id"),
                "orderId": oid,
                "planId": py.get("plan_id"),
                "planName": ord_meta.get("plan_name") or pl.get("plan_name") or py.get("plan_id") or "StudyPlanner Pass",
                "durationDays": ord_meta.get("duration_days") or pl.get("duration_days"),
                "amount": float(py.get("amount_paid") or 0),
                "status": ord_meta.get("status") or py.get("status") or "paid",
                "utr": ord_meta.get("utr") or "",
                "couponCode": ord_meta.get("coupon_code") or "",
                "originalAmount": ord_meta.get("original_amount"),
                "discountAmount": ord_meta.get("discount_amount"),
                "adminNote": ord_meta.get("admin_note") or "",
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

    # Validate onboarding completeness BEFORE duplicate checks so incomplete
    # input always gets a 400 (not a 409 from a lookup).
    if body.onboarding_completed:
        existing_rows, _ = await _fetch_profile_row_safe(user.id)
        cur = existing_rows[0] if existing_rows else {}
        eff_name = (body.full_name or "").strip() or str(cur.get("full_name") or "").strip()
        eff_mobile = _clean_mobile(body.mobile) if body.mobile is not None else str(cur.get("mobile") or "").strip()
        eff_state = (body.state or "").strip() or str(cur.get("state") or "").strip()
        eff_exam = (body.target_exam or "").strip() or str(cur.get("target_exam") or "").strip()
        if not (eff_name and eff_mobile and eff_state and eff_exam):
            raise HTTPException(
                status_code=400,
                detail="Full name, 10-digit phone number, state, and target exam are required.",
            )

    if body.username is not None:
        clean_u = _clean_username(body.username)
        dup_u, _ = await db.select(
            "profiles",
            select="id",
            filters={"username": db.ilike_exact(clean_u), "id": f"neq.{user.id}"},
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

    if body.state is not None:
        clean_state = _clean_short_choice(body.state, "State", 64)
        updates["state"] = clean_state
        auth_meta["state"] = clean_state

    if body.target_exam is not None:
        clean_exam = _clean_short_choice(body.target_exam, "Target exam", 80)
        updates["target_exam"] = clean_exam
        auth_meta["target_exam"] = clean_exam

    if body.onboarding_completed is not None:
        if body.onboarding_completed:
            existing_rows, _ = await _fetch_profile_row_safe(user.id)
            cur = existing_rows[0] if existing_rows else {}
            eff_name = updates.get("full_name") or str(cur.get("full_name") or "").strip()
            eff_mobile = updates.get("mobile") if "mobile" in updates else str(cur.get("mobile") or "").strip()
            eff_state = updates.get("state") or str(cur.get("state") or "").strip()
            eff_exam = updates.get("target_exam") or str(cur.get("target_exam") or "").strip()
            if not (eff_name and eff_mobile and eff_state and eff_exam):
                raise HTTPException(
                    status_code=400,
                    detail="Full name, 10-digit phone number, state, and target exam are required.",
                )
            auth_meta["onboarding_completed"] = True
        updates["onboarding_completed"] = bool(body.onboarding_completed)

    if body.email is not None:
        _ = _clean_email(body.email)
        raise HTTPException(
            status_code=400,
            detail="Email changes require inbox confirmation via your Profile page.",
        )

    if not updates:
        raise HTTPException(status_code=400, detail="No profile fields provided.")

    if auth_meta:
        await _update_auth_user(user.id, metadata=auth_meta)

    updates["updated_at"] = datetime.now(timezone.utc).isoformat()
    try:
        rows = await db.update("profiles", {"id": f"eq.{user.id}"}, updates)
    except Exception as exc:
        err_s = str(exc)
        if any(col in err_s for col in ("state", "target_exam", "onboarding_completed")):
            # Fallback if onboarding SQL migration hasn't run yet: auth.users metadata already persisted it.
            core_updates = {
                k: v
                for k, v in updates.items()
                if k not in ("state", "target_exam", "onboarding_completed")
            }
            rows = await db.update("profiles", {"id": f"eq.{user.id}"}, core_updates) if core_updates else []
        else:
            raise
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
