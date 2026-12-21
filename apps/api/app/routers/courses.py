"""YouTube Courses API — SyncStudy-style playlist courses, subchapters, notes, AI tutor & quiz."""
from __future__ import annotations

import asyncio
from datetime import date, datetime, timedelta, timezone
import html
import json
import re
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.core.rate_limit import enforce_rate_limit
from app.core.security import AuthUser, require_user
from app.core.supabase_db import db
from app.routers.ai import AiChatRequest, ChatMessage, CustomProviderConfig, ai_chat
from app.services import youtube_course

router = APIRouter(prefix="/api/courses", tags=["courses"])

_ALLOWED_TAGS = {"p", "br", "strong", "b", "em", "i", "u", "ul", "ol", "li", "span", "div", "h2", "h3", "blockquote"}
_TAG_RE = re.compile(r"<(/?)([a-zA-Z0-9]+)([^>]*)>")
_HEX_COLOR_RE = re.compile(r"color\s*:\s*(#[0-9a-fA-F]{3,8}|rgb\([^)]+\))", re.I)
_TS_ATTR_RE = re.compile(r'data-timestamp\s*=\s*"(\[(?:\d{1,2}:)?\d{2}:\d{2}\])"')


def sanitize_note_html(raw: str) -> str:
    """Keep only safe formatting tags, color spans, and data-timestamp attributes."""
    text = str(raw or "")[:60000]
    text = re.sub(r"<(script|style|iframe|object|embed)[^>]*>.*?</\1>", "", text, flags=re.I | re.S)

    def _clean_tag(m: re.Match[str]) -> str:
        slash, tag, attrs = m.group(1), m.group(2).lower(), m.group(3)
        if tag not in _ALLOWED_TAGS:
            return ""
        if slash:
            return f"</{tag}>"
        kept: list[str] = []
        if tag in ("strong", "span"):
            ts = _TS_ATTR_RE.search(attrs)
            if ts:
                kept.append(f'data-timestamp="{html.escape(ts.group(1), quote=True)}"')
            col = _HEX_COLOR_RE.search(attrs)
            if col:
                kept.append(f'style="color:{col.group(1)}"')
        attr_str = (" " + " ".join(kept)) if kept else ""
        return f"<{tag}{attr_str}>"

    return _TAG_RE.sub(_clean_tag, text)


def _format_hms(sec: int) -> str:
    s = max(0, int(sec or 0))
    h, rem = divmod(s, 3600)
    m, sec_part = divmod(rem, 60)
    return f"{h}:{m:02d}:{sec_part:02d}" if h else f"{m:02d}:{sec_part:02d}"


def _require_paid_pass(user: AuthUser, feature: str) -> None:
    if not user.is_paid:
        raise HTTPException(
            status_code=403,
            detail={
                "detail": f"Paid Pass required for {feature}.",
                "upgrade": True,
                "feature": feature,
            },
        )


def _extract_json_array(text: str) -> list[dict[str, Any]]:
    raw = str(text or "").strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", raw, re.I)
    if fence:
        raw = fence.group(1).strip()
    start = raw.find("[")
    end = raw.rfind("]")
    if start != -1 and end > start:
        raw = raw[start : end + 1]
    parsed = json.loads(raw)
    if isinstance(parsed, dict) and isinstance(parsed.get("questions"), list):
        parsed = parsed["questions"]
    if not isinstance(parsed, list):
        raise ValueError("Expected list of questions")
    clean: list[dict[str, Any]] = []
    for q in parsed[:5]:
        if not isinstance(q, dict):
            continue
        q_text = str(q.get("question") or "").strip()
        opts = [str(o).strip() for o in (q.get("options") or []) if str(o).strip()][:4]
        if not q_text or len(opts) < 2:
            continue
        try:
            ans = int(q.get("correctAnswer", 0))
        except (TypeError, ValueError):
            ans = 0
        ans = max(0, min(len(opts) - 1, ans))
        clean.append({
            "question": q_text,
            "options": opts,
            "correctAnswer": ans,
            "explanation": str(q.get("explanation") or "").strip(),
        })
    return clean


