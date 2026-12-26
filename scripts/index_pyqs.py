"""Validate the local question bank offline or reconcile changed private B2 papers.

There is no public index output. Remote operation requires explicit --publish.
"""
import argparse
import asyncio
from collections import Counter
from functools import lru_cache
import gzip
import hashlib
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "apps/api"))

from app.core.b2 import b2_storage  # noqa: E402
from app.core.config import get_settings  # noqa: E402
from app.core.static_catalog import public_snapshot  # noqa: E402
from app.core.supabase_db import db  # noqa: E402
from app.services.pyq_index import decode_row, make_index_row  # noqa: E402


def alias(key, inventory):
    if key in inventory:
        return key
    choices = [k for k in ("qb/" + key, "qb/packs/" + key) if k in inventory]
    if len(choices) != 1:
        raise ValueError("Unresolved or ambiguous pack key")
    return choices[0]


class StopBatch(Exception):
    pass


async def run(args):
    s = get_settings()
    local = root / "b2-seed/private"
    stats = Counter()
    known = {}
    objects = {}
    if args.publish:
        if not (s.b2_enabled and s.b2_shared_budget and s.supabase_url and s.supabase_service_role_key):
            raise SystemExit("Private B2, Supabase and shared budget required")
        client = b2_storage._get_client()
        pages = client.get_paginator("list_objects_v2")
        for prefix in ("tests/", "qb/", "packs/"):
            for page in pages.paginate(Bucket=s.b2_private_bucket, Prefix=prefix):
                for o in page.get("Contents", []):
                    objects[o["Key"]] = (o["ETag"].strip('"'), o["Size"])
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
            client.put_object(Bucket=s.b2_private_bucket, Key=key, Body=blob, ContentType="application/gzip")
        objects[key] = (hashlib.sha256(blob).hexdigest(), len(blob))
        stats["packs"] += 1
        stats["compressed_bytes"] += len(blob)

    tests = {k[6:-5]: k for k in objects if k.startswith("tests/") and k.endswith(".json")}
    if not tests:
        raise SystemExit("Empty inventory. Refusing to reconcile.")
    ids = {e["test_id"] for e in public_snapshot()["builder"]}
    if args.publish:
        ids.update(r["id"] for r in await db.select_all("catalog_runtime_items", select="id"))
    stats["catalog_tests"] = len(ids)
    stats["direct_manifests"] = len(ids.intersection(tests))
    stats["inventory_tests"] = len(tests)
    # A missing source must not keep stale private content searchable.
    if args.publish:
        missing = known.keys() - tests.keys()
        if len(missing) > max(10, len(known) // 10):
            raise SystemExit("Unexpected inventory shrink. Reconcile manually.")
        for tid in missing:
            await db.delete("sp_pyq_index", {"id": db.eq_(tid)})
            stats["removed"] += 1

    def current(tid):
        sources = known.get(tid, {}).get("sources", {})
        return sources and all(objects.get(k, (None,))[0] == v for k, v in sources.items())

    changed = [tid for tid in tests if not current(tid)]
    stats["pending"] = len(changed)
    # Prioritize edits to existing sources, then papers visible in the catalogue.
    for tid in sorted(changed, key=lambda t: (t not in known, t not in ids, t)):
        if args.publish and stats["indexed"] >= args.batch:
            break
        try:
            key = tests[tid]
            man = read(key)
            keys = list(dict.fromkeys(alias(k, objects) for k in man["pack_keys"]))
            if any(not k.startswith(("qb/", "packs/")) or k.startswith("qb/indexed/") for k in keys):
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
            if args.publish:
                await db.insert("sp_pyq_index", row, upsert=True)
            stats["indexed"] += 1
            stats["pending"] -= 1
            stats["appearances"] += row["questions"]
            stats["encoded_index_bytes"] += len(row["payload"])
            stats["vocabulary_bytes"] += len(json.dumps(row["words"], ensure_ascii=False).encode())
        except StopBatch:
            break
        except (ValueError, KeyError, TypeError, IndexError):
            stats["unresolved"] += 1
    print(json.dumps(stats, sort_keys=True))
    if stats["unresolved"]:
        raise SystemExit("Unresolved papers. Previous versions retained.")


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--publish", action="store_true")
    parser.add_argument("--reads", type=int, default=100)
    parser.add_argument("--megabytes", type=int, default=50)
    parser.add_argument("--batch", type=int, default=60)
    try:
        await run(parser.parse_args())
    finally:
        await db.aclose()


if __name__ == "__main__":
    asyncio.run(main())
