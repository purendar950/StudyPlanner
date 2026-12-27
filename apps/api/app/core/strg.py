"""Map the two application buckets into separate protected STRG prefixes."""
import boto3
from botocore.exceptions import ClientError
from botocore.config import Config


class Strg:
    def __init__(self, settings):
        self.fallback = None
        self.scopes = {settings.b2_public_bucket: "public/", settings.b2_private_bucket: "private/"}
        if len(self.scopes) != 2:
            raise ValueError("Storage namespaces must differ")
        self.s3 = boto3.client("s3", endpoint_url="https://s3.us-east-1.strg.net",
            region_name="us-east-1", aws_access_key_id=settings.strg_access_key_id,
            aws_secret_access_key=settings.strg_secret_access_key,
            config=Config(signature_version="s3v4", request_checksum_calculation="when_required",
                response_checksum_validation="when_required",
                s3={"addressing_style": "path", "payload_signing_enabled": True}))

    def mapped(self, args, field="Key"):
        key = args.get(field, "")
        if key.startswith("/") or "\\" in key or any(x in (".", "..") for x in key.split("/")):
            raise ValueError("Invalid object path")
        return {**args, "Bucket": "studyplanner", field: self.scopes[args["Bucket"]] + key}

    def get_object(self, **args):
        try:
            return self.s3.get_object(**self.mapped(args))
        except ClientError as exc:
            if self.fallback is None or exc.response["Error"]["Code"] not in ("NoSuchKey", "404"):
                raise
            from .read_budget import reserve
            reserve(fallback=True)
            return self.fallback.get_object(**args)

    def put_object(self, **args):
        args["Metadata"] = {**args.get("Metadata", {}), "origin": "production"}
        return self.s3.put_object(**self.mapped(args))

    def generate_presigned_url(self, method, *, Params, ExpiresIn):
        if method != "get_object":
            raise ValueError(method)
        return self.s3.generate_presigned_url(method, Params=self.mapped(Params), ExpiresIn=ExpiresIn)

    def restore(self, page, bucket):
        scope = self.scopes[bucket]
        for group, field in (("Contents", "Key"), ("CommonPrefixes", "Prefix")):
            for item in page.get(group, []):
                if not item[field].startswith(scope):
                    raise ValueError("Unexpected object scope")
                item[field] = item[field][len(scope):]
        return page

    def list_objects_v2(self, **args):
        return self.restore(self.s3.list_objects_v2(**self.mapped(args, "Prefix")), args["Bucket"])

    def get_paginator(self, operation):
        if operation != "list_objects_v2":
            raise ValueError(operation)
        return self

    def paginate(self, **args):
        pages = self.s3.get_paginator("list_objects_v2")
        for page in pages.paginate(**self.mapped(args, "Prefix")):
            yield self.restore(page, args["Bucket"])
