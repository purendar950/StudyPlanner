"""Admin billing config endpoints: UPI settings, QR upload, plans, coupons.

Split from app/routers/billing.py; registers its routes on the
`admin_router` defined in app/routers/billing_admin.py (imported and
included by main.py through app.routers.billing's re-export).
"""

import re

from fastapi import Depends, File, HTTPException, UploadFile

from app.core.b2 import b2_storage
from app.core.logging_utils import get_logger
from app.core.security import AuthUser, require_admin
from app.core.supabase_db import db
from app.routers.billing_admin import (
    CouponSaveReq,
    PlanSaveReq,
    UpiSettingsReq,
    _log_billing_audit,
    admin_router,
)
from app.services.billing_store import (
    config_lock,
    ensure_plan_in_supabase,
    load_billing_config,
    save_billing_config,
)

logger = get_logger("billing")

MAX_QR_BYTES = 2 * 1024 * 1024


@admin_router.get("/config")
async def admin_get_billing_config(user: AuthUser = Depends(require_admin)):
    cfg = await load_billing_config(fresh=True)
    return {"ok": True, "config": cfg}


@admin_router.post("/upi-settings")
async def admin_save_upi_settings(body: UpiSettingsReq, user: AuthUser = Depends(require_admin)):
    upi_clean = body.upi_id.strip()
    if "@" not in upi_clean or " " in upi_clean:
        raise HTTPException(status_code=400, detail="Enter a valid UPI ID (e.g. name@ybl).")

    async with config_lock:
        cfg = await load_billing_config(fresh=True)
        upi = dict(cfg.get("upi") or {})
        upi["upi_id"] = upi_clean
        upi["payee_name"] = body.payee_name.strip()
        upi["promo_text"] = body.promo_text.strip()
        if body.reset_custom_qr:
            upi["custom_qr_key"] = ""
            upi["qr_url"] = "/upi-qr.png"
        cfg["upi"] = upi
        saved = await save_billing_config(cfg)
    await _log_billing_audit(user, "update_upi_settings", "upi", {"upi_id": upi_clean})
    return {"ok": True, "upi": saved["upi"]}


@admin_router.post("/qr-upload")
async def admin_upload_upi_qr(
    file: UploadFile = File(...),
    user: AuthUser = Depends(require_admin),
):
    if file.content_type not in ("image/jpeg", "image/png", "image/webp"):
        raise HTTPException(status_code=400, detail="QR image must be PNG, JPG, or WebP.")
    raw = await file.read()
    if not raw or len(raw) > MAX_QR_BYTES:
        raise HTTPException(status_code=400, detail="QR image must be non-empty and <= 2 MB.")

    ext = "png" if file.content_type == "image/png" else ("webp" if file.content_type == "image/webp" else "jpg")
    qr_key = f"billing/custom-qr.{ext}"
    await b2_storage.upload_bytes("private", qr_key, raw, file.content_type)
    b2_storage.purge_cache(qr_key)

    async with config_lock:
        cfg = await load_billing_config(fresh=True)
        cfg["upi"]["custom_qr_key"] = qr_key
        cfg["upi"]["qr_url"] = "/api/billing/qr-image"
        saved = await save_billing_config(cfg)
    await _log_billing_audit(user, "upload_upi_qr", qr_key)
    return {"ok": True, "upi": saved["upi"]}


@admin_router.post("/plans/save")
async def admin_save_plan(body: PlanSaveReq, user: AuthUser = Depends(require_admin)):
    plan_id = re.sub(r"[^a-zA-Z0-9_-]", "-", body.id.strip().lower()).strip("-")
    if len(plan_id) < 2:
        raise HTTPException(status_code=400, detail="Plan ID must contain alphanumeric characters.")

    includes = [str(x).strip().lower() for x in body.includes if str(x).strip()]
    if not includes:
        includes = ["all"]

    plan_doc = {
        "id": plan_id,
        "package_id": body.package_id.strip().lower() or "all-access",
        "package_name": body.package_name.strip(),
        "plan_name": body.plan_name.strip(),
        "description": body.description.strip(),
        "duration_days": int(body.duration_days),
        "price_inr": round(float(body.price_inr), 2),
        "mrp_inr": round(float(body.mrp_inr), 2) if body.mrp_inr is not None else round(float(body.price_inr) * 2, 2),
        "includes": includes,
        "badge": body.badge.strip(),
        "is_active": bool(body.is_active),
    }

    async with config_lock:
        cfg = await load_billing_config(fresh=True)
        plans = [p for p in cfg["plans"] if p.get("id") != plan_id]
        plans.append(plan_doc)
        cfg["plans"] = plans
        await ensure_plan_in_supabase(plan_doc)
        saved = await save_billing_config(cfg)
    await _log_billing_audit(user, "save_plan", plan_id, {"price_inr": plan_doc["price_inr"]})
    return {"ok": True, "plans": saved["plans"]}


