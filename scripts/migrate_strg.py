"""Resumable migration of current B2 objects. Never delete or overwrite unrelated files."""
import hashlib
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from urllib.parse import quote
from urllib.request import urlopen
from urllib.error import HTTPError

from botocore.exceptions import ClientError
from check_strg import clients

DEST = "studyplanner"
stop = Event()


def listing(client, bucket):
    for page in client.get_paginator("list_objects_v2").paginate(Bucket=bucket):
        yield from page.get("Contents", [])


def main():
    src, dst = clients()
    existing = {o["Key"]: o["Size"] for o in listing(dst, DEST)}
    jobs = []
    for scope in ("public", "private"):
        bucket = os.environ["B2_" + scope.upper() + "_BUCKET"]
        for obj in listing(src, bucket):
            jobs.append((bucket, obj, scope + "/" + obj["Key"]))
    print("Source objects", len(jobs), "bytes", sum(o["Size"] for _,o,_ in jobs))
    if sum(existing.values()) + sum(o["Size"] for _,o,k in jobs if k not in existing) > 9_900_000_000:
        raise ValueError("capacity")

    # Bound new B2 downloads. Resume existing uploads without reading B2.
    limit = int(os.getenv("COPY_LIMIT", "1500"))
    pending = [j for j in jobs if j[2] not in existing]
    print("Missing before transfer", len(pending))
    # Every uploaded object is verified immediately. Run the complete audit
    # when all remaining objects fit into this batch.
    existing_jobs = [j for j in jobs if j[2] in existing]
    if len(pending) > limit:
        existing_jobs = [j for j in existing_jobs if j[2].startswith("public/")][:1]
    jobs = existing_jobs + pending[:limit]
    print("Remaining after batch", max(0, len(pending) - limit))

    def transfer(job):
        bucket, obj, key = job
        if stop.is_set():
            return False
        try:
            tag = obj["ETag"].strip('"')
            if key in existing:
                current = dst.head_object(Bucket=DEST, Key=key)["Metadata"]
                if "sourceetag" not in current:
                    # New production uploads take priority over the old snapshot.
                    if current.get("origin") == "production":
                        return True
                    raise FileExistsError()
                if current["sourceetag"] == tag:
                    payload = dst.get_object(Bucket=DEST, Key=key)["Body"].read()
                    if len(payload) == obj["Size"] and hashlib.sha256(payload).hexdigest() == current["sha256"]:
                        return True
                    raise IOError()
                raise ValueError("Source changed since staging")
            raw = src.get_object(Bucket=bucket, Key=obj["Key"], IfMatch=obj["ETag"])
            payload = raw["Body"].read()
            if len(payload) != obj["Size"]:
                raise IOError()
            attrs = {x: raw[x] for x in ("ContentType","ContentEncoding","ContentDisposition","CacheControl","ContentLanguage") if x in raw}
            meta = dict(raw.get("Metadata", {}), sha256=hashlib.sha256(payload).hexdigest())
            meta["sourceetag"] = tag
            dst.put_object(Bucket=DEST, Key=key, Body=payload, IfNoneMatch="*", Metadata=meta, **attrs)
            if dst.get_object(Bucket=DEST, Key=key)["Body"].read() != payload:
                raise IOError()
            return True
        except Exception as exc:
            if not stop.is_set():
                stop.set()
                print("Stopped:", type(exc).__name__)
                if isinstance(exc, ClientError):
                    print(exc.operation_name, exc.response["Error"]["Code"], exc.response["ResponseMetadata"]["HTTPStatusCode"])
            return False

    # Use one real public object for the access check before transferring private data.
    probe = next(j for j in jobs if j[2].startswith("public/"))
    if not transfer(probe):
        sys.exit(1)
    try:
        with urlopen("https://s3.us-east-1.strg.net/studyplanner/" + quote(probe[2]),timeout=20):
            sys.exit("Unexpected anonymous access")
    except HTTPError as e:
        if e.code != 403:
            raise
    print("Authenticated readback matched. Anonymous access denied.")
    jobs.remove(probe)
    verified = 1
    with ThreadPoolExecutor(max_workers=8) as pool:
        for ok in pool.map(transfer, jobs):
            verified += int(ok)
            if ok and verified % 500 == 0:
                print("Verified", verified)
    print("Verified total", verified)
    if verified != len(jobs)+1 or len(pending) > limit:
        sys.exit(1)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        sys.exit(type(exc).__name__)
