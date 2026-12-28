"""User-facing billing endpoints: catalog, UPI QR, coupon quotes, order submit.

Admin billing endpoints live in app/routers/billing_admin.py and
app/routers/billing_admin_cfg.py; this module re-exports `admin_router`,
`VerifyOrderReq` and `admin_verify_upi_order` at the bottom so main.py and
existing tests (which patch collaborators as `app.routers.billing.*`)
keep working unchanged.
"""

from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4, UUID
import hashlib
import json
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
import httpx
from pydantic import BaseModel, Field

from app.core.b2 import b2_storage
from app.core.logging_utils import get_logger
from app.core.rate_limit import enforce_rate_limit
from app.core.security import AuthUser, require_user
from app.core.security import invalidate_user_cache  # noqa: F401  (patch target / billing_admin access)
from app.core.supabase_db import db
from app.services.billing_store import (
    _pg_row_to_order,
    PAYMENTS_EXTENDED_SELECT,
    config_lock,  # noqa: F401  (accessed as billing.config_lock by billing_admin)
    effective_coupon_used_count,
    ensure_plan_in_supabase,
    evaluate_plan_coupon,
    grant_or_extend_user_pass,  # noqa: F401  (patch target / billing_admin access)
    is_pg_unique_violation,
    load_billing_config,
    load_orders_index,
    normalize_utr,
    orders_lock,
    pg_find_active_utr,
    save_billing_config,  # noqa: F401  (patch target / billing_admin access)
    save_orders_index,
)

logger = get_logger("billing")
router = APIRouter(prefix="/api/billing", tags=["billing"])

MAX_PROOF_BYTES = 5 * 1024 * 1024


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
    # parents: [0]=routers [1]=app [2]=api [3]=apps -> apps/web/public/upi-qr.png
    web_qr = Path(__file__).resolve().parents[3] / "web" / "public" / "upi-qr.png"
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


async def _submission_replay(user_id: str, key: str, fingerprint: str):
    rows, _ = await db.select("payments", select=PAYMENTS_EXTENDED_SELECT + ",submission_hash",
                              filters={"user_id": db.eq_(user_id), "submission_key": db.eq_(key)}, limit=1)
    if not rows:
        return None
    if rows[0]["submission_hash"] != fingerprint:
        raise HTTPException(409, "Payment details changed. Start a new submission.")
    return {"ok": True, "order": _pg_row_to_order(rows[0], True), "replayed": True}


@router.post("/upi/submit")
async def submit_upi_payment(
    planId: str = Form(...),
    utr: str = Form(...),
    couponCode: str = Form(""),
    note: str = Form(""),
    file: UploadFile | None = File(default=None),
    submissionKey: Annotated[UUID | None, Form()] = None,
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
    now_dt = datetime.now(timezone.utc)
    now_iso = now_dt.isoformat()
    order_id = f"SP-{now_dt.strftime('%Y%m%d')}-{uuid4().hex[:6].upper()}"

    proof_raw: bytes | None = None
    proof_ct = ""
    proof_key = ""
    if file is not None and file.filename:
        if file.content_type not in ("image/jpeg", "image/png", "image/webp"):
            raise HTTPException(status_code=400, detail="Payment screenshot must be JPG, PNG, or WebP.")
        proof_raw = await file.read(MAX_PROOF_BYTES + 1)
        if len(proof_raw) > MAX_PROOF_BYTES:
            raise HTTPException(status_code=400, detail="Screenshot image must be <= 5 MB.")
        proof_ct = str(file.content_type)
        ext = "png" if proof_ct == "image/png" else ("webp" if proof_ct == "image/webp" else "jpg")
        proof_key = f"billing/proofs/{user.id}/{order_id}.{ext}"

    submission = {}
    if submissionKey:
        fingerprint = hashlib.sha256(json.dumps([
            planId, clean_utr, couponCode.strip().upper(), note.strip()[:240],
            proof_ct, hashlib.sha256(proof_raw or b"").hexdigest()
        ]).encode()).hexdigest()
        submission = {"submission_key": str(submissionKey), "submission_hash": fingerprint}
        replay = await _submission_replay(user.id, str(submissionKey), fingerprint)
        if replay:
            return replay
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

    async with orders_lock:
        if await pg_find_active_utr(clean_utr):
            if submissionKey:
                replay = await _submission_replay(user.id, str(submissionKey), fingerprint)
                if replay:
                    return replay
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

        # Upload the proof BEFORE recording the payment: if the upload fails after the
        # row (with its UTR) is committed, the order never reaches the orders index,
        # the user cannot see/cancel it and every retry with the same UTR gets 409.
        if proof_raw is not None and proof_key:
            try:
                await b2_storage.upload_bytes("private", proof_key, proof_raw, proof_ct)
            except Exception as exc:
                logger.error("UPI proof upload failed for %s: %s", order_id, exc)
                raise HTTPException(
                    status_code=503,
                    detail="Could not upload the payment proof. Please try again.",
                ) from exc

        try:
            inserted = await db.insert(
                "payments",
                {
                    **submission,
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
                if submissionKey:
                    replay = await _submission_replay(user.id, str(submissionKey), fingerprint)
                    if replay:
                        return replay
                raise HTTPException(status_code=409, detail="This UTR / Transaction Reference ID has already been submitted.") from exc
            # Fall back only when the extended columns are missing. Any other error must not
            # store a payment without its UTR.
            resp = exc.response
            body_txt = (resp.text or "") if resp is not None else ""
            if submissionKey or resp is None or resp.status_code != 400 or not ("PGRST204" in body_txt or "42703" in body_txt):
                logger.error("UPI payment insert failed for %s: %s", order_id, exc)
                raise HTTPException(status_code=503, detail="Could not record the payment. Please try again.") from exc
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

    try:
        from app.services.telegram_bot import notify_admins_upi_order

        await notify_admins_upi_order(order_rec)
    except Exception as exc:
        logger.warning("Admin UPI notification skipped for %s: %s", order_id, exc)

    return {"ok": True, "order": order_rec}


@router.get("/my-orders")
async def list_my_upi_orders(user: AuthUser = Depends(require_user)):
    rows, _ = await db.select("payments", select=PAYMENTS_EXTENDED_SELECT,
                              filters={"user_id": db.eq_(user.id)}, order="created_at.desc,id.desc", limit=50)
    return {"ok": True, "orders": [_pg_row_to_order(row, True) for row in rows]}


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
            raise HTTPException(status_code=503, detail="Could not cancel the order. Please try again.") from exc

        rec["status"] = "cancelled"
        rec["admin_note"] = "Cancelled by user"
        orders[order_id] = rec
        await save_orders_index(orders)
    return {"ok": True}


# ---------------------------------------------------------------------------
# Admin billing endpoints (order queue / verification / config / plans /
# coupons) live in billing_admin.py + billing_admin_cfg.py. Re-exported here so
# main.py's `billing.admin_router` and existing `app.routers.billing.*` test
# patch targets keep working unchanged.
# ---------------------------------------------------------------------------
from app.routers.billing_admin import (  # noqa: E402,F401
    VerifyOrderReq,
    admin_router,
    admin_verify_upi_order,
)
import app.routers.billing_admin_cfg  # noqa: E402,F401  # registers admin config/plan/coupon routes
