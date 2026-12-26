"""Migrate a local GA export to the existing private B2 bucket."""
import base64
import gzip
import json
import os
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import boto3
from botocore.config import Config

root = Path(os.environ.get("GA_ROOT", "apps/web/public"))
maps = Path(os.environ.get("GA_MAPS", "apps/web/src/app/general-awareness"))
bucket = os.environ["B2_PRIVATE_BUCKET"]
key, secret = os.environ["B2_KEY_ID"], os.environ["B2_APPLICATION_KEY"]
auth = base64.b64encode(f"{key}:{secret}".encode()).decode()


def request(url, token, body=None):
    req = urllib.request.Request(url, data=json.dumps(body).encode() if body else None,
                                 headers={"Authorization": token, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as res:
        return json.load(res)


account = request("https://api.backblazeb2.com/b2api/v3/b2_authorize_account", "Basic " + auth)
info = account["apiInfo"]["storageApi"]
buckets = request(info["apiUrl"] + "/b2api/v3/b2_list_buckets", account["authorizationToken"],
                  {"accountId": account["accountId"], "bucketName": bucket})["buckets"]
if not any(b["bucketName"] == bucket and b["bucketType"] == "allPrivate" for b in buckets):
    raise RuntimeError("Private bucket check failed")
endpoint = info["s3ApiUrl"]
region = endpoint.split(".")[1]
print("Private bucket verified, region", region, flush=True)
s3 = boto3.client("s3", endpoint_url=endpoint, region_name=region, aws_access_key_id=key,
                  aws_secret_access_key=secret, config=Config(signature_version="s3v4",
                  request_checksum_calculation="when_required", retries={"max_attempts": 6}))


def upload(name, data):
    args = dict(Bucket=bucket, Key="general-awareness/v1/" + name)
    s3.put_object(**args, Body=data, ContentType="image/webp" if name.endswith(".webp") else "application/octet-stream")
    if s3.get_object(**args)["Body"].read() != data:
        raise RuntimeError("Readback failed: " + name)


def image(path):
    upload("images/" + path.name, path.read_bytes())


observed = json.loads((maps / "recapObserved.json").read_text())
lessons = json.loads((maps / "recapLessons.json").read_text())
subjects = {}
refs = set()
for path in (root / "general-awareness-data").glob("*.json"):
    data = json.loads(path.read_text())
    for topic in data.get("topics", []):
        topic["recapObserved"] = observed.get(topic["id"], {})
        topic["recapLessons"] = lessons.get(topic["id"], {})
        for section in topic["sections"]:
            refs.update(b["src"] for b in section["blocks"] if b["t"] == "image")
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
    subjects[path.name + ".gz"] = gzip.compress(raw, mtime=0)
images = sorted((root / "ga-images").glob("*.webp"))
if {"/ga-images/" + p.name for p in images} != refs or len(subjects) != 10 or not refs:
    raise RuntimeError("Incomplete export")
for name, compressed in subjects.items():
    upload(name, compressed)
print("Verified", len(subjects), "data files including integrated Recap mappings", flush=True)
with ThreadPoolExecutor(max_workers=8) as pool:
    for i, _ in enumerate(pool.map(image, images), 1):
        if i % 200 == 0 or i == len(images):
            print("Verified images", i, flush=True)