@admin_router.delete("/plans/{plan_id}")
async def admin_delete_plan(plan_id: str, user: AuthUser = Depends(require_admin)):
    async with config_lock:
        cfg = await load_billing_config(fresh=True)
        remaining = [p for p in cfg["plans"] if p.get("id") != plan_id]
        if len(remaining) == len(cfg["plans"]):
            raise HTTPException(status_code=404, detail="Plan not found.")
        if not any(p.get("is_active", True) for p in remaining):
            raise HTTPException(status_code=400, detail="At least one active pass plan must remain.")

        cfg["plans"] = remaining
        saved = await save_billing_config(cfg)
    try:
        await db.update("package_plans", filters={"id": db.eq_(plan_id)}, payload={"is_active": False})
    except Exception as exc:
        logger.warning("Failed soft-disabling plan %s in Supabase: %s", plan_id, exc)
    await _log_billing_audit(user, "delete_plan", plan_id)
    return {"ok": True, "plans": saved["plans"]}


@admin_router.post("/coupons/save")
async def admin_save_coupon(body: CouponSaveReq, user: AuthUser = Depends(require_admin)):
    code = re.sub(r"[^A-Z0-9_-]", "", body.code.strip().upper())
    if len(code) < 3:
        raise HTTPException(status_code=400, detail="Coupon code must be at least 3 characters (A-Z, 0-9, -, _).")
    if body.discount_type == "percent" and body.discount_value > 95:
        raise HTTPException(status_code=400, detail="Percent discount cannot exceed 95%.")

    async with config_lock:
        cfg = await load_billing_config(fresh=True)
        existing = next((c for c in cfg["coupons"] if str(c.get("code") or "").strip().upper() == code), None)
        used_count = int(existing.get("used_count") or 0) if existing else 0

        coupon_doc = {
            "code": code,
            "title": body.title.strip() or f"Offer Code {code}",
            "discount_type": body.discount_type,
            "discount_value": round(float(body.discount_value), 2),
            "min_amount": round(float(body.min_amount), 2),
            "plan_ids": [str(x).strip() for x in body.plan_ids if str(x).strip()],
            "max_uses": int(body.max_uses),
            "used_count": used_count,
            "expires_at": body.expires_at.strip(),
            "partner_name": body.partner_name.strip(),
            "is_active": bool(body.is_active),
        }

        coupons = [c for c in cfg["coupons"] if str(c.get("code") or "").strip().upper() != code]
        coupons.insert(0, coupon_doc)
        cfg["coupons"] = coupons
        saved = await save_billing_config(cfg)
    await _log_billing_audit(
        user,
        "save_coupon",
        code,
        {"discount_type": coupon_doc["discount_type"], "discount_value": coupon_doc["discount_value"]},
    )
    return {"ok": True, "coupons": saved["coupons"]}


@admin_router.delete("/coupons/{code}")
async def admin_delete_coupon(code: str, user: AuthUser = Depends(require_admin)):
    code_upper = code.strip().upper()
    async with config_lock:
        cfg = await load_billing_config(fresh=True)
        remaining = [c for c in cfg["coupons"] if str(c.get("code") or "").strip().upper() != code_upper]
        if len(remaining) == len(cfg["coupons"]):
            raise HTTPException(status_code=404, detail="Coupon not found.")
        cfg["coupons"] = remaining
        saved = await save_billing_config(cfg)
    await _log_billing_audit(user, "delete_coupon", code_upper)
    return {"ok": True, "coupons": saved["coupons"]}