class ImportCourseReq(BaseModel):
    url: str = Field(..., min_length=4, max_length=500)
    targetDate: str | None = None
    videosPerDay: int = Field(default=1, ge=1, le=20)
    scheduleInPlanner: bool = False


class ProgressReq(BaseModel):
    completed: bool | None = None
    watchedSec: int | None = Field(default=None, ge=0, le=86400)


class ReorderReq(BaseModel):
    videoIds: list[str] = Field(..., min_length=1, max_length=300)


class NoteSaveReq(BaseModel):
    contentHtml: str = Field(default="", max_length=60000)


class CourseScheduleReq(BaseModel):
    targetDate: str | None = None
    videosPerDay: int = Field(default=1, ge=1, le=20)
    syncToPlanner: bool = True


class CourseChatReq(BaseModel):
    enrollmentId: str = ""
    videoId: str = ""
    videoTitle: str = ""
    videoDescription: str = ""
    timestamp: float = 0
    activeChapter: str = ""
    messages: list[ChatMessage] = Field(..., min_length=1, max_length=24)
    provider: CustomProviderConfig | None = None


class CourseQuizReq(BaseModel):
    enrollmentId: str = ""
    videoId: str = Field(..., min_length=4, max_length=32)
    videoTitle: str = ""
    videoDescription: str = ""
    activeChapter: str = ""
    provider: CustomProviderConfig | None = None


class CourseAiChaptersReq(BaseModel):
    provider: CustomProviderConfig | None = None


