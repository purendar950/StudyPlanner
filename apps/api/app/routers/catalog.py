from fastapi import APIRouter, HTTPException

from app.core.b2 import b2_storage
from app.services.catalog_policy import apply_paid_series_policy

router = APIRouter(prefix="/api/catalog", tags=["catalog"])


DEFAULT_APP_FLAGS = {
    "maintenance": {"enabled": False, "message": "Scheduled maintenance in progress. Please check back shortly."},
    "ai": {"enabled": True, "daily_limit": 0},
    "announcement": {"enabled": False, "title": "", "body": "", "badge": "NEW", "link": ""},
}


DEFAULT_FEATURED_CARDS = {
    "cards": [
        {
            "id": "vocab-matrix",
            "title": "VOCAB MATRIX (SSC 2025–26)",
            "subtitle": "5,445 A–Z Words · Flashcards · High-Freq 4×+ · Word AI Tutor · 2,903 PYQs",
            "icon": "book-open",
            "badge": "NEW",
            "href": "/vocab",
            "tone": "violet",
            "comingSoon": False,
            "hidden": False,
        },
        {
            "id": "calculations-practice",
            "title": "CALCULATIONS PRACTICE (SPEED MATH)",
            "subtitle": "25 Speed Drills · Tables, Squares, Roots, Trig, BODMAS & Charts",
            "icon": "calculator",
            "badge": "NEW",
            "href": "/calculations",
            "tone": "blue",
            "comingSoon": False,
            "hidden": False,
        },
    ]
}


@router.get("/flags")
async def get_app_flags():
    try:
        data = await b2_storage.get_json("public", "catalog/app-flags.json", ttl=30)
        if isinstance(data, dict):
            return {**DEFAULT_APP_FLAGS, **data}
    except Exception:
        pass
    return DEFAULT_APP_FLAGS


@router.get("/home")
async def get_home_config():
    try:
        return await b2_storage.get_json("public", "catalog/home-config.json", ttl=30)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="home-config.json not found") from exc


@router.get("/v2/featured")
async def get_v2_featured():
    try:
        data = await b2_storage.get_json("public", "catalog/v2/featured-cards.json", ttl=15)
        if isinstance(data, dict) and isinstance(data.get("cards"), list):
            cards = list(data["cards"])
            seen_ids = {str(c.get("id") or "") for c in cards if isinstance(c, dict)}
            for d in DEFAULT_FEATURED_CARDS["cards"]:
                if d["id"] not in seen_ids:
                    cards.append(d)
            return {**data, "cards": cards}
    except Exception:
        pass
    return DEFAULT_FEATURED_CARDS


@router.get("/v2/boards")
async def get_v2_boards():
    try:
        return await b2_storage.get_json("public", "catalog/v2/boards.json", ttl=15)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="boards.json not found") from exc


@router.get("/v2/board/{board}")
async def get_v2_board(board: str):
    clean = "".join(c for c in board.lower() if c.isalnum() or c in ("-", "_"))
    try:
        return await b2_storage.get_json("public", f"catalog/v2/{clean}.json", ttl=15)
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
        doc = await b2_storage.get_json("public", f"catalog/v2/{rel}", ttl=15)
        return apply_paid_series_policy(doc, rel)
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
        doc = await b2_storage.get_json("public", f"catalog/v2/{clean}")
        return apply_paid_series_policy(doc, clean)
    except FileNotFoundError:
        try:
            doc = await b2_storage.get_json("public", f"catalog/exams/{clean}")
            return apply_paid_series_policy(doc, clean)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=f"Exam catalog '{clean}' not found") from exc
