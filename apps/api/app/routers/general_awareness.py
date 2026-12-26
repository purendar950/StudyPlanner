import re

from fastapi import APIRouter, Depends, HTTPException, Response

from app.core.b2 import b2_storage
from app.core.security import AuthUser, require_user

router = APIRouter(prefix="/api/general-awareness", tags=["general-awareness"])
SUBJECTS = {"biology", "chemistry", "culture", "economy", "environment",
            "geography", "history", "physics", "polity"}


def paid_pass(user: AuthUser = Depends(require_user)) -> None:
    if not user.is_paid:
        raise HTTPException(status_code=402, detail="Premium pass required")


async def private_file(key: str, media: str) -> Response:
    try:
        data = await b2_storage.get_bytes("private", "general-awareness/v1/" + key, ttl=3600)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Content unavailable") from exc
    headers = {"Cache-Control": "private, no-store", "Vary": "Authorization",
               "X-Content-Type-Options": "nosniff"}
    if key.endswith(".gz"):
        headers["Content-Encoding"] = "gzip"
    return Response(content=data, media_type=media, headers=headers)


@router.get("/subjects/{subject}", dependencies=[Depends(paid_pass)])
async def subject_data(subject: str) -> Response:
    if subject not in SUBJECTS:
        raise HTTPException(status_code=404, detail="Unknown subject")
    return await private_file(subject + ".json.gz", "application/json")


@router.get("/images/{filename}", dependencies=[Depends(paid_pass)])
async def illustration(filename: str) -> Response:
    if not re.fullmatch(r"[a-f0-9]{40}\.webp", filename):
        raise HTTPException(status_code=404, detail="Unknown illustration")
    return await private_file("images/" + filename, "image/webp")
