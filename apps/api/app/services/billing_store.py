import asyncio
from copy import deepcopy
from datetime import datetime, timezone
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

# C3 fix: the authoritative order store is the Postgres `payments` table.
# billing/orders.json on B2 stays as a best-effort mirror only — its
# read-modify-write under an in-process asyncio lock silently lost concurrent
# updates across Vercel serverless instances (paid orders vanishing from the
# admin queue / user order lists).
PAYMENTS_EXTENDED_SELECT = (
    "id,user_id,plan_id,order_id,amount_paid,status,created_at,"
    "utr,coupon_code,proof_key,payer_note,metadata,verified_by,verified_at,admin_note"
)
PAYMENTS_BASE_SELECT = "id,user_id,plan_id,order_id,amount_paid,status,created_at"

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
    # An explicitly empty list means the admin removed every plan; only fall
    # back to DEFAULT_PLANS when the key is missing / malformed.
    if isinstance(raw.get("plans"), list):
        base["plans"] = raw["plans"]
    if isinstance(raw.get("coupons"), list):
        base["coupons"] = raw["coupons"]
    base["updated_at"] = str(raw.get("updated_at") or "")
    return base


async def load_billing_config(fresh: bool = False) -> dict[str, Any]:
    global _last_good_config
    try:
        doc = await b2_storage.get_json("private", BILLING_CONFIG_KEY, ttl=(0 if fresh else 300))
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


async def _load_b2_orders_index(fresh: bool = True) -> dict[str, dict[str, Any]]:
    """Legacy B2 mirror of the order index (may be missing or stale)."""
    try:
        doc = await b2_storage.get_json("private", ORDERS_INDEX_KEY, ttl=(0 if fresh else 180))
    except FileNotFoundError:
        return {}
    if not isinstance(doc, dict):
        return {}
    orders = doc.get("orders")
    if not isinstance(orders, dict):
        return {}
    return {str(k): v for k, v in orders.items() if isinstance(v, dict)}


async def pg_load_payments() -> tuple[list[dict[str, Any]], bool]:
    """Load all payment rows. Returns (rows, extended_columns_ok).

    Degrades gracefully when the extended payments columns (utr, coupon_code,
    metadata, ...) have not been migrated yet.
    """
    try:
        rows = await db.select_all("payments", select=PAYMENTS_EXTENDED_SELECT, order="created_at.asc,id.asc")
        return rows, True
    except httpx.HTTPStatusError as exc:
        status = exc.response.status_code if exc.response is not None else 0
        if status != 400:
            logger.warning("payments extended query failed: %s", exc)
            return [], False
    except Exception as exc:
        logger.warning("payments extended query failed: %s", exc)
        return [], False
    try:
        rows = await db.select_all("payments", select=PAYMENTS_BASE_SELECT, order="created_at.asc,id.asc")
        return rows, False
    except Exception as exc:
        logger.warning("payments base query failed: %s", exc)
        return [], False


def _pg_row_to_order(row: dict[str, Any], extended_ok: bool) -> dict[str, Any]:
    """Map a payments row to the order-record shape the frontend expects."""
    rec: dict[str, Any] = {}
    if extended_ok and isinstance(row.get("metadata"), dict):
        rec.update(row["metadata"])
    rec.update(
        {
            "order_id": str(row.get("order_id") or ""),
            "user_id": str(row.get("user_id") or ""),
            "plan_id": str(row.get("plan_id") or ""),
            "final_amount": row.get("amount_paid"),
            "status": str(row.get("status") or "created"),
            "created_at": str(row.get("created_at") or ""),
            "payment_id": str(row.get("id") or ""),
        }
    )
    if extended_ok:
        if row.get("utr") is not None:
            rec["utr"] = str(row.get("utr") or "").upper()
        if row.get("coupon_code") is not None:
            rec["coupon_code"] = str(row.get("coupon_code") or "")
        if row.get("proof_key") is not None:
            rec["proof_key"] = str(row.get("proof_key") or "")
        if row.get("payer_note") is not None:
            rec["payer_note"] = str(row.get("payer_note") or "")
        if row.get("verified_by"):
            rec["verified_by"] = str(row["verified_by"])
        if row.get("verified_at"):
            rec["verified_at"] = str(row["verified_at"])
        if row.get("admin_note"):
            rec["admin_note"] = str(row["admin_note"])
    return rec


