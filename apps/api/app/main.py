from contextlib import asynccontextmanager
from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from app.core.b2 import b2_storage
from app.core.config import get_settings
from app.core.security import AuthUser, require_admin
from app.core.supabase_db import db
from app.routers import admin, ai, attempts, auth, builder, catalog, mistakes, profile, quizzes, reports, saved

settings = get_settings()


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

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-SP-Access", "X-SP-Attempt", "X-SP-AK", "X-SP-Pkg"],
)

app.include_router(auth.router)
app.include_router(catalog.router)
app.include_router(quizzes.router)
app.include_router(attempts.router)
app.include_router(saved.router)
app.include_router(reports.router)
app.include_router(ai.router)
app.include_router(admin.router)
app.include_router(profile.router)
app.include_router(mistakes.router)
app.include_router(builder.router)


@app.get("/health")
@app.get("/api/health")
async def health():
    return {"status": "ok", "b2_enabled": settings.b2_enabled}


@app.post("/api/admin/cache-purge")
async def purge_b2_cache(prefix: str | None = None, user: AuthUser = Depends(require_admin)):
    cleared = b2_storage.purge_cache(prefix)
    return {"ok": True, "cleared": cleared}
