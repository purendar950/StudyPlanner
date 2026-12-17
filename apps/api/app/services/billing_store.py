import asyncio
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
import re
from typing import Any

from fastapi import HTTPException
import httpx

from app.core.b2 import b2_storage
from app.core.logging_utils import get_logger
from app.core.supabase_db import db

logger = get_logger("billing")

BILLING_CONFIG_KEY = "billing/config.json"
ORDERS_INDEX_KEY = "billing/orders.json"
orders_lock = asyncio.Lock()
config_lock = asyncio.Lock()
_last_good_config: dict[str, Any] | None = None

DEFAULT_UPI_SETTINGS: dict[str, str] = {
    "upi_id": "9454084629-2@ybl",
    "payee_name": "PURENDAR CHAUHAN",
    "qr_url": "/upi-qr.png",
    "custom_qr_key": "",
    "promo_text": "Limited Offer: Apply coupon SP2026 to unlock 1 Year Complete Pass for only ₹99!",
}

DEFAULT_PLANS: list[dict[str, Any]] = [
    {
        "id": "all-1y",
        "package_id": "all-access",
        "package_name": "Complete All-Exams Pass",
        "plan_name": "1 Year All Exams Pass",
        "description": (
            "Full access to all PAID Mocks, Chapter-Wise PYQs, Sectional Tests, Rank Analytics "
            "& Unlimited AI Builder across SSC, Railway, IB, DSSSB & Computer Operator."
        ),
        "duration_days": 365,
        "price_inr": 149.0,
        "mrp_inr": 299.0,
        "includes": ["all", "ssc", "railway", "rrb", "cop", "ib", "dsssb"],
        "badge": "MOST POPULAR",
        "is_active": True,
    }
]

DEFAULT_COUPONS: list[dict[str, Any]] = [
    {
        "code": "SP2026",
        "title": "Special Launch Offer — Pay Only ₹99 for 1 Year",
        "discount_type": "fixed_price",  # fixed_price | flat | percent
        "discount_value": 99.0,
        "min_amount": 149.0,
        "plan_ids": ["all-1y"],
        "max_uses": 0,
        "used_count": 0,
        "expires_at": "",
        "partner_name": "StudyPlanner Official",
        "is_active": True,
    }
]


def default_billing_config() -> dict[str, Any]:
    return {
        "upi": deepcopy(DEFAULT_UPI_SETTINGS),
        "plans": deepcopy(DEFAULT_PLANS),
        "coupons": deepcopy(DEFAULT_COUPONS),
        "updated_at": "",
    }


def _merge_config_defaults(raw: dict[str, Any] | None) -> dict[str, Any]:
    base = default_billing_config()
    if not isinstance(raw, dict):
        return base
    if isinstance(raw.get("upi"), dict):
        base["upi"] = {**base["upi"], **{k: v for k, v in raw["upi"].items() if v is not None}}
    if isinstance(raw.get("plans"), list) and raw["plans"]:
        base["plans"] = raw["plans"]
    if isinstance(raw.get("coupons"), list):
        base["coupons"] = raw["coupons"]
    base["updated_at"] = str(raw.get("updated_at") or "")
    return base


async def load_billing_config(fresh: bool = False) -> dict[str, Any]:
    global _last_good_config
    try:
        doc = await b2_storage.get_json("private", BILLING_CONFIG_KEY, ttl=(0 if fresh else 15))
        merged = _merge_config_defaults(doc if isinstance(doc, dict) else None)
        _last_good_config = deepcopy(merged)
        return merged
    except FileNotFoundError:
        return default_billing_config()
    except Exception as exc:
        if not fresh and _last_good_config is not None:
            logger.warning("Serving last-known-good billing config after B2 error: %s", exc)
            return deepcopy(_last_good_config)
        raise HTTPException(
            status_code=503,
            detail="Billing configuration is temporarily unavailable. Please retry in a moment.",
        ) from exc


async def save_billing_config(cfg: dict[str, Any]) -> dict[str, Any]:
    global _last_good_config
    merged = _merge_config_defaults(cfg)
    merged["updated_at"] = datetime.now(timezone.utc).isoformat()
    raw = json.dumps(merged, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    await b2_storage.upload_bytes("private", BILLING_CONFIG_KEY, raw, "application/json")
    b2_storage.purge_cache(BILLING_CONFIG_KEY)
    _last_good_config = deepcopy(merged)
    return merged


async def increment_coupon_usage(code: str) -> None:
    clean = str(code or "").strip().upper()
    if not clean:
        return
    async with config_lock:
        cfg = await load_billing_config(fresh=True)
        changed = False
        for c in cfg["coupons"]:
            if str(c.get("code") or "").strip().upper() == clean:
                c["used_count"] = int(c.get("used_count") or 0) + 1
                changed = True
                break
        if changed:
            await save_billing_config(cfg)


async def pg_find_active_utr(clean_utr: str) -> bool:
    try:
        rows, _ = await db.select(
            "payments",
            select="id,status",
            filters={
                "utr": db.eq_(clean_utr),
                "status": "in.(pending_verification,completed)",
            },
            limit=1,
        )
        return bool(rows)
    except httpx.HTTPStatusError as exc:
        if exc.response is not None and exc.response.status_code == 400:
            return False
        return False
    except Exception:
        return False


def is_pg_unique_violation(exc: BaseException) -> bool:
    if isinstance(exc, httpx.HTTPStatusError) and exc.response is not None:
        if exc.response.status_code == 409:
            return True
        txt = exc.response.text or ""
        return "23505" in txt or "duplicate key" in txt.lower()
    return False


async def load_orders_index(fresh: bool = True) -> dict[str, dict[str, Any]]:
    try:
        doc = await b2_storage.get_json("private", ORDERS_INDEX_KEY, ttl=(0 if fresh else 10))
    except FileNotFoundError:
        return {}
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Billing orders storage unavailable: {exc}",
        ) from exc

    if not isinstance(doc, dict):
        return {}
    orders = doc.get("orders")
    if not isinstance(orders, dict):
        return {}
    return {str(k): v for k, v in orders.items() if isinstance(v, dict)}


async def save_orders_index(orders: dict[str, dict[str, Any]]) -> None:
    payload = {
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "orders": orders,
    }
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    await b2_storage.upload_bytes("private", ORDERS_INDEX_KEY, raw, "application/json")
    b2_storage.purge_cache(ORDERS_INDEX_KEY)


def normalize_utr(raw_utr: str) -> str:
    clean = re.sub(r"[^A-Za-z0-9]", "", str(raw_utr or "")).upper()
    if not re.fullmatch(r"[A-Z0-9]{8,36}", clean):
        raise HTTPException(
            status_code=400,
            detail="Enter a valid 8–36 character UPI UTR / Transaction Reference ID (e.g. 12-digit PhonePe UTR).",
        )
    return clean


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
        select="id,exp",
        filters={"user_id": db.eq_(user_id), "package_id": db.eq_(package_id)},
        limit=1,
    )
    if existing and existing[0].get("exp"):
        try:
            cur_exp = datetime.fromisoformat(str(existing[0]["exp"]).replace("Z", "+00:00"))
            if cur_exp.tzinfo is None:
                cur_exp = cur_exp.replace(tzinfo=timezone.utc)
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
