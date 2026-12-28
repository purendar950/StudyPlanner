"""Preflight only. Print aggregate counts without object names or credentials."""
import base64
import json
import urllib.request
import os
import sys
import boto3
from botocore.config import Config
from botocore.exceptions import ClientError


def client(endpoint, region, key, secret):
    return boto3.client(
        "s3", endpoint_url=endpoint, region_name=region,
        aws_access_key_id=os.environ[key], aws_secret_access_key=os.environ[secret],
        config=Config(signature_version="s3v4", request_checksum_calculation="when_required", response_checksum_validation="when_required", s3={"addressing_style": "path","payload_signing_enabled":True},
                      retries={"total_max_attempts": 2}),
    )


def inventory(storage, bucket):
    count = size = 0
    for page in storage.get_paginator("list_objects_v2").paginate(Bucket=bucket):
        for obj in page.get("Contents", []):
            count += 1
            size += obj["Size"]
    return count, size


def clients(*, with_auth=False):
    target = client("https://s3.us-east-1.strg.net", "us-east-1",
                    "STRG_ACCESS_KEY_ID", "STRG_SECRET_ACCESS_KEY")
    creds = os.environ["B2_KEY_ID"] + ":" + os.environ["B2_APPLICATION_KEY"]
    req = urllib.request.Request(
        "https://api.backblazeb2.com/b2api/v3/b2_authorize_account",
        headers={"Authorization": "Basic " + base64.b64encode(creds.encode()).decode()},
    )
    with urllib.request.urlopen(req, timeout=30) as response:
        auth = json.load(response)
        api = auth["apiInfo"]["storageApi"]
    endpoint = api["s3ApiUrl"]
    print("B2 listFiles permission:", "listFiles" in api.get("capabilities", api.get("allowed", {}).get("capabilities", [])))
    source = client(endpoint, endpoint.split(".")[1],
                    "B2_KEY_ID", "B2_APPLICATION_KEY")
    return (source, target, auth) if with_auth else (source, target)


def main():
    source, target = clients()
    failed = False
    for label, storage, bucket in [
        ("STRG", target, "studyplanner"),
        ("B2 public", source, os.environ["B2_PUBLIC_BUCKET"]),
        ("B2 private", source, os.environ["B2_PRIVATE_BUCKET"]),
    ]:
        try:
            count, size = inventory(storage, bucket)
        except ClientError as exc:
            print(label, "listing failed", exc.response["Error"]["Code"])
            failed = True
            continue
        print(f"{label}: {count} current objects, {size} bytes", flush=True)
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        sys.exit(f"Inventory failed ({type(exc).__name__})")
