"""Compare inventories and check a protected pack through the production Worker."""
import hashlib
import os
import re
import sys
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from migrate_strg import listing, clients, DEST


def verify():
    src, dst = clients()
    actual = {o["Key"]: o for o in listing(dst, DEST)}
    expected = {}
    for scope in ("public", "private"):
        bucket = os.environ["B2_" + scope.upper() + "_BUCKET"]
        expected.update({scope + "/" + o["Key"]: o for o in listing(src, bucket)})
    missing = expected.keys() - actual.keys()
    extra = actual.keys() - expected.keys()
    changed = [k for k in expected.keys() & actual.keys()
               if any(expected[k][field] != actual[k][field] for field in ("Size", "ETag"))]
    print("Inventory:", len(actual), "bytes", sum(o["Size"] for o in actual.values()),
          "missing", len(missing), "extra", len(extra), "changed tags or sizes", len(changed))
    for k in changed:
        meta = dst.head_object(Bucket=DEST, Key=k)["Metadata"]
        if meta.get("origin") != "production" and (meta.get("sourceetag") != expected[k]["ETag"].strip('"') or actual[k]["Size"] != expected[k]["Size"]):
            sys.exit("Unexpected change")

    key = next(k for k in actual if re.fullmatch("private/qb/indexed/[a-f0-9]{64}[.]json[.]gz", k))
    url = "https://studyplanner-pack-cache.purendarchauhan70.workers.dev/" + key[len("private/"):]
    for anonymous in (url, "https://s3.us-east-1.strg.net/studyplanner/" + key):
        try:
            with urlopen(anonymous, timeout=20):
                sys.exit("Unexpected public access")
        except HTTPError as e:
            if e.code != 403:
                raise
    signed = dst.generate_presigned_url("get_object", Params={"Bucket": DEST, "Key": key}, ExpiresIn=90)
    headers = {"Authorization": "Bearer " + os.environ["PACK_SECRET"], "X-Signed-Source": signed}
    headers["User-Agent"] = "StudyPlanner-Verification/1.0"
    print("Signed path verified", signed.startswith("https://s3.us-east-1.strg.net/studyplanner/" + key + "?"))
    with urlopen(Request(url, headers={"Authorization": headers["Authorization"], "User-Agent": headers["User-Agent"]}), timeout=30) as probe:
        print("Authorized probe", probe.status)
    with urlopen(Request(url, headers=headers, method="POST"), timeout=30) as res:
        if hashlib.sha256(res.read()).hexdigest() != key.split("/")[-1].split(".")[0]:
            sys.exit("Worker hash mismatch")
    print("Verified private delivery and denied anonymous requests")
    if missing:
        sys.exit("Incomplete inventory")


if __name__ == "__main__":
    try:
        verify()
    except Exception as exc:
        sys.exit(type(exc).__name__ + " " + str(getattr(exc, "code", "")))