async def _ensure_course_owner(enrollment_id: str, user_id: str) -> dict[str, Any]:
    rows, _ = await db.select(
        "course_enrollments",
        filters={"id": f"eq.{enrollment_id}", "user_id": f"eq.{user_id}"},
        limit=1,
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Course not found")
    return rows[0]


async def _schedule_videos_in_planner(
    user_id: str,
    enrollment: dict[str, Any],
    videos: list[dict[str, Any]],
    start_date: date,
    per_day: int,
) -> int:
    plans, _ = await db.select("planner_plans", filters={"user_id": f"eq.{user_id}"}, limit=1)
    if plans:
        plan_id = str(plans[0]["id"])
    else:
        created = await db.insert(
            "planner_plans",
            {
                "user_id": user_id,
                "title": "My Study Plan",
                "exam": "cgl",
                "board": "ssc",
                "start_date": start_date.isoformat(),
                "status": "active",
            },
        )
        if not created:
            return 0
        plan_id = str(created[0]["id"])

    existing_rows, _ = await db.select(
        "planner_items",
        select="quiz_id,scheduled_date",
        filters={"user_id": f"eq.{user_id}", "plan_id": f"eq.{plan_id}"},
        limit=5000,
    )
    seen_qids = {str(r.get("quiz_id") or "") for r in existing_rows}

    enroll_id = str(enrollment["id"])
    course_title = str(enrollment.get("title") or "Course")[:24]
    to_insert: list[dict[str, Any]] = []
    idx = 0
    for v in videos:
        if v.get("completed"):
            continue
        vid = str(v.get("youtube_video_id") or "")
        qid = f"yt:{enroll_id[:8]}:{vid}"
        if qid in seen_qids:
            continue
        sched_day = (start_date + timedelta(days=idx // max(1, per_day))).isoformat()
        idx += 1
        dur_min = max(5, min(480, round(int(v.get("duration_sec") or 0) / 60) or 45))
        to_insert.append({
            "plan_id": plan_id,
            "user_id": user_id,
            "quiz_id": qid,
            "section": json.dumps({"exam": "Course", "time": "Anytime"}),
            "title": f"{v.get('title') or 'Lecture'} ({course_title})"[:200],
            "test_url": f"/courses/{enroll_id}?video={vid}",
            "scheduled_date": sched_day,
            "status": "todo",
            "priority": "medium",
            "duration_min": dur_min,
            "source": "course",
            "mock_kind": "course",
        })
    if not to_insert:
        return 0
    await db.insert("planner_items", to_insert)
    return len(to_insert)


@router.get("")
async def list_courses(user: AuthUser = Depends(require_user)) -> list[dict[str, Any]]:
    try:
        enrollments, _ = await db.select(
            "course_enrollments",
            filters={"user_id": f"eq.{user.id}"},
            order="updated_at.desc",
            limit=100,
        )
    except Exception:
        return []
    if not enrollments:
        return []
    videos, _ = await db.select(
        "course_videos",
        select="enrollment_id,youtube_video_id,title,duration_sec,completed,position",
        filters={"user_id": f"eq.{user.id}"},
        order="position.asc",
        limit=5000,
    )
    by_enroll: dict[str, list[dict[str, Any]]] = {}
    for v in videos:
        by_enroll.setdefault(str(v.get("enrollment_id") or ""), []).append(v)

    out: list[dict[str, Any]] = []
    for e in enrollments:
        eid = str(e["id"])
        vids = by_enroll.get(eid, [])
        total = len(vids)
        done = sum(1 for v in vids if v.get("completed"))
        total_sec = sum(int(v.get("duration_sec") or 0) for v in vids)
        nxt = next((v for v in vids if not v.get("completed")), vids[0] if vids else None)
        out.append({
            **e,
            "totalVideos": total,
            "completedVideos": done,
            "progressPct": round((done / total) * 100) if total else 0,
            "totalDurationSec": total_sec,
            "nextVideoId": nxt.get("youtube_video_id") if nxt else e.get("last_video_id") or "",
        })
    return out


@router.post("/import")
async def import_course(body: ImportCourseReq, user: AuthUser = Depends(require_user)) -> dict[str, Any]:
    await enforce_rate_limit("course_import", user.id, limit=12, window_sec=60.0)
    try:
        parsed = await youtube_course.fetch_course_source(body.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    now_iso = datetime.now(timezone.utc).isoformat()
    enroll_payload: dict[str, Any] = {
        "user_id": user.id,
        "playlist_id": parsed["playlist_id"],
        "title": parsed["title"][:240],
        "channel_title": parsed.get("channel_title", "")[:160],
        "thumbnail_url": parsed.get("thumbnail_url", "")[:400],
        "videos_per_day": body.videosPerDay,
        "updated_at": now_iso,
    }
    if body.targetDate:
        enroll_payload["target_date"] = body.targetDate[:10]

    existing, _ = await db.select(
        "course_enrollments",
        filters={"user_id": f"eq.{user.id}", "playlist_id": f"eq.{parsed['playlist_id']}"},
        limit=1,
    )
    if existing:
        enrollment = existing[0]
        updated = await db.update(
            "course_enrollments",
            {"id": f"eq.{enrollment['id']}"},
            {k: v for k, v in enroll_payload.items() if k not in ("user_id", "playlist_id")},
        )
        if updated:
            enrollment = updated[0]
    else:
        enroll_payload["last_video_id"] = parsed["videos"][0]["youtube_video_id"]
        created = await db.insert("course_enrollments", enroll_payload)
        enrollment = created[0]

    eid = str(enrollment["id"])
    existing_vids, _ = await db.select(
        "course_videos",
        select="youtube_video_id,completed,watched_sec,position,description,chapters_json",
        filters={"enrollment_id": f"eq.{eid}"},
        limit=500,
    )
    ex_by_vid = {str(v["youtube_video_id"]): v for v in existing_vids}

    to_upsert: list[dict[str, Any]] = []
    for pos, v in enumerate(parsed["videos"]):
        vid = v["youtube_video_id"]
        prev = ex_by_vid.get(vid, {})
        desc = v.get("description") or prev.get("description") or ""
        chaps = v.get("chapters_json") or prev.get("chapters_json") or []
        to_upsert.append({
            "enrollment_id": eid,
            "user_id": user.id,
            "youtube_video_id": vid,
            "title": str(v.get("title") or "Lecture")[:240],
            "duration_sec": int(v.get("duration_sec") or 0),
            "thumbnail_url": str(v.get("thumbnail_url") or "")[:400],
            "description": desc[:20000],
            "chapters_json": chaps,
            "position": prev["position"] if "position" in prev else pos,
            "completed": bool(prev.get("completed", False)),
            "watched_sec": int(prev.get("watched_sec") or 0),
        })

    if to_upsert:
        client = await db.get_client()
        res = await client.post(
            db._rest_url("course_videos"),
            headers=db._headers("resolution=merge-duplicates,return=representation"),
            params={"on_conflict": "enrollment_id,youtube_video_id"},
            json=to_upsert,
        )
        res.raise_for_status()

    saved_vids, _ = await db.select(
        "course_videos",
        filters={"enrollment_id": f"eq.{eid}"},
        order="position.asc",
        limit=500,
    )
    scheduled = 0
    if body.scheduleInPlanner:
        scheduled = await _schedule_videos_in_planner(
            user.id, enrollment, saved_vids, date.today(), body.videosPerDay
        )
    return {"enrollment": enrollment, "videos": saved_vids, "scheduledInPlanner": scheduled}


@router.get("/video-metadata")
async def get_video_metadata(
    videoId: str = Query(..., min_length=11, max_length=16),
    enrollmentId: str = Query(default=""),
    user: AuthUser = Depends(require_user),
) -> dict[str, Any]:
    await enforce_rate_limit("course_meta", user.id, limit=60, window_sec=60.0)
    try:
        meta = await youtube_course.fetch_video_metadata(videoId, include_transcript=False)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if enrollmentId:
        try:
            await db.update(
                "course_videos",
                {
                    "enrollment_id": f"eq.{enrollmentId}",
                    "user_id": f"eq.{user.id}",
                    "youtube_video_id": f"eq.{meta['videoId']}",
                },
                {
                    "description": str(meta.get("description") or "")[:20000],
                    "chapters_json": meta.get("chapters") or [],
                    **({"duration_sec": meta["durationSec"]} if meta.get("durationSec") else {}),
                },
            )
        except Exception:
            pass
    return meta


@router.get("/{enrollment_id}")
async def get_course(enrollment_id: str, user: AuthUser = Depends(require_user)) -> dict[str, Any]:
    enrollment = await _ensure_course_owner(enrollment_id, user.id)
    videos, _ = await db.select(
        "course_videos",
        filters={"enrollment_id": f"eq.{enrollment_id}", "user_id": f"eq.{user.id}"},
        order="position.asc",
        limit=500,
    )
    return {"enrollment": enrollment, "videos": videos}


@router.delete("/{enrollment_id}")
async def delete_course(enrollment_id: str, user: AuthUser = Depends(require_user)) -> dict[str, str]:
    await _ensure_course_owner(enrollment_id, user.id)
    await db.delete("course_enrollments", {"id": f"eq.{enrollment_id}", "user_id": f"eq.{user.id}"})
    return {"deleted": enrollment_id}


@router.patch("/{enrollment_id}/videos/{video_id}/progress")
async def update_video_progress(
    enrollment_id: str,
    video_id: str,
    body: ProgressReq,
    user: AuthUser = Depends(require_user),
) -> dict[str, Any]:
    await _ensure_course_owner(enrollment_id, user.id)
    now_iso = datetime.now(timezone.utc).isoformat()
    patch: dict[str, Any] = {}
    if body.completed is not None:
        patch["completed"] = bool(body.completed)
        patch["completed_at"] = now_iso if body.completed else None
    if body.watchedSec is not None:
        patch["watched_sec"] = int(body.watchedSec)
    if patch:
        updated = await db.update(
            "course_videos",
            {
                "enrollment_id": f"eq.{enrollment_id}",
                "user_id": f"eq.{user.id}",
                "youtube_video_id": f"eq.{video_id}",
            },
            patch,
        )
    else:
        updated = []

    enroll_patch: dict[str, Any] = {"last_video_id": video_id, "updated_at": now_iso}
    if body.watchedSec is not None:
        enroll_patch["last_position_sec"] = int(body.watchedSec)
    await db.update("course_enrollments", {"id": f"eq.{enrollment_id}"}, enroll_patch)

    if body.completed is not None:
        qid = f"yt:{enrollment_id[:8]}:{video_id}"
        try:
            await db.update(
                "planner_items",
                {"user_id": f"eq.{user.id}", "quiz_id": f"eq.{qid}"},
                {"status": "done" if body.completed else "todo"},
            )
        except Exception:
            pass
    return updated[0] if updated else {"ok": True}


@router.post("/{enrollment_id}/reorder")
async def reorder_course_videos(
    enrollment_id: str,
    body: ReorderReq,
    user: AuthUser = Depends(require_user),
) -> dict[str, Any]:
    await _ensure_course_owner(enrollment_id, user.id)
    sem = asyncio.Semaphore(8)

    async def _set_pos(pos: int, vid: str) -> None:
        async with sem:
            await db.update(
                "course_videos",
                {
                    "enrollment_id": f"eq.{enrollment_id}",
                    "user_id": f"eq.{user.id}",
                    "youtube_video_id": f"eq.{vid}",
                },
                {"position": pos},
            )

    await asyncio.gather(*(_set_pos(idx, vid) for idx, vid in enumerate(body.videoIds)))
    return {"ok": True, "count": len(body.videoIds)}


@router.post("/{enrollment_id}/schedule")
async def schedule_course(
    enrollment_id: str,
    body: CourseScheduleReq,
    user: AuthUser = Depends(require_user),
) -> dict[str, Any]:
    enrollment = await _ensure_course_owner(enrollment_id, user.id)
    patch: dict[str, Any] = {
        "videos_per_day": body.videosPerDay,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    if body.targetDate:
        patch["target_date"] = body.targetDate[:10]
    await db.update("course_enrollments", {"id": f"eq.{enrollment_id}"}, patch)
    scheduled = 0
    if body.syncToPlanner:
        videos, _ = await db.select(
            "course_videos",
            filters={"enrollment_id": f"eq.{enrollment_id}", "user_id": f"eq.{user.id}"},
            order="position.asc",
            limit=500,
        )
        scheduled = await _schedule_videos_in_planner(
            user.id, enrollment, videos, date.today(), body.videosPerDay
        )
    return {"ok": True, "scheduled": scheduled}


@router.get("/{enrollment_id}/notes/{video_id}")
async def get_course_note(
    enrollment_id: str,
    video_id: str,
    user: AuthUser = Depends(require_user),
) -> dict[str, Any]:
    await _ensure_course_owner(enrollment_id, user.id)
    rows, _ = await db.select(
        "course_notes",
        filters={
            "user_id": f"eq.{user.id}",
            "enrollment_id": f"eq.{enrollment_id}",
            "video_id": f"eq.{video_id}",
        },
        limit=1,
    )
    if not rows:
        return {"contentHtml": "", "updatedAt": None}
    return {"contentHtml": rows[0].get("content_html") or "", "updatedAt": rows[0].get("updated_at")}


@router.put("/{enrollment_id}/notes/{video_id}")
async def save_course_note(
    enrollment_id: str,
    video_id: str,
    body: NoteSaveReq,
    user: AuthUser = Depends(require_user),
) -> dict[str, Any]:
    await _ensure_course_owner(enrollment_id, user.id)
    await enforce_rate_limit("course_note_save", user.id, limit=60, window_sec=60.0)
    clean_html = sanitize_note_html(body.contentHtml)
    now_iso = datetime.now(timezone.utc).isoformat()
    client = await db.get_client()
    res = await client.post(
        db._rest_url("course_notes"),
        headers=db._headers("resolution=merge-duplicates,return=representation"),
        params={"on_conflict": "user_id,enrollment_id,video_id"},
        json={
            "user_id": user.id,
            "enrollment_id": enrollment_id,
            "video_id": video_id,
            "content_html": clean_html,
            "updated_at": now_iso,
        },
    )
    res.raise_for_status()
    rows = res.json()
    return {"ok": True, "contentHtml": clean_html, "updatedAt": rows[0].get("updated_at") if rows else now_iso}


@router.post("/ai/chat")
async def course_ai_chat(body: CourseChatReq, user: AuthUser = Depends(require_user)) -> dict[str, Any]:
    _require_paid_pass(user, "Course AI Tutor")
    await enforce_rate_limit("course_ai_chat", user.id, limit=20, window_sec=60.0)

    meta_desc = body.videoDescription or ""
    transcript = ""
    if body.videoId:
        try:
            meta = await youtube_course.fetch_video_metadata(body.videoId, include_transcript=True)
            meta_desc = meta_desc or str(meta.get("description") or "")
            raw_tx = str(meta.get("transcriptFull") or meta.get("transcriptPreview") or "")
            transcript = youtube_course.slice_transcript_for_prompt(
                raw_tx, timestamp_sec=body.timestamp or 0, max_chars=4000
            )
        except Exception:
            pass

    ts_label = _format_hms(int(body.timestamp or 0))
    sys_parts = [
        "You are an expert StudyPlanner AI Tutor helping a student watching a lecture video.",
        f"Video title: {body.videoTitle or 'Lecture'}",
        f"Current playback timestamp: {ts_label}",
    ]
    if body.activeChapter:
        sys_parts.append(f"Active chapter at this timestamp: {body.activeChapter}")
    if meta_desc:
        sys_parts.append(f"Video description / chapters:\n{meta_desc[:2500]}")
    if transcript:
        sys_parts.append(f"Caption excerpt:\n{transcript[:4000]}")
    sys_parts.append(
        "Answer clearly, concisely, step-by-step. Use LaTeX ($...$) for formulas and cite timestamps like [MM:SS] where helpful."
    )

    msgs = [ChatMessage(role="system", content="\n".join(sys_parts)), *body.messages[-16:]]
    return await ai_chat(
        AiChatRequest(messages=msgs, provider=body.provider, temperature=0.4, max_tokens=1200),
        user=user,
    )


@router.post("/quiz/generate")
async def generate_course_quiz(body: CourseQuizReq, user: AuthUser = Depends(require_user)) -> dict[str, Any]:
    _require_paid_pass(user, "Video Quiz Generator")
    await enforce_rate_limit(
        "course_quiz_gen",
        f"{user.id}:{body.videoId}",
        limit=1,
        window_sec=180.0,
        detail="Quiz cooldown active (3 minutes between regenerations for the same video).",
    )
    await enforce_rate_limit("course_quiz_user", user.id, limit=10, window_sec=600.0)

    title = body.videoTitle
    desc = body.videoDescription
    transcript = ""
    try:
        meta = await youtube_course.fetch_video_metadata(body.videoId, include_transcript=True)
        title = title or str(meta.get("title") or "")
        desc = desc or str(meta.get("description") or "")
        transcript = str(meta.get("transcriptPreview") or meta.get("transcriptFull") or "")
    except Exception:
        pass

    prompt = (
        "Generate exactly 5 high-yield multiple-choice exam questions based on this lecture.\n"
        f"Lecture Title: {title or 'Lecture'}\n"
        f"Focus Topic / Chapter: {body.activeChapter or 'Full lecture'}\n"
        f"Description / Topics:\n{desc[:2500]}\n"
        + (f"Transcript Excerpt:\n{transcript[:4000]}\n" if transcript else "")
        + "\nReturn STRICT JSON array ONLY (no prose) with 5 objects:\n"
        '[{"question":"...","options":["A","B","C","D"],"correctAnswer":0,"explanation":"..."}]'
    )

    ai_res = await ai_chat(
        AiChatRequest(
            messages=[
                ChatMessage(
                    role="system",
                    content="You are an exam question writer. Output only valid JSON arrays of 5 MCQs.",
                ),
                ChatMessage(role="user", content=prompt),
            ],
            provider=body.provider,
            temperature=0.35,
            max_tokens=1600,
        ),
        user=user,
    )
    try:
        questions = _extract_json_array(ai_res.get("reply") or "")
    except Exception as exc:
        raise HTTPException(status_code=502, detail="AI returned invalid quiz format — please retry.") from exc
    if not questions:
        raise HTTPException(status_code=502, detail="Could not extract quiz questions — please retry.")
    return {
        "success": True,
        "questions": questions[:5],
        "provider": ai_res.get("provider"),
        "model": ai_res.get("model"),
    }


@router.post("/{enrollment_id}/sync-chapters")
async def sync_course_chapters(
    enrollment_id: str,
    user: AuthUser = Depends(require_user),
) -> dict[str, Any]:
    """Backfill descriptions, durations, and creator chapters for videos missing metadata."""
    await _ensure_course_owner(enrollment_id, user.id)
    await enforce_rate_limit("course_sync_ch", user.id, limit=15, window_sec=60.0)
    videos, _ = await db.select(
        "course_videos",
        filters={"enrollment_id": f"eq.{enrollment_id}", "user_id": f"eq.{user.id}"},
        order="position.asc",
        limit=500,
    )
    missing = [
        v for v in videos
        if not str(v.get("description") or "").strip() and not (v.get("chapters_json") or [])
    ][:40]
    if not missing:
        return {"updated": 0, "videos": []}

    sem = asyncio.Semaphore(8)
    updated_rows: list[dict[str, Any]] = []

    async def _enrich_one(v: dict[str, Any]) -> None:
        vid = str(v["youtube_video_id"])
        async with sem:
            try:
                meta = await youtube_course.fetch_video_metadata(vid, include_transcript=False)
            except Exception:
                return
            desc = str(meta.get("description") or "")[:20000]
            chaps = meta.get("chapters") or []
            dur = int(meta.get("durationSec") or 0)
            patch: dict[str, Any] = {"description": desc, "chapters_json": chaps}
            if dur > 0:
                patch["duration_sec"] = dur
            try:
                await db.update(
                    "course_videos",
                    {
                        "enrollment_id": f"eq.{enrollment_id}",
                        "user_id": f"eq.{user.id}",
                        "youtube_video_id": f"eq.{vid}",
                    },
                    patch,
                )
            except Exception:
                return
            updated_rows.append({
                "youtube_video_id": vid,
                "description": desc,
                "chapters_json": chaps,
                "duration_sec": dur or int(v.get("duration_sec") or 0),
            })

    await asyncio.gather(*(_enrich_one(v) for v in missing))
    return {"updated": len(updated_rows), "videos": updated_rows}


@router.post("/{enrollment_id}/videos/{video_id}/ai-chapters")
async def generate_ai_chapters(
    enrollment_id: str,
    video_id: str,
    body: CourseAiChaptersReq,
    user: AuthUser = Depends(require_user),
) -> dict[str, Any]:
    """Generate clickable timestamped subchapters from a video's transcript when creator chapters are absent."""
    _require_paid_pass(user, "AI Subchapter Breakdown")
    await _ensure_course_owner(enrollment_id, user.id)
    await enforce_rate_limit(
        "course_ai_chapters",
        f"{user.id}:{video_id}",
        limit=2,
        window_sec=180.0,
        detail="Please wait a couple of minutes before regenerating AI subchapters for this video.",
    )
    await enforce_rate_limit("course_ai_chapters_user", user.id, limit=25, window_sec=600.0)

    db_rows, _ = await db.select(
        "course_videos",
        select="title,description,duration_sec",
        filters={"enrollment_id": f"eq.{enrollment_id}", "user_id": f"eq.{user.id}", "youtube_video_id": f"eq.{video_id}"},
        limit=1,
    )
    db_row = db_rows[0] if db_rows else {}

    meta = await youtube_course.fetch_video_metadata(video_id, include_transcript=True)
    full_tx = str(meta.get("transcriptFull") or meta.get("transcriptPreview") or "")
    sampled = youtube_course.sample_transcript_for_chapters(full_tx, max_chars=11000)
    title = str(meta.get("title") or db_row.get("title") or "").strip()
    desc = str(meta.get("description") or db_row.get("description") or "").strip()
    dur = int(meta.get("durationSec") or db_row.get("duration_sec") or 0)
    if not sampled and not desc and not title:
        raise HTTPException(status_code=422, detail="No transcript, description, or title available for this video.")

    if desc and meta.get("description") and not db_row.get("description"):
        try:
            await db.update(
                "course_videos",
                {"enrollment_id": f"eq.{enrollment_id}", "user_id": f"eq.{user.id}", "youtube_video_id": f"eq.{video_id}"},
                {"description": desc[:20000]},
            )
        except Exception:
            pass

    prompt = (
        "Break this lecture into 6 to 14 sequential clickable study subchapters with accurate timestamps.\n"
        f"Lecture Title: {title or 'Lecture'}\n"
        f"Duration (sec): {dur} ({youtube_course._fmt_stamp(dur) if dur else 'unknown'})\n"
        + (f"Description:\n{desc[:2200]}\n" if desc else "")
        + (
            "Timestamped Transcript Excerpts (copy exact [MM:SS] or [H:MM:SS] timestamps from where each new topic begins):\n"
            + f"{sampled}\n"
            if sampled
            else "Note: Transcript unavailable; distribute clear topic checkpoints smoothly from 00:00 up to the video duration.\n"
        )
        + "\nReturn STRICT JSON array ONLY (no markdown, no prose), sorted by time:\n"
        '[{"timeStr": "00:00", "title": "Introduction & Overview"}, {"timeStr": "08:15", "title": "Topic Name"}]'
    )

    ai_res = await ai_chat(
        AiChatRequest(
            messages=[
                ChatMessage(
                    role="system",
                    content="You extract accurate lecture topic timestamps into strict JSON arrays.",
                ),
                ChatMessage(role="user", content=prompt),
            ],
            provider=body.provider,
            temperature=0.25,
            max_tokens=1100,
        ),
        user=user,
    )
    raw = str(ai_res.get("reply") or "").strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", raw, re.I)
    if fence:
        raw = fence.group(1).strip()
    start, end = raw.find("["), raw.rfind("]")
    if start != -1 and end > start:
        raw = raw[start : end + 1]
    try:
        parsed = json.loads(raw)
        if not isinstance(parsed, list):
            raise ValueError("Expected array")
    except Exception as exc:
        raise HTTPException(status_code=502, detail="AI returned invalid chapter format — please retry.") from exc

    parsed_rows: list[dict[str, Any]] = []
    for row in parsed[:20]:
        if not isinstance(row, dict):
            continue
        title_txt = str(row.get("title") or "").strip()[:75]
        t_str = str(row.get("timeStr") or "").strip()
        sec = youtube_course.parse_clock_duration(t_str) if t_str else -1
        if sec < 0 and row.get("time") is not None:
            try:
                sec = max(0, int(row.get("time")))
            except (TypeError, ValueError):
                sec = -1
        if sec < 0 or not title_txt or (dur and sec >= dur):
            continue
        parsed_rows.append({"time": sec, "timeStr": youtube_course._fmt_stamp(sec), "title": title_txt})

    parsed_rows.sort(key=lambda x: x["time"])
    clean: list[dict[str, Any]] = []
    for item in parsed_rows:
        if any(abs(prev["time"] - item["time"]) < 15 for prev in clean):
            continue
        clean.append(item)
    if clean and clean[0]["time"] > 15:
        clean.insert(0, {"time": 0, "timeStr": "0:00", "title": "Introduction & Overview"})
    if not clean:
        raise HTTPException(status_code=502, detail="Could not extract chapters from AI reply.")

    await db.update(
        "course_videos",
        {
            "enrollment_id": f"eq.{enrollment_id}",
            "user_id": f"eq.{user.id}",
            "youtube_video_id": f"eq.{video_id}",
        },
        {"chapters_json": clean},
    )
    return {"chapters": clean, "source": "transcript" if sampled else "outline"}
