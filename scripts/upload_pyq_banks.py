import gzip
import hashlib
import json
import os
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from urllib.request import urlopen
from urllib.error import HTTPError, URLError
from botocore.exceptions import ClientError
from check_strg import client

s3 = client("https://s3.us-east-1.strg.net", "us-east-1", "STRG_ACCESS_KEY_ID", "STRG_SECRET_ACCESS_KEY")
out = Path(os.environ["PACK_DIR"])
root = Path(os.environ.get("BANK_SOURCE", "apps/web/public"))
files = [("qb/banks/" + f.name, f, False) for f in out.glob("*.json.gz")]
for group in ("english", "maths", "maths-best"):
    for f in (root / (group + "-pyqs")).glob("*.json"):
        if f.name != "manifest.json":
            files.append(("bank-source/v1/" + f.name + ".gz", f, True))


def upload(job):
    key, path, archive = job
    data = path.read_bytes()
    if archive:
        data = gzip.compress(data, mtime=0)
    else:
        assert hashlib.sha256(data).hexdigest() == path.name.split(".")[0]
    obj = dict(Bucket="studyplanner", Key="private/" + key)
    try:
        response = s3.get_object(**obj)
    except ClientError as exc:
        if exc.response["ResponseMetadata"]["HTTPStatusCode"] != 404:
            raise
        s3.put_object(**obj, Body=data, ContentType="application/gzip", Metadata={"origin":"production"})
        response = s3.get_object(**obj)
    stored = response["Body"].read()
    if archive:
        assert gzip.decompress(stored) == path.read_bytes()
    else:
        assert stored == data
    for attempt in range(4):
        try:
            with urlopen("https://s3.us-east-1.strg.net/studyplanner/" + obj["Key"], timeout=15):
                raise RuntimeError("Anonymous access")
        except HTTPError as exc:
            if exc.code == 403:
                return
            if attempt == 3 or exc.code < 500:
                raise
        except (TimeoutError, URLError):
            if attempt == 3:
                raise


assert len(files) == len(json.loads((out / "banks.json").read_text())) + 6
with ThreadPoolExecutor(max_workers=5) as pool:
    list(pool.map(upload, files))
print("Verified uploads and denied anonymous access", len(files))
