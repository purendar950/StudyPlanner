from fastapi import APIRouter, HTTPException, Query, Response

from app.core.static_catalog import get_public_json, read_flags
from app.core.supabase_db import db
from app.services.catalog_policy import apply_paid_series_policy

router = APIRouter(prefix="/api/catalog", tags=["catalog"])

CDN_LONG = "public, max-age=60, s-maxage=1800, stale-while-revalidate=86400"
CDN_FLAGS = "public, max-age=60, s-maxage=300, stale-while-revalidate=3600"


DEFAULT_APP_FLAGS = {
    "maintenance": {"enabled": False, "message": "Scheduled maintenance in progress. Please check back shortly."},
    "ai": {"enabled": True, "daily_limit": 0},
    "announcement": {"enabled": False, "title": "", "body": "", "badge": "NEW", "link": ""},
}


DEFAULT_FEATURED_CARDS = {
    "cards": [
        {
            "id": "current-affairs-2026-tool",
            "title": "CURRENT AFFAIRS 2026 (DAILY · MONTHLY · QUIZZES)",
            "subtitle": "Daily Editions · Month-wise Topics · PDFs · Daily, Weekly & Monthly Tests",
            "icon": "globe",
            "badge": "NEW",
            "href": "/current-affairs",
            "tone": "emerald",
            "comingSoon": False,
            "hidden": False,
        },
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
        {
            "id": "general-awareness-tool",
            "title": "GENERAL AWARENESS",
            "subtitle": "Polity · History · Geography · Economy · Science · Static GK",
            "icon": "compass",
            "badge": "NEW",
            "href": "/general-awareness",
            "tone": "amber",
            "comingSoon": False,
            "hidden": False,
        },
        {
            "id": "english-pyqs-tool",
            "title": "ENGLISH PYQs QUESTION BANK",
            "subtitle": "Vocabulary · Grammar · Comprehension · Blackbook PYQs with solutions",
            "icon": "book-open",
            "badge": "NEW",
            "href": "/english-pyqs",
            "tone": "violet",
            "comingSoon": False,
            "hidden": False,
        },
        {
            "id": "maths-pyqs-tool",
            "title": "MATHS PYQS (SSC · RAILWAY)",
            "subtitle": "Exam & Year-wise · Topic & Year-wise · PYQs with solutions",
            "icon": "calculator",
            "badge": "NEW",
            "href": "/maths-pyqs",
            "tone": "teal",
            "comingSoon": False,
            "hidden": False,
        },
    ]
}


@router.get("/flags")
async def get_app_flags(response: Response):
    response.headers["Cache-Control"] = CDN_FLAGS
    try:
        data = await read_flags()
        if isinstance(data, dict):
            return {**DEFAULT_APP_FLAGS, **data}
    except Exception:
        pass
    return DEFAULT_APP_FLAGS


@router.get("/runtime")
async def get_runtime_catalog_items(
    response: Response,
    board: str = Query(default=""),
    exam: str = Query(default=""),
):
    """Return newly imported/admin-added mocks from Supabase so static bundles stay fresh."""
    response.headers["Cache-Control"] = "public, max-age=30, s-maxage=60, stale-while-revalidate=300"
    filters: dict[str, str] = {}
    if board.strip():
        filters["board"] = f"eq.{board.strip().lower()}"
    if exam.strip():
        filters["exam"] = f"eq.{exam.strip().lower()}"
    try:
        rows = await db.select_all(
            "catalog_runtime_items",
            select="id,board,exam,src_file,list_key,kind,quiz_type,pkg,entry,created_at",
            filters=filters or None,
            order="created_at.desc,id.asc",
        )
        return {"items": rows}
    except Exception:
        return {"items": []}


@router.get("/whats-new")
async def get_public_whats_new(
    response: Response,
    limit: int = Query(default=12, ge=1, le=30),
):
    """Public display feed showing only newly added mocks (no internal/backend metadata)."""
    response.headers["Cache-Control"] = "public, max-age=30, s-maxage=60, stale-while-revalidate=300"
    try:
        rows, _ = await db.select(
            "catalog_runtime_items",
            select="id,board,exam,quiz_type,entry,created_at",
            order="created_at.desc",
            limit=limit,
        )
        items = []
        for row in rows:
            entry = row.get("entry") if isinstance(row.get("entry"), dict) else {}
            tid = str(row.get("id") or "").strip()
            title = str(entry.get("title") or tid).strip()
            if not tid or not title:
                continue
            items.append({
                "id": tid,
                "title": title,
                "board": str(row.get("board") or "ssc").lower(),
                "exam": str(row.get("exam") or "").lower(),
                "type": "paid" if str(row.get("quiz_type") or "").lower() == "paid" else "free",
                "qs": int(entry.get("qs") or 0),
                "marks": entry.get("marks") or 0,
                "time": str(entry.get("time") or ""),
                "created_at": str(row.get("created_at") or ""),
            })
        return {"items": items}
    except Exception:
        return {"items": []}


@router.get("/home")
async def get_home_config(response: Response):
    response.headers["Cache-Control"] = CDN_LONG
    try:
        return await get_public_json("catalog/home-config.json", ttl=1800)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="home-config.json not found") from exc


@router.get("/v2/featured")
async def get_v2_featured(response: Response):
    response.headers["Cache-Control"] = CDN_LONG
    try:
        data = await get_public_json("catalog/v2/featured-cards.json", ttl=1800)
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
async def get_v2_boards(response: Response):
    response.headers["Cache-Control"] = CDN_LONG
    try:
        return await get_public_json("catalog/v2/boards.json", ttl=1800)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="boards.json not found") from exc


@router.get("/v2/board/{board}")
async def get_v2_board(board: str, response: Response):
    response.headers["Cache-Control"] = CDN_LONG
    clean = "".join(c for c in board.lower() if c.isalnum() or c in ("-", "_"))
    try:
        return await get_public_json(f"catalog/v2/{clean}.json", ttl=1800)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=f"Board '{clean}' not found") from exc


@router.get("/v2/node/{node_path:path}")
async def get_v2_node(node_path: str, response: Response):
    response.headers["Cache-Control"] = CDN_LONG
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
        doc = await get_public_json(f"catalog/v2/{rel}", ttl=1800)
        return apply_paid_series_policy(doc, rel)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=f"Catalog node '{rel}' not found") from exc


@router.get("/board/{board}")
async def get_board_catalog(board: str, response: Response):
    response.headers["Cache-Control"] = CDN_LONG
    clean = "".join(c for c in board.lower() if c.isalnum() or c in ("-", "_"))
    try:
        return await get_public_json(f"catalog/v2/{clean}.json", ttl=1800)
    except FileNotFoundError:
        try:
            return await get_public_json(f"catalog/boards/{clean}.json", ttl=1800)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=f"Board '{clean}' not found") from exc


@router.get("/exam/{exam_file}")
async def get_exam_catalog(exam_file: str, response: Response):
    response.headers["Cache-Control"] = CDN_LONG
    clean = "".join(c for c in exam_file if c.isalnum() or c in ("-", "_", "."))
    if not clean.endswith(".json"):
        clean = f"{clean}-data.json"
    try:
        doc = await get_public_json(f"catalog/v2/{clean}", ttl=1800)
        return apply_paid_series_policy(doc, clean)
    except FileNotFoundError:
        try:
            doc = await get_public_json(f"catalog/exams/{clean}", ttl=1800)
            return apply_paid_series_policy(doc, clean)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=f"Exam catalog '{clean}' not found") from exc
