"""Admin billing endpoints: order queue, payment proofs, UPI verification.

Split from app/routers/billing.py (module kept small for reviewability);
`billing.py` re-exports `admin_router`, `VerifyOrderReq` and
`admin_verify_upi_order` so existing imports and test patch targets
(`app.routers.billing.*`) keep working unchanged.
"""

import base64
from datetime import datetime, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.core.b2 import b2_storage
from app.core.logging_utils import get_logger
from app.core.security import AuthUser, require_admin
from app.core.supabase_db import db
from app.services.billing_store import load_orders_index, pg_update_order_fields

logger = get_logger("billing")
admin_router = APIRouter(prefix="/api/admin/billing", tags=["admin-billing"])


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

    presigned = await b2_storage.presign_get("private", clean_key, expires_in=300)
    if presigned:
        return {"ok": True, "url": presigned}

    try:
        raw = await b2_storage.get_bytes("private", clean_key, ttl=60)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Proof screenshot not found.") from exc

    mime = "image/png" if clean_key.lower().endswith(".png") else ("image/webp" if clean_key.lower().endswith(".webp") else "image/jpeg")
    encoded = base64.b64encode(raw).decode("ascii")
    return {"ok": True, "url": f"data:{mime};base64,{encoded}"}


def _resolve_plan_for_order(cfg: dict[str, Any], rec: dict[str, Any]) -> dict[str, Any]:
    plan = next((p for p in (cfg.get("plans") or []) if p.get("id") == rec.get("plan_id")), None)
    if plan:
        return plan
    return {
        "id": str(rec.get("plan_id") or "all-1y"),
        "package_id": str(rec.get("package_id") or "all-access"),
        "package_name": str(rec.get("plan_name") or "Complete All-Exams Pass"),
        "plan_name": str(rec.get("plan_name") or "1 Year All Exams Pass"),
        "duration_days": int(rec.get("duration_days") or 365),
        "price_inr": float(rec.get("original_amount") or rec.get("final_amount") or 149),
        "includes": ["all", "ssc", "railway", "rrb", "cop", "ib", "dsssb"],
        "is_active": True,
    }


@admin_router.post("/orders/{order_id}/verify")
async def admin_verify_upi_order(
    order_id: str,
    body: VerifyOrderReq,
    user: AuthUser = Depends(require_admin),
):
    # Deferred import so collaborators resolve through the billing module at
    # call time — existing tests patch them as app.routers.billing.*.
    from app.routers import billing as _billing

    async with _billing.orders_lock:
        orders = await _billing.load_orders_index(fresh=True)
        rec = orders.get(order_id)
        if not rec:
            raise HTTPException(status_code=404, detail="Order not found.")

        if rec.get("status") != "pending_verification":
            raise HTTPException(
                status_code=400,
                detail=f"Order {order_id} is already '{rec.get('status')}' and cannot be re-verified.",
            )

        now_iso = datetime.now(timezone.utc).isoformat()
        note_clean = body.note.strip()[:240]

        if body.action == "approve":
            cfg = await _billing.load_billing_config(fresh=True)
            plan = _resolve_plan_for_order(cfg, rec)

            await _billing.ensure_plan_in_supabase(plan)

            payment_id = str(rec.get("payment_id") or "")
            # Atomic conditional state transition in Postgres before pass grant (#3)
            updated_pay = await db.update(
                "payments",
                filters={
                    "order_id": db.eq_(order_id),
                    "user_id": db.eq_(rec["user_id"]),
                    "status": "eq.pending_verification",
                },
                payload={"status": "completed"},
            )
            transitioned_pg = False
            if updated_pay:
                transitioned_pg = True
                if not payment_id:
                    payment_id = str(updated_pay[0].get("id") or "")
            elif payment_id:
                raise HTTPException(
                    status_code=409,
                    detail=f"Order {order_id} was already processed concurrently.",
                )
            else:
                ins = await db.insert(
                    "payments",
                    {
                        "user_id": rec["user_id"],
                        "plan_id": plan["id"],
                        "order_id": order_id,
                        "amount_paid": float(rec.get("final_amount") or plan.get("price_inr") or 149),
                        "status": "completed",
                        "created_at": rec.get("created_at") or now_iso,
                    },
                )
                if ins:
                    transitioned_pg = True
                    payment_id = str(ins[0].get("id") or "")

            try:
                new_exp_iso = await _billing.grant_or_extend_user_pass(
                    user_id=str(rec["user_id"]),
                    package_id=str(plan.get("package_id") or "all-access"),
                    duration_days=int(rec.get("duration_days") or plan.get("duration_days") or 365),
                    payment_id=payment_id or None,
                )
            except Exception as exc:
                # Roll back Postgres status so the order never gets stuck "completed" without a pass
                if transitioned_pg:
                    try:
                        await db.update(
                            "payments",
                            filters={"order_id": db.eq_(order_id), "user_id": db.eq_(rec["user_id"]), "status": "eq.completed"},
                            payload={"status": "pending_verification"},
                        )
                    except Exception:
                        pass
                raise HTTPException(
                    status_code=503,
                    detail="Pass activation failed — order kept in pending verification so you can retry.",
                ) from exc
            _billing.invalidate_user_cache(str(rec["user_id"]))

            coupon_code = str(rec.get("coupon_code") or "").strip().upper()
            if coupon_code:
                async with _billing.config_lock:
                    fresh_cfg = await _billing.load_billing_config(fresh=True)
                    changed = False
                    for c in fresh_cfg["coupons"]:
                        if str(c.get("code") or "").strip().upper() == coupon_code:
                            c["used_count"] = int(c.get("used_count") or 0) + 1
                            changed = True
                            break
                    if changed:
                        await _billing.save_billing_config(fresh_cfg)

            rec["status"] = "completed"
            rec["payment_id"] = payment_id
            rec["pass_exp"] = new_exp_iso
            rec["verified_by"] = user.email or user.username or user.id
            rec["verified_at"] = now_iso
            rec["admin_note"] = note_clean or "Payment verified & pass activated"
            orders[order_id] = rec
            # C3: persist admin annotations to the authoritative payments row so
            # they survive B2 mirror races.
            await pg_update_order_fields(
                order_id,
                {
                    "verified_by": rec["verified_by"],
                    "verified_at": now_iso,
                    "admin_note": rec["admin_note"],
                },
            )
            await _billing.save_orders_index(orders)
            await _log_billing_audit(
                user,
                "verify_upi_approve",
                order_id,
                {
                    "target_user": rec.get("user_id"),
                    "amount": rec.get("final_amount"),
                    "utr": rec.get("utr"),
                    "coupon": coupon_code,
                },
            )
            try:
                from app.services.telegram_bot import notify_user_payment_decision

                await notify_user_payment_decision(rec, approved=True, pass_exp=new_exp_iso, note=rec["admin_note"])
            except Exception as exc:
                logger.warning("User payment approval notify skipped for %s: %s", order_id, exc)
            return {"ok": True, "order": rec, "passExp": new_exp_iso}

        # Reject path (also atomic claim on pending_verification)
        try:
            upd_rej = await db.update(
                "payments",
                filters={
                    "order_id": db.eq_(order_id),
                    "user_id": db.eq_(rec["user_id"]),
                    "status": "eq.pending_verification",
                },
                payload={"status": "rejected"},
            )
            if rec.get("payment_id") and not upd_rej:
                raise HTTPException(
                    status_code=409,
                    detail=f"Order {order_id} was already processed concurrently.",
                )
        except HTTPException:
            raise
        except Exception as exc:
            logger.warning("Failed updating rejected payment row %s: %s", order_id, exc)
            raise HTTPException(status_code=503, detail="Could not reject the order. Please try again.") from exc

        rec["status"] = "rejected"
        rec["verified_by"] = user.email or user.username or user.id
        rec["verified_at"] = now_iso
        rec["admin_note"] = note_clean or "UTR could not be matched with our UPI statement."
        orders[order_id] = rec
        # C3: persist admin annotations to the authoritative payments row.
        await pg_update_order_fields(
            order_id,
            {
                "verified_by": rec["verified_by"],
                "verified_at": now_iso,
                "admin_note": rec["admin_note"],
            },
        )
        await _billing.save_orders_index(orders)
        await _log_billing_audit(
            user,
            "verify_upi_reject",
            order_id,
            {
                "target_user": rec.get("user_id"),
                "utr": rec.get("utr"),
                "note": rec["admin_note"],
            },
        )
        try:
            from app.services.telegram_bot import notify_user_payment_decision

            await notify_user_payment_decision(rec, approved=False, note=rec["admin_note"])
        except Exception as exc:
            logger.warning("User payment rejection notify skipped for %s: %s", order_id, exc)
        return {"ok": True, "order": rec}


