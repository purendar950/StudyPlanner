"""Upload b2-seed/{public,private} assets to your Backblaze B2 buckets."""

import os
from pathlib import Path
import boto3
from botocore.config import Config
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / "apps" / "api" / ".env")

ENDPOINT = os.environ["B2_ENDPOINT"]
REGION = os.environ.get("B2_REGION", "us-west-004")
KEY_ID = os.environ["B2_KEY_ID"]
APP_KEY = os.environ["B2_APPLICATION_KEY"]
PRIVATE_BUCKET = os.environ["B2_PRIVATE_BUCKET"]
PUBLIC_BUCKET = os.environ["B2_PUBLIC_BUCKET"]


def main() -> None:
    s3 = boto3.client(
        "s3",
        endpoint_url=ENDPOINT,
        region_name=REGION,
        aws_access_key_id=KEY_ID,
        aws_secret_access_key=APP_KEY,
        config=Config(signature_version="s3v4"),
    )

    for folder, bucket in [("public", PUBLIC_BUCKET), ("private", PRIVATE_BUCKET)]:
        base = ROOT / "b2-seed" / folder
        for path in base.rglob("*"):
            if not path.is_file():
                continue
            key = path.relative_to(base).as_posix()
            ctype = "application/json" if path.suffix == ".json" else "application/octet-stream"
            print(f"Uploading {key} -> s3://{bucket}/{key}")
            s3.upload_file(str(path), bucket, key, ExtraArgs={"ContentType": ctype})

    print("Backblaze B2 seed complete.")


if __name__ == "__main__":
    main()
