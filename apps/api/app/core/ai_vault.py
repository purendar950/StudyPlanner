"""Authenticated encryption for per-user provider keys. Clients keep opaque references."""
from copy import deepcopy
import json
import re
from uuid import uuid4

from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException

from app.core.config import get_settings
from app.core.supabase_db import db

PREFIX = "spref_"


def cipher() -> Fernet:
    secret = get_settings().ai_vault_key.strip()
    if not secret:
        raise HTTPException(503, "Account key storage is temporarily unavailable.")
    return Fernet(secret.encode())


def _binding(uid, ref, url, account, mode):
    match = re.match(r"https://api\.cloudflare\.com/client/v4/accounts/([a-f0-9]+)(?:/|$)", url.strip(), re.I)
    account = account.strip() or (match[1] if match else "")
    return [str(uid), ref, url.strip().rstrip("/"), account, mode == "horde"]


def _open(vault, uid, ref, url, account, mode):
    try:
        binding, key = json.loads(cipher().decrypt(vault[ref].encode()))
    except (InvalidToken, ValueError, KeyError, TypeError, AttributeError):
        raise HTTPException(409, "Refresh AI settings or enter the provider key again.") from None
    if binding != _binding(uid, ref, url, account, mode):
        raise HTTPException(409, "Enter a new key when changing the provider or account.")
    return key


def protect(uid, config, previous):
    """Return a JSON document and retain only references that are still in use."""
    result = deepcopy(config)
    vault = {}
    for provider in result.get("providers", []):
        url = provider["baseUrl"]
        mode = provider.get("mode")
        accounts = provider.get("accountIds") or []
        refs = []
        keys = provider.get("apiKeys") or []
        primary = provider.get("apiKey")
        if primary and primary not in keys:
            keys = [primary, *keys]
        for index, key in enumerate(keys):
            if not key:
                continue
            acct = accounts[index] if index < len(accounts) else ""
            if key.startswith(PREFIX):
                _open(previous, uid, key, url, acct, mode)
                ref = key
                vault[ref] = previous[ref]
            else:
                ref = PREFIX + uuid4().hex
                payload = [_binding(uid, ref, url, acct, mode), key]
                vault[ref] = cipher().encrypt(json.dumps(payload).encode()).decode()
            refs.append(ref)
        provider.update(apiKey=refs[0] if refs else "", apiKeys=refs)
    result["vault"] = vault
    return result


def public_config(config):
    return {k: config[k] for k in ("providers", "activeId", "autoFallback") if k in config}


async def fetch_config(uid):
    rows, _ = await db.select("user_ai_configs", select="config,updated_at",
                              filters={"user_id": db.eq_(uid)}, limit=1)
    return rows[0] if rows else None


async def read_config(uid):
    # Migrate legacy JSON only when the version we read is still current.
    for _ in range(2):
        row = await fetch_config(uid)
        if not row:
            return None
        cfg = row["config"]
        doc = protect(uid, cfg, cfg.get("vault", {}))
        if doc == cfg:
            return row
        updated = await db.update("user_ai_configs", {
            "user_id": db.eq_(uid), "updated_at": db.eq_(row["updated_at"]),
        }, {"config": doc})
        if updated:
            return {**row, "config": doc}
    raise HTTPException(409, "Settings changed on another device. Please retry.")


async def resolve(uid, provider, pairs):
    if provider is None or not any(k.startswith(PREFIX) for k, _ in pairs):
        return provider
    row = await fetch_config(uid)
    vault = (row or {}).get("config", {}).get("vault", {})
    result = deepcopy(provider)
    keys = [_open(vault, uid, key, provider.baseUrl, acct, getattr(provider, "mode", ""))
            if key.startswith(PREFIX) else key for key, acct in pairs]
    result.apiKey = keys[0]
    result.apiKeys = keys
    result.accountIds = [acct for _, acct in pairs]
    return result
