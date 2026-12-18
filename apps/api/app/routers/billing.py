import base64
from datetime import datetime, timezone
from pathlib import Path
import re
from typing import Any, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile
import httpx
from pydantic import BaseModel, Field

from app.core.b2 import b2_storage
from app.core.logging_utils import get_logger
from app.core.rate_limit import enforce_rate_limit
from app.core.security import AuthUser, invalidate_user_cache, require_admin, require_user
from app.core.supabase_db import db
from app.services.billing_store import (
    config_lock,
    effective_coupon_used_count,
    ensure_plan_in_supabase,
    evaluate_plan_coupon,
    grant_or_extend_user_pass,
    is_pg_unique_violation,
    load_billing_config,
    load_orders_index,
    normalize_utr,
    orders_lock,
    pg_find_active_utr,
    pg_update_order_fields,
    save_billing_config,
    save_orders_index,
)

logger = get_logger("billing")
router = APIRouter(prefix="/api/billing", tags=["billing"])
admin_router = APIRouter(prefix="/api/admin/billing", tags=["admin-billing"])

MAX_PROOF_BYTES = 5 * 1024 * 1024
MAX_QR_BYTES = 2 * 1024 * 1024


class ApplyCouponReq(BaseModel):
    planId: str = Field(..., min_length=1, max_length=64)
    couponCode: str = Field(..., min_length=1, max_length=40)


@router.get("/catalog")
async def get_billing_catalog():
    cfg = await load_billing_config(fresh=False)
    active_plans = [p for p in cfg["plans"] if p.get("is_active", True)]
    active_coupons = [
        {
            "code": c.get("code"),
            "title": c.get("title"),
            "discount_type": c.get("discount_type"),
            "discount_value": c.get("discount_value"),
            "min_amount": c.get("min_amount", 0),
            "plan_ids": c.get("plan_ids") or [],
        }
        for c in cfg["coupons"]
        if c.get("is_active", True)
    ]
    upi = dict(cfg["upi"])
    if upi.get("custom_qr_key"):
        upi["qr_url"] = "/api/billing/qr-image"
    return {
        "ok": True,
        "upi": {
            "upiId": upi.get("upi_id", ""),
            "payeeName": upi.get("payee_name", ""),
            "qrUrl": upi.get("qr_url", "/upi-qr.png"),
            "promoText": upi.get("promo_text", ""),
        },
        "plans": active_plans,
        "highlights": active_coupons,
    }


@router.get("/qr-image")
async def get_billing_qr_image():
    cfg = await load_billing_config(fresh=False)
    custom_key = str((cfg.get("upi") or {}).get("custom_qr_key") or "").strip()
    if custom_key:
        try:
            raw = await b2_storage.get_bytes("private", custom_key, ttl=300)
            media = "image/jpeg" if custom_key.lower().endswith((".jpg", ".jpeg")) else "image/png"
            return Response(content=raw, media_type=media, headers={"Cache-Control": "public, max-age=300"})
        except Exception as exc:
            logger.warning("Failed serving custom UPI QR %s: %s", custom_key, exc)

    assets_qr = Path(__file__).resolve().parents[1] / "assets" / "upi-qr.png"
    web_qr = Path(__file__).resolve().parents[3] / "apps" / "web" / "public" / "upi-qr.png"
    fallback = assets_qr if assets_qr.is_file() else web_qr
    if fallback.is_file():
        return Response(
            content=fallback.read_bytes(),
            media_type="image/png",
            headers={"Cache-Control": "public, max-age=3600"},
        )
    raise HTTPException(status_code=404, detail="UPI QR image not configured")


@router.post("/apply-coupon")
async def apply_coupon(body: ApplyCouponReq, user: AuthUser = Depends(require_user)):
    await enforce_rate_limit(
        "coupon_check",
        user.id,
        limit=25,
        window_sec=60.0,
        detail="Too many coupon attempts. Please wait a minute.",
    )
    cfg = await load_billing_config(fresh=True)
    plan = next((p for p in cfg["plans"] if p.get("id") == body.planId and p.get("is_active", True)), None)
    if not plan:
        raise HTTPException(status_code=404, detail="Selected pass plan not found.")

    code_upper = body.couponCode.strip().upper()
    coupon = next((c for c in cfg["coupons"] if str(c.get("code") or "").strip().upper() == code_upper), None)
    if not coupon:
        raise HTTPException(status_code=404, detail=f"Invalid coupon code '{code_upper}'.")

    # C3: race-proof the max_uses check — the B2 config counter can under-count
    # when concurrent instances race; payment rows cannot.
    coupon = {**coupon, "used_count": await effective_coupon_used_count(cfg, code_upper)}
    quote = evaluate_plan_coupon(plan, coupon)
    return {"ok": True, "planId": plan["id"], **quote}
