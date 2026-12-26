"""Migrate a local GA export to the existing private B2 bucket."""
import base64
import json
import os
import urllib.request

import boto3
from botocore.config import Config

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
