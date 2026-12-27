"""Paid access to immutable study packs. Only catalogue entries are addressable."""
import json
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Response

from app.core.b2 import b2_storage
from app.core.security import AuthUser, require_user
from app.services.catalog_policy import _user_has_pkg_access

router = APIRouter(prefix="/api/study-banks")
BANKS = json.loads(Path(__file__).with_name("banks.json").read_text())


@router.get("/{board}/{group}/{slug}")
async def study_pack(board: str, group: str, slug: str, user: AuthUser = Depends(require_user)):
    digest = BANKS.get(f"{board}/{group}/{slug}")
    if not digest:
        raise HTTPException(404, "Unknown study pack")
    if not _user_has_pkg_access([] if board == "english" else [board], user):
        raise HTTPException(402, "An active pass covering this bank is required")
    try:
        data = await b2_storage.get_bytes("private", f"qb/banks/{digest}.json.gz", ttl=600)
    except Exception as exc:
        raise HTTPException(503, "Study pack temporarily unavailable") from exc
    return Response(data, media_type="application/json", headers={
        "Content-Encoding": "gzip", "Cache-Control": "private, no-store", "Vary": "Authorization",
    })
