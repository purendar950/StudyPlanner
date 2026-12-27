"""Preflight only. Print aggregate counts without object names or credentials."""
import os
import sys
import boto3
from botocore.config import Config
from botocore.exceptions import ClientError


def client(endpoint, region, key, secret):
    return boto3.client(
        "s3", endpoint_url=endpoint, region_name=region,
        aws_access_key_id=os.environ[key], aws_secret_access_key=os.environ[secret],
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"},
                      retries={"total_max_attempts": 2}),
    )


def inventory(storage, bucket):
    count = size = 0
    for page in storage.get_paginator("list_objects_v2").paginate(Bucket=bucket):
        for obj in page.get("Contents", []):
            count += 1
            size += obj["Size"]
    return count, size


def main():
    target = client("https://s3.us-east-1.strg.net", "us-east-1",
                    "STRG_ACCESS_KEY_ID", "STRG_SECRET_ACCESS_KEY")
    source = client("https://s3.us-west-004.backblazeb2.com", "us-west-004",
                    "B2_KEY_ID", "B2_APPLICATION_KEY")
    for label, storage, bucket in [
        ("STRG", target, "studyplanner"),
        ("B2 public", source, os.environ["B2_PUBLIC_BUCKET"]),
        ("B2 private", source, os.environ["B2_PRIVATE_BUCKET"]),
    ]:
        try:
            count, size = inventory(storage, bucket)
        except ClientError as exc:
            sys.exit(f"{label} listing failed ({exc.response['ResponseMetadata']['HTTPStatusCode']})")
        print(f"{label}: {count} current objects, {size} bytes", flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        sys.exit(f"Inventory failed ({type(exc).__name__})")
