"""Resumable, single-writer B2 migration. Keep current and production files intact."""
import hashlib
import os
from pathlib import Path
import sys
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from urllib.parse import quote
from urllib.request import urlopen
from urllib.error import HTTPError

from botocore.exceptions import ClientError
from check_strg import clients
from strg_manifests import inventory, match

DEST = "studyplanner"


def listing(client, bucket):
    for page in client.get_paginator("list_objects_v2").paginate(Bucket=bucket):
        yield from page.get("Contents", [])


def transfer(src, dst, job, candidate=None):
    bucket, obj, key = job
    tag = obj["ETag"].strip('"')
    args = dict(Bucket=DEST, Key=key)
    if candidate is None:
        raw = src.get_object(Bucket=bucket, Key=obj["Key"], IfMatch=obj["ETag"])
        payload = raw["Body"].read()
    else:
        raw = {"ContentType": "application/json"}
        payload = candidate
    if len(payload) != obj["Size"]:
        raise IOError("Source length mismatch")
    if len(tag) == 32 and hashlib.md5(payload).hexdigest() != tag:
        raise IOError("Source digest mismatch")
    attrs = {x: raw[x] for x in ("ContentType", "ContentEncoding", "ContentDisposition",
                                 "CacheControl", "ContentLanguage") if x in raw}
    meta = dict(raw.get("Metadata", {}), sha256=hashlib.sha256(payload).hexdigest(), sourceetag=tag)
    # STRG rejects conditional PUT (501). Serialise migration runs in Actions
    # and recheck each missing key immediately before writing. Fail closed.
    try:
        head = dst.head_object(**args)
    except ClientError as exc:
        if (exc.response["ResponseMetadata"]["HTTPStatusCode"] != 404 or
                exc.response["Error"]["Code"] not in ("404", "NoSuchKey", "NotFound")):
            raise
    else:
        if head.get("Metadata", {}).get("origin") == "production":
            return "retained"
        if dst.get_object(**args)["Body"].read() == payload:
            return "retained"
        raise FileExistsError("Destination changed")
    dst.put_object(**args, Body=payload, Metadata=meta, **attrs)
    if dst.get_object(**args)["Body"].read() != payload:
        raise IOError("Readback mismatch")
    return "restored" if candidate is not None else "copied"


def main():
    src, dst, auth = clients(with_auth=True)
    existing = {o["Key"]: o["Size"] for o in listing(dst, DEST)}
    pending = []
    for scope in ("public", "private"):
        bucket = os.environ["B2_" + scope.upper() + "_BUCKET"]
        items = list(listing(src, bucket))
        if not items:
            raise RuntimeError("Empty source bucket")
        missing = [(bucket, o, scope + "/" + o["Key"]) for o in items
                   if scope + "/" + o["Key"] not in existing]
        print(scope, "total", len(items), "missing", len(missing),
              "missing bytes", sum(o["Size"] for _, o, _ in missing))
        pending.extend(missing)
    if sum(existing.values()) + sum(o["Size"] for _, o, _ in pending) > 9_900_000_000:
        raise ValueError("capacity")
    if not pending:
        return

    # Verify protection using an existing object before writing any private data.
    probe = next(k for k in existing if k.startswith("public/"))
    dst.head_object(Bucket=DEST, Key=probe)
    try:
        with urlopen("https://s3.us-east-1.strg.net/studyplanner/" + quote(probe), timeout=20):
            sys.exit("Unexpected anonymous access")
    except HTTPError as exc:
        if exc.code != 403:
            raise
    print("Anonymous access denied")
    candidates = {}
    directory = os.getenv("MANIFEST_CACHE")
    if directory and Path(directory).is_dir() and any(j[2].startswith("private/tests/") for j in pending):
        try:
            candidates = match(Path(directory), inventory(auth))
        except Exception as exc:
            print("Optional manifest cache unavailable", type(exc).__name__)
    del auth
    local, remote = [], []
    for job in pending:
        _, obj, key = job
        data = candidates.get((key, obj["ETag"], obj["Size"]))
        if data is None:
            remote.append((job, None))
        else:
            local.append((job, data))
    limit = int(os.getenv("COPY_LIMIT", "1500"))
    if limit < 1:
        raise ValueError("Invalid copy limit")
    print("Exact manifest matches", len(local), "B2 downloads required", len(remote))
    stop = Event()

    def run(item):
        if stop.is_set():
            return
        try:
            return transfer(src, dst, *item)
        except Exception:
            stop.set()
            raise

    # Verify one real missing object first. Finish local restores even if a
    # later B2 download is denied by the daily cap.
    totals = {"retained": 0, "copied": 0, "restored": 0}
    for batch in (local, remote[:limit]):
        if not batch:
            continue
        first = run(batch[0])
        totals[first] += 1
        print("Single object verified", first)
        with ThreadPoolExecutor(max_workers=10) as pool:
            for result in pool.map(run, batch[1:]):
                if result:
                    totals[result] += 1
                    if sum(totals.values()) % 500 == 0:
                        print("Verified", sum(totals.values()))
    print("Readback totals", totals)
    remaining = max(0, len(remote) - limit)
    print("Remaining after batch", remaining)
    if remaining:
        print("Daily batch complete. Resume from fresh inventory on next run.")
        sys.exit(2)


if __name__ == "__main__":
    try:
        main()
    except ClientError as exc:
        print(exc.operation_name, exc.response["Error"]["Code"], exc.response["ResponseMetadata"]["HTTPStatusCode"])
        sys.exit(1)
    except Exception as exc:
        sys.exit(type(exc).__name__)
