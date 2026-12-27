"""Only immutable private packs use the Worker. Cache hits do not reserve B2 reads."""
import re
import httpx
from fastapi import HTTPException

from app.core.read_budget import record, reserve

PACK = re.compile(r"qb/(?:indexed|banks)/([a-f0-9]{64})\.json\.gz")
_client = httpx.Client(timeout=15, follow_redirects=False)


def read_pack(settings, key, sign):
    base = settings.b2_worker_url.rstrip("/")
    if not base.startswith("https://") or len(settings.b2_worker_secret) < 32:
        raise HTTPException(503, "Private pack cache is misconfigured.")
    headers = {"Authorization": "Bearer " + settings.b2_worker_secret}
    try:
        r = _client.get(base + "/" + key, headers=headers)
        if r.status_code == 204:
            reserve()
            headers["X-Signed-Source"] = sign()
            r = _client.post(base + "/" + key, headers=headers)
            record("edge_miss")
        elif r.status_code == 200:
            record("edge_hit")
        if r.status_code == 404:
            raise FileNotFoundError(key)
        if r.status_code == 200:
            return r.content
    except httpx.HTTPError:
        pass
    record("edge_error")
    raise HTTPException(503, "Private pack delivery temporarily unavailable.")
