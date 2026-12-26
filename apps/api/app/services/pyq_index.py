"""Server-only per-paper search records. Answers and options stay in private immutable packs."""
import base64
import gzip
import hashlib
import json
import time

from app.core.config import get_settings
from app.core.supabase_db import db
from app.services.builder_matcher import question_has_diagram
from app.services.question_finder import index_needles, index_words


def compress(value):
    raw = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    return gzip.compress(raw, compresslevel=6, mtime=0)


def make_index_row(tid, manifest, sources, lookup, publish, target_bytes=400_000):
    meta = manifest.get("meta") or {}
    doc = {"meta": {k: meta[k] for k in ("id", "type", "catalogType", "pkg", "live_from", "allow_practice") if k in meta},
           "sections": {}, "questions": {}, "locations": {}}
    words = set()
    chunk = {}
    size = 0
    count = 0

    def flush():
        if not chunk:
            return
        blob = compress(chunk)
        key = "qb/indexed/" + hashlib.sha256(blob).hexdigest() + ".json.gz"
        publish(key, blob)
        doc["locations"].update(dict.fromkeys(chunk, key))
        chunk.clear()

    for name, section in manifest["sections"].items():
        pairs = section if isinstance(section, list) else section["questions"]
        doc["sections"][name] = []
        for pair in pairs:
            lid, uid = str(pair[0]), str(pair[1])
            doc["sections"][name].append([lid, uid])
            count += 1
            if uid in doc["questions"]:
                continue
            body = lookup(uid)
            if not isinstance(body, dict):
                raise ValueError("Unresolved question reference")
            # Keep the original bilingual fields so exact maths matching stays identical.
            record = {k: body[k] for k in ("question", "subject", "topic", "tags") if k in body}
            record["diagram"] = question_has_diagram(body)
            words.update(index_words(record))
            doc["questions"][uid] = record
            n = len(json.dumps(body, ensure_ascii=False).encode())
            if chunk and size + n > target_bytes:
                flush()
                size = 0
            chunk[uid] = body
            size += n
    flush()
    if not count or set(doc["locations"]) != set(doc["questions"]):
        raise ValueError("Incomplete paper")
    data = compress(doc)
    return {"id": tid, "revision": hashlib.sha256(data).hexdigest(), "sources": sources,
            "words": sorted(w for w in words if len(w) <= 120), "questions": count, "payload": base64.b64encode(data).decode()}


def decode_row(row):
    raw = base64.b64decode(row["payload"], validate=True)
    if hashlib.sha256(raw).hexdigest() != row["revision"]:
        raise ValueError("Invalid index revision")
    return json.loads(gzip.decompress(raw))


async def indexed_papers(ids):
    if not get_settings().question_index_enabled:
        return {}
    result = {}
    for start in range(0, len(ids), 40):
        rows, _ = await db.select("sp_pyq_index", select="id,revision,payload",
                                  filters={"id": db.in_(ids[start:start + 40])})
        for row in rows:
            result[row["id"]] = decode_row(row)
    return result

async def matching_papers(search):
    if not get_settings().question_index_enabled:
        return None
    terms = index_needles(search)
    if not terms or any(len(t) > 120 for t in terms):
        return None
    # RPC POST avoids URL length limits with long Hindi prompts.
    result = set()
    client = await db.get_client()
    for start in range(0, 500_000, 500):
        response = await client.post(db._rest_url("rpc/sp_matching_papers"), headers=db._headers(),
                                     json={"needles": terms, "start_at": start})
        response.raise_for_status()
        rows = response.json()
        result.update(r["id"] for r in rows)
        if len(rows) < 500:
            return result
    raise RuntimeError("Paper search exceeded the inventory limit")

_inventory = None


async def inventory():
    """A partial backfill must not hide unindexed papers from the finder."""
    global _inventory
    if not get_settings().question_index_enabled:
        return set()
    if _inventory is None or time.monotonic() - _inventory[0] > 300:
        rows = await db.select_all("sp_pyq_index", select="id", max_rows=500_000)
        _inventory = (time.monotonic(), {row["id"] for row in rows})
    return _inventory[1]
