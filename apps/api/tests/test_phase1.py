import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from cryptography.fernet import Fernet
from fastapi import HTTPException

from app.core import ai_vault, rate_limit
from app.routers import billing, saved, notifications


def test_keys_encrypted_and_scoped(monkeypatch):
    key = Fernet.generate_key().decode()
    monkeypatch.setattr(ai_vault, "get_settings", lambda: SimpleNamespace(ai_vault_key=key))
    url = "https://example.org/v1"
    raw = {"providers": [{"baseUrl": url, "apiKey": "private-test-key", "apiKeys": ["private-test-key", "backup-test-key"]}]}
    doc = ai_vault.protect("alice", raw, {})
    assert "private-test-key" not in json.dumps(doc)
    assert "backup-test-key" not in json.dumps(doc)
    public = ai_vault.public_config(doc)
    assert "vault" not in public
    assert ai_vault.protect("alice", public, doc["vault"]) == doc
    monkeypatch.setattr(ai_vault, "fetch_config", AsyncMock(return_value={"config": doc}))
    token = public["providers"][0]["apiKey"]
    provider = SimpleNamespace(baseUrl=url, apiKey=token)
    resolved = asyncio.run(ai_vault.resolve("alice", provider, [(token, "")]))
    assert resolved.apiKey == "private-test-key" and provider.apiKey == token
    for owner, endpoint in [("bob", url), ("alice", "https://elsewhere.example")]:
        with pytest.raises(HTTPException) as err:
            asyncio.run(ai_vault.resolve(owner, SimpleNamespace(baseUrl=endpoint), [(token, "")]))
        assert err.value.status_code == 409


def test_shared_limiter_enforced(monkeypatch):
    monkeypatch.setenv("VERCEL_ENV", "production")
    monkeypatch.setattr(rate_limit, "_redis_incr_window", AsyncMock(return_value=None))
    monkeypatch.setattr(rate_limit, "_shared_hits", AsyncMock(return_value=13))
    with pytest.raises(HTTPException) as error:
        asyncio.run(rate_limit.enforce_rate_limit("login_ip", "test", 12, 60))
    assert error.value.status_code == 429


def test_batch_move_500_user_scoped(monkeypatch):
    monkeypatch.setattr(saved, "_get_or_create_folder", AsyncMock(return_value=18))
    monkeypatch.setattr(saved, "_prune_empty_folders", AsyncMock())
    update = AsyncMock(side_effect=lambda table, filters, patch: [{}] * (filters["quid"].count(",") + 1))
    monkeypatch.setattr(saved.db, "update", update)
    req = saved.MoveQuestionsReq(quids=[str(i) for i in range(500)], subject="SSC", topic="Maths")
    result = asyncio.run(saved.move_saved_questions(req, SimpleNamespace(id="student")))
    assert result["moved"] == 500
    assert update.await_count == 7
    assert all(call.args[1]["user_id"] == "eq.student" for call in update.await_args_list)


@pytest.mark.anyio
async def test_digest_batch_ownership(monkeypatch):
    read = AsyncMock(return_value=[{"user_id": "two", "title": "second"}])
    monkeypatch.setattr(notifications.db, "select_all", read)
    links = [{"user_id": "one"}, {"user_id": "two"}]
    groups = [items async for _, items in notifications._digest_batches(links)]
    assert groups == [[], [{"user_id": "two", "title": "second"}]]
    read.assert_awaited_once()


@pytest.mark.anyio
async def test_retry_payment_does_not_create_order_or_upload_proof(monkeypatch):
    student = SimpleNamespace(id="u1", email="", username="demo", full_name="")
    from app.services.billing_store import default_billing_config
    config = default_billing_config()
    key = uuid4()
    monkeypatch.setattr(billing, "enforce_rate_limit", AsyncMock())
    monkeypatch.setattr(billing, "load_billing_config", AsyncMock(return_value=config))
    monkeypatch.setattr(billing, "pg_find_active_utr", AsyncMock(return_value=False))
    monkeypatch.setattr(billing, "ensure_plan_in_supabase", AsyncMock())
    monkeypatch.setattr(billing, "load_orders_index", AsyncMock(return_value={}))
    monkeypatch.setattr(billing, "save_orders_index", AsyncMock())
    monkeypatch.setattr("app.services.telegram_bot.notify_admins_upi_order", AsyncMock())
    records = []
    async def find(table, select, filters, limit):
        assert filters == {"user_id":"eq.u1", "submission_key":"eq."+str(key)}
        return records, None
    async def insert(table, row):
        records.append({**row,"id":"pay1"})
        return records
    monkeypatch.setattr(billing.db, "select", find)
    monkeypatch.setattr(billing.db, "insert", insert)
    args = dict(planId=config["plans"][0]["id"], utr="123456789012", couponCode="", note="",
                submissionKey=key, file=None, user=student)
    first = await billing.submit_upi_payment(**args)
    second = await billing.submit_upi_payment(**args)
    assert first["order"]["order_id"] == second["order"]["order_id"]
    assert second["replayed"] and len(records) == 1
    with pytest.raises(HTTPException) as error:
        await billing.submit_upi_payment(**{**args,"note":"different"})
    assert error.value.status_code == 409
