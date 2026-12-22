from collections import OrderedDict
import json
import time
from pathlib import Path
from threading import Lock
from typing import Any
import urllib.error
import urllib.request

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError
from fastapi.concurrency import run_in_threadpool

from app.core.config import get_settings
from app.core.seed_fallback import SEED_JSON_FILES


class BackblazeStorage:
    """S3-compatible Backblaze B2 client with bounded LRU cache, optional Upstash Redis cache, and local seed fallback."""

    _MAX_MEM_ENTRIES = 600

    def __init__(self) -> None:
        self._cache: OrderedDict[str, tuple[float, Any]] = OrderedDict()
        self._lock = Lock()
        self._client = None

    def _put_mem(self, cache_key: str, now: float, val: Any) -> None:
        with self._lock:
            self._cache[cache_key] = (now, val)
            self._cache.move_to_end(cache_key)
            while len(self._cache) > self._MAX_MEM_ENTRIES:
                self._cache.popitem(last=False)

    def _redis_get_json(self, rkey: str) -> Any | None:
        settings = get_settings()
        base = (settings.upstash_redis_rest_url or "").strip().rstrip("/")
        tok = (settings.upstash_redis_rest_token or "").strip()
        if not base or not tok:
            return None
        try:
            req = urllib.request.Request(
                f"{base}/get/{urllib.request.quote(rkey, safe='')}",
                headers={"Authorization": f"Bearer {tok}"},
                method="GET",
            )
            with urllib.request.urlopen(req, timeout=2.5) as res:
                if res.status != 200:
                    return None
                raw = json.loads(res.read().decode("utf-8"))
                val = raw.get("result")
                if isinstance(val, str) and val:
                    return json.loads(val)
        except Exception:
            return None
        return None

    def _redis_set_json(self, rkey: str, data: Any, ttl_sec: int) -> None:
        settings = get_settings()
        base = (settings.upstash_redis_rest_url or "").strip().rstrip("/")
        tok = (settings.upstash_redis_rest_token or "").strip()
        if not base or not tok or ttl_sec < 60:
            return
        try:
            encoded = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
            if len(encoded.encode("utf-8")) > 900_000:
                return
            req = urllib.request.Request(
                f"{base}/set/{urllib.request.quote(rkey, safe='')}?EX={int(ttl_sec)}",
                data=encoded.encode("utf-8"),
                headers={"Authorization": f"Bearer {tok}", "Content-Type": "text/plain"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=2.5):
                pass
        except Exception:
            pass

    def _get_client(self):
        settings = get_settings()
        if not settings.b2_enabled:
            return None
        if self._client is None:
            self._client = boto3.client(
                "s3",
                endpoint_url=settings.b2_endpoint,
                region_name=settings.b2_region,
                aws_access_key_id=settings.b2_key_id,
                aws_secret_access_key=settings.b2_application_key,
                config=Config(signature_version="s3v4"),
            )
        return self._client

    def _read_local_fallback(self, scope: str, key: str) -> Any | None:
        settings = get_settings()
        clean_key = key.lstrip("/")
        candidate: Path = settings.fallback_root / scope / clean_key
        if candidate.is_file():
            return json.loads(candidate.read_text(encoding="utf-8"))
        return SEED_JSON_FILES.get(f"{scope}/{clean_key}")

    def _get_json_sync(self, scope: str, key: str, ttl: int | None = None) -> Any:
        settings = get_settings()
        cache_key = f"{scope}:{key}"
        now = time.time()
        max_age = settings.cache_ttl_seconds if ttl is None else ttl

        with self._lock:
            entry = self._cache.get(cache_key)
            if entry and (now - entry[0]) < max_age:
                self._cache.move_to_end(cache_key)
                return entry[1]

        if max_age >= 60:
            r_hit = self._redis_get_json(f"b2j:{cache_key}")
            if r_hit is not None:
                self._put_mem(cache_key, now, r_hit)
                return r_hit

        client = self._get_client()
        data: Any = None
        if client is not None:
            bucket = settings.b2_private_bucket if scope == "private" else settings.b2_public_bucket
            try:
                obj = client.get_object(Bucket=bucket, Key=key.lstrip("/"))
                data = json.loads(obj["Body"].read().decode("utf-8"))
            except ClientError as exc:
                code = exc.response.get("Error", {}).get("Code", "")
                if code in ("NoSuchKey", "404"):
                    raise FileNotFoundError(f"B2 key not found: {scope}/{key}") from exc
                raise
        else:
            data = self._read_local_fallback(scope, key)
            if data is None:
                raise FileNotFoundError(f"Local B2 fallback key not found: {scope}/{key}")

        self._put_mem(cache_key, now, data)
        if max_age >= 60 and client is not None:
            self._redis_set_json(f"b2j:{cache_key}", data, int(max_age))
        return data

    async def get_json(self, scope: str, key: str, ttl: int | None = None) -> Any:
        return await run_in_threadpool(self._get_json_sync, scope, key, ttl)

    def _get_bytes_sync(self, scope: str, key: str, ttl: int | None = None) -> bytes:
        settings = get_settings()
        clean_key = key.lstrip("/")
        cache_key = f"bytes:{scope}:{clean_key}"
        now = time.time()
        max_age = settings.cache_ttl_seconds if ttl is None else ttl

        with self._lock:
            entry = self._cache.get(cache_key)
            if entry and (now - entry[0]) < max_age:
                return entry[1]

        client = self._get_client()
        data: bytes
        if client is not None:
            bucket = settings.b2_private_bucket if scope == "private" else settings.b2_public_bucket
            try:
                obj = client.get_object(Bucket=bucket, Key=clean_key)
                data = obj["Body"].read()
            except ClientError as exc:
                code = exc.response.get("Error", {}).get("Code", "")
                if code in ("NoSuchKey", "404"):
                    raise FileNotFoundError(f"B2 key not found: {scope}/{clean_key}") from exc
                raise
        else:
            candidate: Path = settings.fallback_root / scope / clean_key
            if not candidate.is_file():
                raise FileNotFoundError(f"Local B2 fallback bytes key not found: {scope}/{clean_key}")
            data = candidate.read_bytes()

        with self._lock:
            self._cache[cache_key] = (now, data)
        return data

    async def get_bytes(self, scope: str, key: str, ttl: int | None = None) -> bytes:
        return await run_in_threadpool(self._get_bytes_sync, scope, key, ttl)

    def _upload_bytes_sync(self, scope: str, key: str, payload: bytes, content_type: str) -> str:
        settings = get_settings()
        client = self._get_client()
        clean_key = key.lstrip("/")
        if client is not None:
            bucket = settings.b2_private_bucket if scope == "private" else settings.b2_public_bucket
            client.put_object(
                Bucket=bucket,
                Key=clean_key,
                Body=payload,
                ContentType=content_type,
            )
            return f"b2://{bucket}/{clean_key}"

        dest = settings.fallback_root / scope / clean_key
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(payload)
        return f"local://{scope}/{clean_key}"

    async def upload_bytes(self, scope: str, key: str, payload: bytes, content_type: str) -> str:
        return await run_in_threadpool(self._upload_bytes_sync, scope, key, payload, content_type)

    def _presign_sync(self, scope: str, key: str, expires_in: int = 900) -> str | None:
        settings = get_settings()
        client = self._get_client()
        if client is None:
            return None
        bucket = settings.b2_private_bucket if scope == "private" else settings.b2_public_bucket
        return client.generate_presigned_url(
            "get_object",
            Params={"Bucket": bucket, "Key": key.lstrip("/")},
            ExpiresIn=expires_in,
        )

    async def presign_get(self, scope: str, key: str, expires_in: int = 900) -> str | None:
        return await run_in_threadpool(self._presign_sync, scope, key, expires_in)

    def purge_cache(self, prefix: str | None = None) -> int:
        with self._lock:
            if not prefix:
                count = len(self._cache)
                self._cache.clear()
                return count
            keys = [k for k in self._cache if prefix in k]
            for k in keys:
                del self._cache[k]
            return len(keys)

    def _list_keys_sync(self, scope: str, prefix: str = "", ttl: int | None = None) -> list[str]:
        settings = get_settings()
        clean_prefix = prefix.lstrip("/")
        cache_key = f"__list__:{scope}:{clean_prefix}"
        now = time.time()
        max_age = settings.cache_ttl_seconds if ttl is None else ttl

        with self._lock:
            entry = self._cache.get(cache_key)
            if entry and (now - entry[0]) < max_age:
                return list(entry[1])

        client = self._get_client()
        keys: list[str] = []
        if client is not None:
            bucket = settings.b2_private_bucket if scope == "private" else settings.b2_public_bucket
            token: str | None = None
            while True:
                kwargs: dict[str, Any] = {"Bucket": bucket, "Prefix": clean_prefix, "MaxKeys": 1000}
                if token:
                    kwargs["ContinuationToken"] = token
                resp = client.list_objects_v2(**kwargs)
                for obj in resp.get("Contents") or []:
                    k = str(obj.get("Key") or "")
                    if k:
                        keys.append(k)
                if not resp.get("IsTruncated"):
                    break
                token = resp.get("NextContinuationToken")
        else:
            base = settings.fallback_root / scope
            if base.is_dir():
                for fp in base.rglob("*.json"):
                    rel = fp.relative_to(base).as_posix()
                    if rel.startswith(clean_prefix):
                        keys.append(rel)
            for seed_key in SEED_JSON_FILES:
                prefix_full = f"{scope}/"
                if seed_key.startswith(prefix_full):
                    rel = seed_key[len(prefix_full):]
                    if rel.startswith(clean_prefix) and rel not in keys:
                        keys.append(rel)

        sorted_keys = sorted(set(keys))
        with self._lock:
            self._cache[cache_key] = (now, sorted_keys)
        return sorted_keys

    async def list_keys(self, scope: str, prefix: str = "", ttl: int | None = None) -> list[str]:
        return await run_in_threadpool(self._list_keys_sync, scope, prefix, ttl)


b2_storage = BackblazeStorage()
