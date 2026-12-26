import gzip
import json
import random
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


async def read_private(key: str) -> bytes:
    try:
        return await b2_storage.get_bytes("private", "general-awareness/v1/" + key, ttl=3600)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Content unavailable") from exc


async def private_file(key: str, media: str) -> Response:
    data = await read_private(key)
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


@router.get("/catalog", dependencies=[Depends(paid_pass)])
async def catalog() -> Response:
    return await private_file("catalog.json.gz", "application/json")


@router.get("/topics/{subject}/{group}/{topic}", dependencies=[Depends(paid_pass)])
async def topic_data(subject: str, group: str, topic: str) -> Response:
    if subject not in SUBJECTS or not all(re.fullmatch(r"[a-z0-9-]{1,400}", slug) for slug in (group, topic)):
        raise HTTPException(status_code=404, detail="Unknown topic")
    return await private_file(f"topics/{subject}/{group}/{topic}.json.gz", "application/json")


@router.get("/mixed/{subject}", dependencies=[Depends(paid_pass)])
async def mixed(subject: str, response: Response, group: str = "") -> list[dict]:
    if subject not in SUBJECTS:
        raise HTTPException(status_code=404, detail="Unknown subject")
    bank = json.loads(gzip.decompress(await read_private(f"mixed/{subject}.json.gz")))
    questions = [q for item in bank if not group or item["group"] == group for q in item["questions"]]
    if not questions:
        raise HTTPException(status_code=404, detail="Unknown group")
    response.headers["Cache-Control"] = "private, no-store"
    return random.sample(questions, min(25, len(questions)))
