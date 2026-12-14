from fastapi import APIRouter, HTTPException

from app.core.b2 import b2_storage

router = APIRouter(prefix="/api/catalog", tags=["catalog"])


@router.get("/home")
async def get_home_config():
    try:
        return await b2_storage.get_json("public", "catalog/home-config.json")
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="home-config.json not found") from exc


@router.get("/board/{board}")
async def get_board_catalog(board: str):
    clean = "".join(c for c in board.lower() if c.isalnum() or c in ("-", "_"))
    try:
        return await b2_storage.get_json("public", f"catalog/boards/{clean}.json")
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=f"Board '{clean}' not found") from exc


@router.get("/exam/{exam_file}")
async def get_exam_catalog(exam_file: str):
    clean = "".join(c for c in exam_file if c.isalnum() or c in ("-", "_", "."))
    if not clean.endswith(".json"):
        clean = f"{clean}-data.json"
    try:
        return await b2_storage.get_json("public", f"catalog/exams/{clean}")
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=f"Exam catalog '{clean}' not found") from exc