async def load_orders_index(fresh: bool = True) -> dict[str, dict[str, Any]]:
    """Merged order index: Postgres `payments` rows (authoritative) layered over
    the legacy B2 mirror (contributing extra display fields for old orders)."""
    b2_orders: dict[str, dict[str, Any]] = {}
    b2_error: Exception | None = None
    try:
        b2_orders = await _load_b2_orders_index(fresh)
    except HTTPException as exc:
        b2_error = exc
    except Exception as exc:
        b2_error = exc

    pg_rows, extended_ok = await pg_load_payments()
    if not pg_rows and not b2_orders:
        if b2_error is not None:
            if isinstance(b2_error, HTTPException):
                raise b2_error
            raise HTTPException(
                status_code=503,
                detail=f"Billing orders storage unavailable: {b2_error}",
            ) from b2_error
        return {}

    merged: dict[str, dict[str, Any]] = dict(b2_orders)
    for row in pg_rows:
        oid = str(row.get("order_id") or "")
        if not oid:
            continue
        base = dict(b2_orders.get(oid) or {})
        # PG wins on status + core fields; B2 record supplies legacy extras.
        merged[oid] = {**base, **_pg_row_to_order(row, extended_ok)}
    return merged


async def pg_update_order_fields(order_id: str, payload: dict[str, Any]) -> None:
    """Best-effort persist of order fields (admin annotations) to Postgres.
    Silently skipped when the extended columns have not been migrated yet."""
    if not order_id or not payload:
        return
    try:
        await db.update("payments", {"order_id": db.eq_(order_id)}, payload)
    except Exception as exc:
        logger.warning("pg_update_order_fields(%s) skipped: %s", order_id, exc)


async def pg_count_coupon_redemptions(code: str) -> int | None:
    """Coupon redemptions derived from payment rows (None when not migrated)."""
    clean = str(code or "").strip().upper()
    if not clean:
        return None
    try:
        _, total = await db.select(
            "payments",
            select="id",
            filters={"coupon_code": db.eq_(clean), "status": "in.(pending_verification,completed)"},
            limit=1,
            count_exact=True,
        )
        return int(total or 0)
    except Exception as exc:
        logger.warning("pg_count_coupon_redemptions(%s) unavailable: %s", clean, exc)
        return None


async def effective_coupon_used_count(cfg: dict[str, Any], code: str) -> int:
    """max(B2 config counter, PG-derived redemptions).

    The B2 counter under-counts when concurrent serverless instances race on
    billing/config.json; the payments table is immune to that race."""
    clean = str(code or "").strip().upper()
    b2_count = 0
    for c in (cfg.get("coupons") or []):
        if isinstance(c, dict) and str(c.get("code") or "").strip().upper() == clean:
            b2_count = int(c.get("used_count") or 0)
            break
    pg_count = await pg_count_coupon_redemptions(clean)
    return max(b2_count, pg_count if pg_count is not None else 0)


async def save_orders_index(orders: dict[str, dict[str, Any]]) -> None:
    """Best-effort mirror write of the order index to B2 (Postgres is authoritative)."""
    payload = {
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "orders": orders,
    }
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    try:
        await b2_storage.upload_bytes("private", ORDERS_INDEX_KEY, raw, "application/json")
        b2_storage.purge_cache(ORDERS_INDEX_KEY)
    except Exception as exc:
        logger.warning("save_orders_index mirror write failed (PG remains authoritative): %s", exc)


def normalize_utr(raw_utr: str) -> str:
    clean = re.sub(r"[^A-Za-z0-9]", "", str(raw_utr or "")).upper()
    if not re.fullmatch(r"[A-Z0-9]{8,36}", clean):
        raise HTTPException(
            status_code=400,
            detail="Enter a valid 8–36 character UPI UTR / Transaction Reference ID (e.g. 12-digit PhonePe UTR).",
        )
    return clean


# Plan evaluation / plan sync / pass-grant logic moved to app.services.billing_pass
# (module split keeps files reviewable). Re-exported here so every existing
# `from app.services.billing_store import ...` keeps working unchanged.
from app.services.billing_pass import (  # noqa: E402,F401
    ensure_plan_in_supabase,
    evaluate_plan_coupon,
    grant_or_extend_user_pass,
)
