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


@router.post("/upi/submit")
async def submit_upi_payment(
    planId: str = Form(...),
    utr: str = Form(...),
    couponCode: str = Form(""),
    note: str = Form(""),
    file: UploadFile | None = File(default=None),
    user: AuthUser = Depends(require_user),
):
    await enforce_rate_limit(
        "upi_submit",
        user.id,
        limit=6,
        window_sec=300.0,
        detail="Too many payment submissions. Wait a few minutes before trying again.",
    )

    clean_utr = normalize_utr(utr)
    cfg = await load_billing_config(fresh=True)
    plan = next((p for p in cfg["plans"] if p.get("id") == planId and p.get("is_active", True)), None)
    if not plan:
        raise HTTPException(status_code=404, detail="Selected plan is not active.")

    coupon = None
    code_upper = couponCode.strip().upper()
    if code_upper:
        coupon = next((c for c in cfg["coupons"] if str(c.get("code") or "").strip().upper() == code_upper), None)
        if not coupon:
            raise HTTPException(status_code=404, detail=f"Invalid coupon code '{code_upper}'.")
        # C3: race-proof the max_uses check against the B2 counter undercount.
        coupon = {**coupon, "used_count": await effective_coupon_used_count(cfg, code_upper)}

    quote = evaluate_plan_coupon(plan, coupon)

    now_dt = datetime.now(timezone.utc)
    now_iso = now_dt.isoformat()
    order_id = f"SP-{now_dt.strftime('%Y%m%d')}-{uuid4().hex[:6].upper()}"

    proof_raw: bytes | None = None
    proof_ct = ""
    proof_key = ""
    if file is not None and file.filename:
        if file.content_type not in ("image/jpeg", "image/png", "image/webp"):
            raise HTTPException(status_code=400, detail="Payment screenshot must be JPG, PNG, or WebP.")
        proof_raw = await file.read()
        if len(proof_raw) > MAX_PROOF_BYTES:
            raise HTTPException(status_code=400, detail="Screenshot image must be <= 5 MB.")
        proof_ct = str(file.content_type)
        ext = "png" if proof_ct == "image/png" else ("webp" if proof_ct == "image/webp" else "jpg")
        proof_key = f"billing/proofs/{user.id}/{order_id}.{ext}"

    async with orders_lock:
        if await pg_find_active_utr(clean_utr):
            raise HTTPException(status_code=409, detail="This UTR / Transaction Reference ID has already been submitted.")

        orders = await load_orders_index(fresh=True)
        for existing in orders.values():
            if str(existing.get("utr") or "").upper() == clean_utr and existing.get("status") in ("pending_verification", "completed"):
                raise HTTPException(status_code=409, detail="This UTR / Transaction Reference ID has already been submitted.")

        user_pending = [
            o for o in orders.values()
            if o.get("user_id") == user.id and o.get("status") == "pending_verification"
        ]
        if len(user_pending) >= 3:
            raise HTTPException(
                status_code=400,
                detail="You already have 3 payments awaiting admin verification. Cancel an old pending request first if needed.",
            )

        await ensure_plan_in_supabase(plan)

        order_meta = {
            "order_id": order_id,
            "user_id": user.id,
            "user_email": user.email,
            "username": user.username or user.full_name or user.email,
            "plan_id": plan["id"],
            "plan_name": plan["plan_name"],
            "package_id": plan["package_id"],
            "duration_days": int(plan["duration_days"]),
            "original_amount": quote["originalAmount"],
            "discount_amount": quote["discountAmount"],
            "final_amount": quote["finalAmount"],
            "coupon_code": quote["couponCode"],
            "upi_id": str((cfg.get("upi") or {}).get("upi_id") or ""),
            "utr": clean_utr,
            "payer_note": note.strip()[:240],
            "proof_key": proof_key,
            "status": "pending_verification",
            "created_at": now_iso,
        }

        try:
            inserted = await db.insert(
                "payments",
                {
                    "user_id": user.id,
                    "plan_id": plan["id"],
                    "order_id": order_id,
                    "amount_paid": quote["finalAmount"],
                    "status": "pending_verification",
                    "created_at": now_iso,
                    "utr": clean_utr,
                    "coupon_code": quote["couponCode"],
                    "proof_key": proof_key,
                    "payer_note": note.strip()[:240],
                    "metadata": order_meta,
                },
            )
        except httpx.HTTPStatusError as exc:
            if is_pg_unique_violation(exc):
                raise HTTPException(status_code=409, detail="This UTR / Transaction Reference ID has already been submitted.") from exc
            # Graceful fallback if extended payments columns haven't been migrated yet
            inserted = await db.insert(
                "payments",
                {
                    "user_id": user.id,
                    "plan_id": plan["id"],
                    "order_id": order_id,
                    "amount_paid": quote["finalAmount"],
                    "status": "pending_verification",
                    "created_at": now_iso,
                },
            )

        if proof_raw is not None and proof_key:
            await b2_storage.upload_bytes("private", proof_key, proof_raw, proof_ct)

        pay_row = inserted[0] if inserted else {}
        order_rec: dict[str, Any] = {
            **order_meta,
            "payment_id": str(pay_row.get("id") or ""),
            "admin_note": "",
            "verified_by": "",
            "verified_at": "",
        }
        orders[order_id] = order_rec
        await save_orders_index(orders)

    return {"ok": True, "order": order_rec}


@router.get("/my-orders")
async def list_my_upi_orders(user: AuthUser = Depends(require_user)):
    orders = await load_orders_index(fresh=True)
    mine = [o for o in orders.values() if o.get("user_id") == user.id]
    mine.sort(key=lambda x: str(x.get("created_at") or ""), reverse=True)
    return {"ok": True, "orders": mine[:50]}