@admin_router.post("/orders/{order_id}/retry-pass")
async def admin_retry_pass_activation(
    order_id: str,
    user: AuthUser = Depends(require_admin),
):
    """Idempotent recovery: activate pass for a completed order whose pass grant failed."""
    from app.routers import billing as _billing

    async with _billing.orders_lock:
        orders = await _billing.load_orders_index(fresh=True)
        rec = orders.get(order_id)
        if not rec:
            raise HTTPException(status_code=404, detail="Order not found.")
        if rec.get("status") != "completed":
            raise HTTPException(
                status_code=400,
                detail=f"Order {order_id} is '{rec.get('status')}', not completed.",
            )

        cfg = await _billing.load_billing_config(fresh=True)
        plan = _resolve_plan_for_order(cfg, rec)
        await _billing.ensure_plan_in_supabase(plan)

        payment_id = str(rec.get("payment_id") or "")
        if not payment_id:
            try:
                pg_rows, _ = await db.select(
                    "payments",
                    select="id",
                    filters={"order_id": db.eq_(order_id), "user_id": db.eq_(rec["user_id"])},
                    limit=1,
                )
                if pg_rows:
                    payment_id = str(pg_rows[0].get("id") or "")
            except Exception:
                pass

        new_exp_iso = await _billing.grant_or_extend_user_pass(
            user_id=str(rec["user_id"]),
            package_id=str(plan.get("package_id") or "all-access"),
            duration_days=int(rec.get("duration_days") or plan.get("duration_days") or 365),
            payment_id=payment_id or None,
        )
        _billing.invalidate_user_cache(str(rec["user_id"]))

        now_iso = datetime.now(timezone.utc).isoformat()
        rec["payment_id"] = payment_id
        rec["pass_exp"] = new_exp_iso
        rec["verified_by"] = rec.get("verified_by") or user.email or user.username or user.id
        rec["verified_at"] = rec.get("verified_at") or now_iso
        rec["admin_note"] = rec.get("admin_note") or "Payment verified & pass activated"
        orders[order_id] = rec
        await _billing.save_orders_index(orders)
        await _log_billing_audit(
            user,
            "verify_upi_retry_pass",
            order_id,
            {"target_user": rec.get("user_id"), "pass_exp": new_exp_iso},
        )
        return {"ok": True, "order": rec, "passExp": new_exp_iso}
