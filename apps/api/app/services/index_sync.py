"""Validate the local question bank offline or reconcile changed private B2 papers.

There is no public index output. Only the authenticated server job and the explicit CLI publish mode write changes.
"""
import asyncio
from collections import Counter
from functools import lru_cache
import gzip
import hashlib
import json
from pathlib import Path
import time
import re

from botocore.exceptions import ConnectionClosedError, ReadTimeoutError

from app.core.b2 import b2_storage
from app.core.config import get_settings
from app.core.static_catalog import public_snapshot
from app.core.supabase_db import db
from app.services.pyq_index import decode_row, make_index_row


def root_pack(key):
    # Some legacy manifests point directly to private bucket-root pack names.
    return re.fullmatch(r"[a-zA-Z0-9_-]+-qb-[0-9]+[.]json(?:[.]gz)?", key) is not None


def alias(key, inventory):
    if key in inventory:
        return key
    choices = [k for k in ("qb/" + key, "qb/packs/" + key, "packs/" + key) if k in inventory]
    if len(choices) != 1:
        raise ValueError("Unresolved or ambiguous pack key")
    return choices[0]


def upload_pack(client, bucket, key, blob):
    # Only retry identical, content-addressed writes. Reads use the shared budget.
    for attempt in range(3):
        try:
            client.put_object(Bucket=bucket, Key=key, Body=blob, ContentType="application/gzip")
            return
        except (ConnectionClosedError, ReadTimeoutError):
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def verified_seed(local, key, etag, size):
    """Reuse a local B2 object only when its length and single-part ETag match."""
    if root_pack(key):
        key = "qb/packs/" + key
    if not key.startswith(("tests/", "qb/", "packs/")) or ".." in key.split("/"):
        return None
    path = (local / key).resolve()
    if not path.is_relative_to(local.resolve()) or not path.is_file() or path.stat().st_size != size:
        return None
    data = path.read_bytes()
    if hashlib.md5(data, usedforsecurity=False).hexdigest() == etag:
        return data
    return None


class NoLocalCopy(Exception):
    pass


class StopBatch(Exception):
    pass


