from contextlib import asynccontextmanager
import time
import uuid
from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse

from app.core.b2 import b2_storage
from app.core.read_budget import feature, snapshot
from app.core.config import get_settings
from app.core.logging_utils import get_logger, setup_logging
from app.core.security import AuthUser, require_admin
from app.core.supabase_db import db
from app.routers import general_awareness, study_banks, study_chat
from app.routers import admin, ai, attempts, auth, billing, builder, catalog, courses, mistakes, mmh_import, mmh_sync, notifications, planner, profile, quizzes, reports, saved

settings = get_settings()
setup_logging()
logger = get_logger("http")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    yield
    await db.aclose()


app = FastAPI(
    title="StudyPlanner API",
    version="1.0.0",
    description="FastAPI + Backblaze B2 + Supabase backend for StudyPlanner CBT & Study Platform",
    lifespan=lifespan,
)


@app.middleware("http")
async def request_logging_middleware(request: Request, call_next):
    req_id = (request.headers.get("x-request-id") or uuid.uuid4().hex[:12])[:32]
    path = request.url.path
    if path.startswith(("/api/attempts/", "/api/quizzes/")):
        feature.set("active")
    elif path.startswith(("/api/admin/", "/health", "/api/health")):
        feature.set("background")
    elif path.startswith("/api/builder/"):
        feature.set("builder")
    else:
        feature.set("other")
    t0 = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception:
        ms = round((time.perf_counter() - t0) * 1000, 1)
        logger.exception("Unhandled error req_id=%s %s %s (%sms)", req_id, request.method, request.url.path, ms)
        return JSONResponse(status_code=500, content={"detail": "Internal server error", "requestId": req_id})
    ms = round((time.perf_counter() - t0) * 1000, 1)
    response.headers["X-Request-ID"] = req_id
    if path.startswith(("/api/ai/", "/api/billing/", "/api/auth/")):
        response.headers["Cache-Control"] = "private, no-store"
    if response.status_code >= 500:
        logger.error("HTTP %s req_id=%s %s %s (%sms)", response.status_code, req_id, request.method, request.url.path, ms)
    elif ms > 1500:
        logger.warning("Slow request %s req_id=%s %s %s (%sms)", response.status_code, req_id, request.method, request.url.path, ms)
    return response


CORS_ALLOW_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]
CORS_ALLOW_HEADERS = ["Authorization", "Content-Type", "Accept", "X-Request-ID"]
CORS_EXPOSE_HEADERS = [
    "X-SP-Access",
    "X-SP-Attempt",
    "X-SP-Attempt-Status",
    "X-SP-AK",
    "X-SP-Pkg",
    "X-Request-ID",
]

app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=CORS_ALLOW_METHODS,
    allow_headers=CORS_ALLOW_HEADERS,
    expose_headers=CORS_EXPOSE_HEADERS,
)

app.include_router(auth.router)
app.include_router(catalog.router)
app.include_router(planner.router)
app.include_router(courses.router)
app.include_router(quizzes.router)
app.include_router(general_awareness.router)
app.include_router(study_banks.router)
app.include_router(attempts.router)
app.include_router(saved.router)
app.include_router(reports.router)
app.include_router(ai.router)
app.include_router(admin.router)
app.include_router(profile.router)
app.include_router(billing.router)
app.include_router(billing.admin_router)
app.include_router(notifications.router)
app.include_router(notifications.admin_router)
app.include_router(mistakes.router)
app.include_router(builder.router)
app.include_router(study_chat.router)
app.include_router(mmh_sync.mmh_router)
app.include_router(mmh_import.mmh_import_router)


@app.get("/ping")
@app.get("/api/ping")
async def ping():
    return {"ok": True}


def _check_target():
    from app.core.strg import Strg
    target = Strg(settings)
    for bucket in (settings.b2_private_bucket, settings.b2_public_bucket):
        if not target.list_objects_v2(Bucket=bucket, MaxKeys=1).get("Contents"):
            return "empty"
    return "verified"


@app.post("/api/admin/search/check", dependencies=[Depends(mmh_sync.require_cron_secret)])
def check_search_snapshot():
    from app.services.bank_search import check_published_search
    return check_published_search()


@app.get("/health")
@app.get("/api/health")
async def health(check_search: bool = False):
    t0 = time.perf_counter()
    checks: dict[str, str] = {"supabase": "unconfigured", "b2": "fallback"}
    supa_failed = False

    if settings.supabase_url and settings.supabase_service_role_key:
        try:
            await db.select("profiles", select="id", limit=1)
            checks["supabase"] = "ok"
        except Exception as exc:
            logger.error("Health check supabase error: %s", exc)
            checks["supabase"] = "error"
            supa_failed = True

    if check_search:
        from app.services.bank_search import search_readiness
        try:
            info = await b2_storage.get_json("private", "search/current.json", ttl=60)
            checks["question_search"] = search_readiness(info)
        except Exception:
            checks["question_search"] = "error"

    if settings.b2_enabled:
        try:
            manifest = await b2_storage.get_bytes("private", "general-awareness/v1/manifest.json.gz", ttl=600)
            checks["general_awareness"] = "ok" if manifest.startswith(b"\x1f\x8b") else "error"
        except Exception:
            checks["general_awareness"] = "error"
        if settings.strg_enabled:
            checks.pop("b2", None)
            checks["strg"] = checks["general_awareness"]
        else:
            checks["b2"] = checks["general_awareness"]

    if not settings.strg_enabled and settings.strg_access_key_id and settings.strg_secret_access_key:
        import asyncio
        if not hasattr(app.state, "migration_probe"):
            try:
                app.state.migration_probe = await asyncio.to_thread(_check_target)
            except Exception:
                app.state.migration_probe = "unavailable"
        checks["migration_target"] = app.state.migration_probe

    latency_ms = round((time.perf_counter() - t0) * 1000, 1)
    payload = {
        "status": "degraded" if (supa_failed or "error" in checks.values() or "insufficient space" in checks.values()) else "ok",
        "b2_enabled": settings.b2_enabled,
        "storage_origin": "strg" if settings.strg_enabled else ("b2" if settings.b2_enabled else "local"),
        "checks": checks,
        "latency_ms": latency_ms,
    }
    return JSONResponse(status_code=503 if supa_failed else 200, content=payload)


@app.post("/api/admin/cache-purge")
async def purge_b2_cache(prefix: str | None = None, user: AuthUser = Depends(require_admin)):
    cleared = b2_storage.purge_cache(prefix)
    return {"ok": True, "cleared": cleared}

@app.get("/api/admin/storage-usage")
async def storage_usage(user: AuthUser = Depends(require_admin)):
    report = snapshot()
    if report["shared"]:
        rows, _ = await db.select("sp_read_usage", filters={"day": db.eq_(report["utc_day"])})
        report["daily"] = rows[0] if rows else {"reads": 0}
    return report


@app.post("/api/admin/pyq/cron-check", dependencies=[Depends(mmh_sync.require_cron_secret)])
async def sync_private_pyqs(check_only: bool = False):
    from app.services.index_sync import scheduled_batch
    return await scheduled_batch(check_only=check_only)
