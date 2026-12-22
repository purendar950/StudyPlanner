"""Plan evaluation, plan sync and pass-grant logic, split from billing_store.

Kept importable via `app.services.billing_store` (re-exported there) so all
existing imports keep working.
"""

from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import HTTPException

from app.core.logging_utils import get_logger
from app.core.supabase_db import db

logger = get_logger("billing")


def evaluate_plan_coupon(
    plan: dict[str, Any],
    coupon: dict[str, Any] | None,
    now_dt: datetime | None = None,
) -> dict[str, Any]:
    now = now_dt or datetime.now(timezone.utc)
    base_price = round(max(1.0, float(plan.get("price_inr") or 0)), 2)

    if coupon is None:
        return {
            "originalAmount": base_price,
            "discountAmount": 0.0,
            "finalAmount": base_price,
            "couponCode": "",
            "message": "",
        }

    if not bool(coupon.get("is_active", True)):
        raise HTTPException(status_code=400, detail="This coupon code is currently inactive.")

    exp_raw = str(coupon.get("expires_at") or "").strip()
    if exp_raw:
        try:
            exp_dt = datetime.fromisoformat(exp_raw.replace("Z", "+00:00"))
            if exp_dt.tzinfo is None:
                exp_dt = exp_dt.replace(tzinfo=timezone.utc)
            if now > exp_dt:
                raise HTTPException(status_code=400, detail="This coupon code has expired.")
        except HTTPException:
            raise
        except Exception:
            pass

    max_uses = int(coupon.get("max_uses") or 0)
    used_count = int(coupon.get("used_count") or 0)
    if max_uses > 0 and used_count >= max_uses:
        raise HTTPException(status_code=400, detail="This coupon code has reached its redemption limit.")

    allowed_plans = [str(p).strip() for p in (coupon.get("plan_ids") or []) if str(p).strip()]
    if allowed_plans and str(plan.get("id") or "") not in allowed_plans:
        raise HTTPException(status_code=400, detail="This coupon does not apply to the selected plan.")

    min_amt = float(coupon.get("min_amount") or 0)
    if base_price < min_amt:
        raise HTTPException(
            status_code=400,
            detail=f"Coupon requires a minimum plan amount of ₹{int(min_amt)}.",
        )

    dtype = str(coupon.get("discount_type") or "flat").lower()
    dval = float(coupon.get("discount_value") or 0)

    if dtype == "fixed_price":
        final_amt = round(min(base_price, max(1.0, dval)), 2)
    elif dtype == "percent":
        pct = max(0.0, min(95.0, dval))
        final_amt = round(max(1.0, base_price * (1.0 - pct / 100.0)), 2)
    else:
        final_amt = round(max(1.0, base_price - max(0.0, dval)), 2)

    discount_amt = round(max(0.0, base_price - final_amt), 2)
    code = str(coupon.get("code") or "").strip().upper()
    return {
        "originalAmount": base_price,
        "discountAmount": discount_amt,
        "finalAmount": final_amt,
        "couponCode": code,
        "message": str(coupon.get("title") or f"Coupon {code} applied! Saved ₹{int(discount_amt)}"),
    }


async def ensure_plan_in_supabase(plan: dict[str, Any]) -> None:
    pkg_id = str(plan.get("package_id") or "all-access").strip() or "all-access"
    pkg_name = str(plan.get("package_name") or "Complete All-Exams Pass").strip()
    plan_id = str(plan.get("id") or "all-1y").strip()
    plan_name = str(plan.get("plan_name") or "1 Year All Exams Pass").strip()
    duration_days = max(1, int(plan.get("duration_days") or 365))
    price_inr = round(max(1.0, float(plan.get("price_inr") or 149)), 2)
    includes = [str(x).strip().lower() for x in (plan.get("includes") or ["all"]) if str(x).strip()]

    await db.insert("packages", {"id": pkg_id, "name": pkg_name}, upsert=True)
    for inc in includes:
        try:
            await db.insert("package_items", {"package_id": pkg_id, "pkg": inc}, upsert=True)
        except Exception as exc:
            logger.warning("package_items upsert skipped (%s/%s): %s", pkg_id, inc, exc)
    await db.insert(
        "package_plans",
        {
            "id": plan_id,
            "package_id": pkg_id,
            "plan_name": plan_name,
            "duration_days": duration_days,
            "price_inr": price_inr,
            "is_active": bool(plan.get("is_active", True)),
        },
        upsert=True,
    )


async def grant_or_extend_user_pass(
    user_id: str,
    package_id: str,
    duration_days: int,
    payment_id: str | None = None,
) -> str:
    now_dt = datetime.now(timezone.utc)
    base_dt = now_dt

    existing, _ = await db.select(
        "user_passes",
        select="id,exp,last_payment_id",
        filters={"user_id": db.eq_(user_id), "package_id": db.eq_(package_id)},
        limit=1,
    )
    if existing and existing[0].get("exp"):
        try:
            cur_exp = datetime.fromisoformat(str(existing[0]["exp"]).replace("Z", "+00:00"))
            if cur_exp.tzinfo is None:
                cur_exp = cur_exp.replace(tzinfo=timezone.utc)
            if payment_id and str(existing[0].get("last_payment_id") or "") == str(payment_id) and cur_exp > now_dt:
                # Idempotent retry guard: this exact payment already activated/extended the pass
                await db.update(
                    "profiles",
                    {"id": db.eq_(user_id)},
                    {"is_paid": True, "expires_at": cur_exp.isoformat()},
                )
                return cur_exp.isoformat()
            if cur_exp > now_dt:
                base_dt = cur_exp
        except Exception:
            pass

    new_exp_dt = base_dt + timedelta(days=max(1, int(duration_days)))
    new_exp_iso = new_exp_dt.isoformat()

    if existing and existing[0].get("id"):
        upd_payload: dict[str, Any] = {"exp": new_exp_iso}
        if payment_id:
            upd_payload["last_payment_id"] = payment_id
        await db.update("user_passes", {"id": db.eq_(existing[0]["id"])}, upd_payload)
    else:
        row_payload: dict[str, Any] = {
            "user_id": user_id,
            "package_id": package_id,
            "exp": new_exp_iso,
        }
        if payment_id:
            row_payload["last_payment_id"] = payment_id
        await db.insert("user_passes", row_payload)

    # Also keep profiles.is_paid & max expires_at synchronized
    prof_exp_iso = new_exp_iso
    prof_rows, _ = await db.select(
        "profiles",
        select="expires_at",
        filters={"id": db.eq_(user_id)},
        limit=1,
    )
    if prof_rows and prof_rows[0].get("expires_at"):
        try:
            p_exp = datetime.fromisoformat(str(prof_rows[0]["expires_at"]).replace("Z", "+00:00"))
            if p_exp.tzinfo is None:
                p_exp = p_exp.replace(tzinfo=timezone.utc)
            if p_exp > new_exp_dt:
                prof_exp_iso = p_exp.isoformat()
        except Exception:
            pass

    await db.update(
        "profiles",
        {"id": db.eq_(user_id)},
        {"is_paid": True, "expires_at": prof_exp_iso},
    )
    return new_exp_iso