async def run(args, *, local=None, max_seconds=None):
    s = get_settings()
    start = time.monotonic()
    local = local or Path("/nonexistent")
    stats = Counter()
    known = {}
    objects = {}
    if args.publish:
        if not (s.b2_enabled and s.b2_shared_budget and s.supabase_url and s.supabase_service_role_key):
            raise RuntimeError("Private B2, Supabase and shared budget required")
        client = b2_storage._get_client()

        def list_sources():
            pages = client.get_paginator("list_objects_v2")
            for page in pages.paginate(Bucket=s.b2_private_bucket, Delimiter="/"):
                for o in page.get("Contents", []):
                    if root_pack(o["Key"]):
                        objects[o["Key"]] = (o["ETag"].strip('"'), o["Size"])
            for prefix in ("tests/", "qb/", "packs/"):
                for page in pages.paginate(Bucket=s.b2_private_bucket, Prefix=prefix):
                    for o in page.get("Contents", []):
                        objects[o["Key"]] = (o["ETag"].strip('"'), o["Size"])

        await asyncio.to_thread(list_sources)
        rows = await db.select_all("sp_pyq_index", select="id,sources,questions", max_rows=500000)
        known = {r["id"]: r for r in rows}
    else:
        for folder in ("tests", "qb", "packs"):
            for p in (local / folder).rglob("*.json"):
                objects[p.relative_to(local).as_posix()] = ("offline", p.stat().st_size)

    @lru_cache(maxsize=3)
    def read(key):
        if not args.publish:
            return json.loads((local / key).read_bytes())
        expected, size = objects[key]
        if args.local_only:
            data = verified_seed(local, key, expected, size)
            if data is None:
                raise NoLocalCopy
            stats["verified_local"] += 1
            return json.loads(gzip.decompress(data) if key.endswith(".gz") else data)
        if stats["reads"] >= args.reads or stats["bytes"] + size > args.megabytes * 1_000_000:
            raise StopBatch
        from app.core.read_budget import reserve
        reserve()
        stats["reads"] += 1
        stats["bytes"] += size
        data = client.get_object(Bucket=s.b2_private_bucket, Key=key, IfMatch='"' + expected + '"')["Body"].read()
        return json.loads(gzip.decompress(data) if key.endswith(".gz") else data)

    def publish(key, blob):
        if key in objects:
            return
        if args.publish:
            upload_pack(client, s.b2_private_bucket, key, blob)
        objects[key] = (hashlib.sha256(blob).hexdigest(), len(blob))
        stats["packs"] += 1
        stats["compressed_bytes"] += len(blob)

    tests = {k[6:-5]: k for k in objects if k.startswith("tests/") and k.endswith(".json")}
    if not tests:
        raise RuntimeError("Empty inventory. Refusing to reconcile.")
    ids = {e["test_id"] for e in public_snapshot()["builder"]}
    if args.publish:
        ids.update(r["id"] for r in await db.select_all("catalog_runtime_items", select="id"))
    stats["catalog_tests"] = len(ids)
    stats["direct_manifests"] = len(ids.intersection(tests))
    stats["inventory_tests"] = len(tests)
    # A missing source must not keep stale private content searchable.
    if args.publish and not args.local_only:
        missing = known.keys() - tests.keys()
        if getattr(s, "strg_enabled", False) and missing:
            # During migration a missing key is not evidence of deletion.
            stats["deferred_reconciliation"] = len(missing)
            missing = set()
        if len(missing) > max(10, len(known) // 10):
            raise RuntimeError("Unexpected inventory shrink. Reconcile manually.")
        for tid in missing:
            await db.delete("sp_pyq_index", {"id": db.eq_(tid)})
            stats["removed"] += 1

    def current(tid):
        sources = known.get(tid, {}).get("sources", {})
        return sources and all(objects.get(k, (None,))[0] == v for k, v in sources.items())

    changed = [tid for tid in tests if not current(tid)]
    stats["pending"] = len(changed)
    if args.local_only:
        local_tests = {p.stem for p in (local / "tests").glob("*.json")}
        changed = [tid for tid in changed if tid in local_tests]

    def build_paper(tid):
        key = tests[tid]
        man = read(key)
        keys = list(dict.fromkeys(alias(k, objects) for k in man["pack_keys"]))
        if any(not (k.startswith(("qb/", "packs/")) or root_pack(k)) or k.startswith("qb/indexed/") for k in keys):
            raise ValueError("Invalid pack source")
        sources = {k: objects[k][0] for k in [key, *keys]}
        packs = [read(k) for k in keys]

        def lookup(uid, bank=packs):
            matches = [p[uid] for p in bank if uid in p]
            if len(matches) != 1:
                raise ValueError("Missing or ambiguous reference")
            return matches[0]

        row = make_index_row(tid, man, sources, lookup, publish)
        decode_row(row)
        return row

    # Prioritize edits to existing sources, then papers visible in the catalogue.
    for tid in sorted(changed, key=lambda t: (t not in known, t not in ids, t)):
        if args.publish and stats["indexed"] >= args.batch:
            break
        if max_seconds and time.monotonic() - start >= max_seconds:
            stats["time_limit"] = 1
            break
        try:
            row = await asyncio.to_thread(build_paper, tid)
            if args.publish:
                await db.insert("sp_pyq_index", row, upsert=True)
            stats["indexed"] += 1
            stats["pending"] -= 1
            stats["appearances"] += row["questions"]
            stats["encoded_index_bytes"] += len(row["payload"])
            stats["vocabulary_bytes"] += len(json.dumps(row["words"], ensure_ascii=False).encode())
        except NoLocalCopy:
            stats["deferred"] += 1
        except StopBatch:
            break
        except (ValueError, KeyError, TypeError, IndexError):
            stats["unresolved"] += 1
    return dict(stats)


async def scheduled_batch(*, check_only=False):
    """Fixed server-side limits. Never accept source keys or SQL from a job request."""
    from types import SimpleNamespace
    from fastapi import HTTPException
    from botocore.exceptions import ClientError
    from app.core.read_budget import _today

    s = get_settings()
    if not (s.b2_enabled and s.b2_shared_budget and s.question_index_enabled):
        raise HTTPException(503, "Index sync disabled")
    client = await db.get_client()
    res = await client.post(db._rest_url("rpc/sp_database_bytes"), headers=db._headers(), json={})
    res.raise_for_status()
    size = int(res.json())
    if size >= 380_000_000:
        return {"paused": "database_size", "database_bytes": size}
    usage, _ = await db.select("sp_read_usage", filters={"day": db.eq_(_today())}, limit=1)
    if not getattr(s, "strg_enabled", False) and usage and usage[0]["reads"] >= 2000:
        return {"paused": "read_budget"}
    if check_only:
        return {"ready": True, "database_bytes": size}
    try:
        return await run(SimpleNamespace(publish=True, local_only=False, batch=12,
                                         reads=25, megabytes=40), max_seconds=100)
    except ClientError as exc:
        detail = exc.response.get("Error", {})
        if detail.get("Code") == "AccessDenied" and "cap exceeded" in detail.get("Message", "").lower():
            return {"paused": "provider_cap"}
        raise HTTPException(503, "Unable to sync private storage") from None