@router.delete("/my-orders/{order_id}")
async def cancel_my_pending_order(order_id: str, user: AuthUser = Depends(require_user)):
    async with orders_lock:
        orders = await load_orders_index(fresh=True)
        rec = orders.get(order_id)
        if not rec or rec.get("user_id") != user.id:
            raise HTTPException(status_code=404, detail="Order not found.")
        if rec.get("status") != "pending_verification":
            raise HTTPException(status_code=400, detail="Only pending verification orders can be cancelled.")

        try:
            upd = await db.update(
                "payments",
                filters={"order_id": db.eq_(order_id), "user_id": db.eq_(user.id), "status": "eq.pending_verification"},
                payload={"status": "cancelled"},
            )
            if rec.get("payment_id") and not upd:
                raise HTTPException(status_code=409, detail="Order is no longer pending.")
        except HTTPException:
            raise
        except Exception as exc:
            logger.warning("Failed updating cancelled payment row %s: %s", order_id, exc)

        rec["status"] = "cancelled"
        rec["admin_note"] = "Cancelled by user"
        orders[order_id] = rec
        await save_orders_index(orders)
    return {"ok": True}


# ---------------------------------------------------------------------------
# Admin Billing Management & UPI Payment Verification Endpoints
# ---------------------------------------------------------------------------


async def _log_billing_audit(
    actor: AuthUser,
    action: str,
    target_id: str,
    details: dict[str, Any] | None = None,
) -> None:
    try:
        await db.insert(
            "admin_audit_logs",
            {
                "actor_id": actor.id,
                "actor_username": actor.username or actor.email or actor.id,
                "action": action,
                "target_type": "billing",
                "target_id": target_id,
                "details": details or {},
            },
        )
    except Exception as exc:
        logger.warning("Billing audit log skipped: %s", exc)


class VerifyOrderReq(BaseModel):
    action: Literal["approve", "reject"]
    note: str = Field("", max_length=240)


class UpiSettingsReq(BaseModel):
    upi_id: str = Field(..., min_length=5, max_length=120)
    payee_name: str = Field(..., min_length=2, max_length=120)
    promo_text: str = Field("", max_length=240)
    reset_custom_qr: bool = False


class PlanSaveReq(BaseModel):
    id: str = Field(..., min_length=2, max_length=48)
    package_id: str = Field("all-access", min_length=2, max_length=48)
    package_name: str = Field("Complete All-Exams Pass", min_length=2, max_length=120)
    plan_name: str = Field(..., min_length=2, max_length=120)
    description: str = Field("", max_length=400)
    duration_days: int = Field(365, ge=1, le=3650)
    price_inr: float = Field(..., ge=1.0, le=99999.0)
    mrp_inr: float | None = Field(default=None, ge=1.0, le=99999.0)
    includes: list[str] = Field(default_factory=lambda: ["all", "ssc", "railway", "rrb", "cop", "ib", "dsssb"])
    badge: str = Field("", max_length=40)
    is_active: bool = True


class CouponSaveReq(BaseModel):
    code: str = Field(..., min_length=3, max_length=32)
    title: str = Field("", max_length=160)
    discount_type: Literal["fixed_price", "flat", "percent"] = "fixed_price"
    discount_value: float = Field(..., ge=1.0, le=99999.0)
    min_amount: float = Field(0.0, ge=0.0, le=99999.0)
    plan_ids: list[str] = Field(default_factory=list)
    max_uses: int = Field(0, ge=0, le=1000000)
    expires_at: str = Field("", max_length=64)
    partner_name: str = Field("", max_length=80)
    is_active: bool = True


@admin_router.get("/orders")
async def admin_list_billing_orders(
    status: str = Query("all"),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0, le=50000),
    user: AuthUser = Depends(require_admin),
):
    orders = await load_orders_index(fresh=True)
    all_rows = list(orders.values())
    counts = {
        "total": len(all_rows),
        "pending_verification": sum(1 for o in all_rows if o.get("status") == "pending_verification"),
        "completed": sum(1 for o in all_rows if o.get("status") == "completed"),
        "rejected": sum(1 for o in all_rows if o.get("status") == "rejected"),
        "cancelled": sum(1 for o in all_rows if o.get("status") == "cancelled"),
    }
    status_clean = status.strip().lower()
    if status_clean and status_clean != "all":
        filtered = [o for o in all_rows if str(o.get("status") or "").lower() == status_clean]
    else:
        filtered = all_rows

    filtered.sort(key=lambda x: str(x.get("created_at") or ""), reverse=True)
    page = filtered[offset : offset + limit]
    return {
        "ok": True,
        "counts": counts,
        "total": len(filtered),
        "hasMore": (offset + len(page)) < len(filtered),
        "orders": page,
    }


@admin_router.get("/proof")
async def admin_get_payment_proof(
    key: str = Query(...),
    user: AuthUser = Depends(require_admin),
):
    clean_key = key.strip().lstrip("/")
    if not clean_key.startswith("billing/proofs/") or ".." in clean_key:
        raise HTTPException(status_code=400, detail="Invalid proof key.")

    presigned = b2_storage.presign_get("private", clean_key, expires_in=300)
    if presigned:
        return {"ok": True, "url": presigned}

    try:
        raw = await b2_storage.get_bytes("private", clean_key, ttl=60)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Proof screenshot not found.") from exc

    mime = "image/png" if clean_key.lower().endswith(".png") else ("image/webp" if clean_key.lower().endswith(".webp") else "image/jpeg")
    encoded = base64.b64encode(raw).decode("ascii")
    return {"ok": True, "url": f"data:{mime};base64,{encoded}"}
