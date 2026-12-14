from fastapi import APIRouter, HTTPException

from app.core.b2 import b2_storage

router = APIRouter(prefix="/api/catalog", tags=["catalog"])


DEFAULT_APP_FLAGS = {
    "maintenance": {"enabled": False, "message": "Scheduled maintenance in progress. Please check back shortly."},
    "ai": {"enabled": True, "daily_limit": 0},
    "announcement": {"enabled": False, "title": "", "body": "", "badge": "NEW", "link": ""},
}


@router.get("/flags")
async def get_app_flags():
    try:
        data = await b2_storage.get_json("public", "catalog/app-flags.json", ttl=60)
        if isinstance(data, dict):
            return {**DEFAULT_APP_FLAGS, **data}
    except Exception:
        pass
    return DEFAULT_APP_FLAGS


@router.get("/home")
async def get_home_config():
    try:
        return await b2_storage.get_json("public", "catalog/home-config.json")
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="home-config.json not found") from exc


@router.get("/v2/boards")
async def get_v2_boards():
    try:
        return await b2_storage.get_json("public", "catalog/v2/boards.json")
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="boards.json not found") from exc


@router.get("/v2/board/{board}")
async def get_v2_board(board: str):
    clean = "".join(c for c in board.lower() if c.isalnum() or c in ("-", "_"))
    try:
        return await b2_storage.get_json("public", f"catalog/v2/{clean}.json")
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=f"Board '{clean}' not found") from exc


@router.get("/v2/node/{node_path:path}")
async def get_v2_node(node_path: str):
    cleaned_parts = []
    for seg in node_path.split("/"):
        safe = "".join(c for c in seg if c.isalnum() or c in ("-", "_", "."))
        if not safe or safe in (".", ".."):
            continue
        cleaned_parts.append(safe)
    if not cleaned_parts:
        raise HTTPException(status_code=400, detail="Invalid node path")
    if cleaned_parts[0] == "v2" and len(cleaned_parts) > 1:
        cleaned_parts = cleaned_parts[1:]
    rel = "/".join(cleaned_parts)
    if not rel.endswith(".json"):
        rel = f"{rel}.json"
    try:
        return await b2_storage.get_json("public", f"catalog/v2/{rel}")
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=f"Catalog node '{rel}' not found") from exc


@router.get("/board/{board}")
async def get_board_catalog(board: str):
    clean = "".join(c for c in board.lower() if c.isalnum() or c in ("-", "_"))
    try:
        return await b2_storage.get_json("public", f"catalog/v2/{clean}.json")
    except FileNotFoundError:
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
        return await b2_storage.get_json("public", f"catalog/v2/{clean}")
    except FileNotFoundError:
        try:
            return await b2_storage.get_json("public", f"catalog/exams/{clean}")
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=f"Exam catalog '{clean}' not found") from exc
