"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  GripVertical,
  HelpCircle,
  ListVideo,
  Maximize2,
  Minimize2,
  NotebookPen,
  PanelRightClose,
  Sparkles,
  Video,
} from "lucide-react";
import {
  addCourseVideo,
  clearCoursePosition,
  generateAiChapters,
  getActiveChapter,
  getCourse,
  getVideoMetadata,
  readCachedVideoMetaMap,
  readCoursePosition,
  reorderCourseVideos,
  scheduleCourse,
  syncCourseChapters,
  updateVideoProgress,
  writeCachedVideoMeta,
  writeCoursePosition,
  type CourseChapter,
  type CourseEnrollment,
  type CourseVideo,
} from "@/lib/courses-client";
import { getLocalProfile } from "@/lib/supabase";
import { YouTubeCoursePlayer, type CoursePlayerHandle } from "@/components/courses/YouTubeCoursePlayer";
import { CourseContentTab } from "@/components/courses/CourseContentTab";
import { NotesTab } from "@/components/courses/NotesTab";
import { CourseAiTutorTab } from "@/components/courses/CourseAiTutorTab";
import { CourseQuizTab } from "@/components/courses/CourseQuizTab";
import type { TutorQuestion } from "@/lib/course-practice";

type TabKey = "content" | "notes" | "ai" | "quiz";
type LeftMode = "videos" | "calendar";

const TS_SPLIT_RE = /(\b(?:\d{1,2}:)?[0-5]?\d:[0-5]\d\b)/g;

function toSec(ts: string): number {
  const parts = ts.split(":").map(Number);
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return 0;
}

function CourseWorkspaceInner() {
  const params = useParams<{ id: string }>();
  const sp = useSearchParams();
  const enrollmentId = String(params?.id || "");
  const initialQueryVideoRef = useRef(sp.get("video") || "");

  const playerRef = useRef<CoursePlayerHandle | null>(null);
  const syncedCoursesRef = useRef<Set<string>>(new Set());
  const autoAiTriggeredRef = useRef<Set<string>>(new Set());
  const [enrollment, setEnrollment] = useState<CourseEnrollment | null>(null);
  const [videos, setVideos] = useState<CourseVideo[]>([]);
  const [currentVideoId, setCurrentVideoId] = useState("");
  const [chaptersMap, setChaptersMap] = useState<Record<string, CourseChapter[]>>({});
  const [descMap, setDescMap] = useState<Record<string, string>>({});
  const [loadingChaptersMap, setLoadingChaptersMap] = useState<Record<string, boolean>>({});
  const [aiChaptersBusy, setAiChaptersBusy] = useState<Record<string, boolean>>({});
  const [aiChaptersErr, setAiChaptersErr] = useState<Record<string, string>>({});
  const [currentTimeSec, setCurrentTimeSec] = useState(0);

  useEffect(()=>{
    const openNotes=()=>{setFocusMode("none");setTab("notes");};
    window.addEventListener("spOpenLectureNotes",openNotes);
    return ()=>window.removeEventListener("spOpenLectureNotes",openNotes);
  },[]);
  const [tab, setTab] = useState<TabKey>("content");
  const [quizRequest, setQuizRequest] = useState<TutorQuestion | null>(null);
  useEffect(() => {
    if (tab !== "ai" || quizRequest?.videoId !== currentVideoId) setQuizRequest(null);
  }, [tab, currentVideoId, quizRequest]);
  const [leftMode, setLeftMode] = useState<LeftMode>("videos");
  // Layout modes: "none" = split (video + workbench), "video" = video-only
  // focus (workbench hidden), "notes" = Notes Focus (workbench full-size,
  // lecture continues in a draggable floating mini-player over it).
  const [focusMode, setFocusMode] = useState<"none" | "video" | "notes">("none");
  const notesFocus = focusMode === "notes";
  const splitRef = useRef<HTMLDivElement>(null);
  const [playerWidth, setPlayerWidth] = useState(54);
  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem("sp_course_player_width"));
      if (saved >= 38 && saved <= 64) setPlayerWidth(saved);
    } catch {}
  }, []);
  const resizePlayer = (percent: number) => {
    const width = Math.max(38, Math.min(64, Math.round(percent)));
    setPlayerWidth(width);
    try { localStorage.setItem("sp_course_player_width", String(width)); } catch {}
  };
  const [isSplitFullscreen, setIsSplitFullscreen] = useState(false);
  const [pseudoFs, setPseudoFs] = useState(false);
  const expanded = isSplitFullscreen || pseudoFs;
  const floatWrapRef = useRef<HTMLDivElement>(null);
  const FLOAT_PLAYER_KEY = "sp_course_float_player";
  const [floatPos, setFloatPos] = useState<{ x: number; y: number } | null>(() => {
    try {
      if (typeof window === "undefined") return null;
      const p = JSON.parse(window.localStorage.getItem(FLOAT_PLAYER_KEY) || "null");
      return p?.pos && typeof p.pos.x === "number" && typeof p.pos.y === "number" ? p.pos : null;
    } catch {
      return null;
    }
  });
  const [floatWidth, setFloatWidth] = useState<number>(() => {
    try {
      if (typeof window === "undefined") return 360;
      const p = JSON.parse(window.localStorage.getItem(FLOAT_PLAYER_KEY) || "null");
      const w = Number(p?.w);
      return Number.isFinite(w) && w >= 240 && w <= 560 ? w : 360;
    } catch {
      return 360;
    }
  });
  const persistFloatPlayer = useCallback((pos: { x: number; y: number } | null, w: number) => {
    try {
      window.localStorage.setItem(FLOAT_PLAYER_KEY, JSON.stringify({ pos, w }));
    } catch {}
  }, []);
  useEffect(() => {
    const onFs = () =>
      setIsSplitFullscreen(document.fullscreenElement === splitRef.current);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);
  const enterNotesFocus = useCallback(() => {
    setFocusMode("notes");
    setTab((t) => (t === "content" ? "notes" : t));
  }, []);
  const toggleSplitFullscreen = useCallback(() => {
    const el = splitRef.current;
    if (pseudoFs) return setPseudoFs(false);
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
      return;
    }
    if (!el?.requestFullscreen) return setPseudoFs(true);
    el.requestFullscreen().catch(() => setPseudoFs(true));
  }, [pseudoFs]);
  const exitNotesFocus = useCallback(() => {
    setPseudoFs(false);
    setFocusMode("none");
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }, []);
  useEffect(() => {
    if (!notesFocus || !floatPos) return;
    const clamp = () => {
      if (window.innerWidth < 1200) return;
      const el = floatWrapRef.current;
      const w = el?.offsetWidth || floatWidth;
      const h = el?.offsetHeight || Math.round((w * 9) / 16) + 72;
      const maxX = Math.max(8, window.innerWidth - w - 8);
      const maxY = Math.max(8, window.innerHeight - h - 8);
      const nx = Math.min(Math.max(8, floatPos.x), maxX);
      const ny = Math.min(Math.max(8, floatPos.y), maxY);
      if (nx !== floatPos.x || ny !== floatPos.y) {
        const clamped = { x: nx, y: ny };
        setFloatPos(clamped);
        persistFloatPlayer(clamped, floatWidth);
      }
    };
    clamp();
    window.addEventListener("resize", clamp);
    return () => window.removeEventListener("resize", clamp);
  }, [notesFocus, floatPos, floatWidth, persistFloatPlayer]);
  const startFloatDrag = useCallback(
    (e: React.PointerEvent) => {
      if ((e.target as HTMLElement).closest("button")) return;
      const el = floatWrapRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const offX = e.clientX - rect.left;
      const offY = e.clientY - rect.top;
      let last = { x: rect.left, y: rect.top };
      const onMove = (ev: PointerEvent) => {
        const x = Math.min(Math.max(8, ev.clientX - offX), window.innerWidth - el.offsetWidth - 8);
        const y = Math.min(Math.max(8, ev.clientY - offY), window.innerHeight - el.offsetHeight - 8);
        last = { x, y };
        setFloatPos(last);
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        persistFloatPlayer(last, floatWidth);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    [floatWidth, persistFloatPlayer]
  );
  const [showDesc, setShowDesc] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Calendar scheduler inputs
  const [schedDate, setSchedDate] = useState("");
  const [schedPerDay, setSchedPerDay] = useState(1);
  const [schedMsg, setSchedMsg] = useState("");

  const profile = useMemo(() => getLocalProfile(), []);
  const nowS = Math.floor(Date.now() / 1000);
  const isPaid = Boolean(
    profile?.is_paid || (profile?.passes || []).some((p) => p.exp > nowS)
  );

  const loadCourse = useCallback(async () => {
    if (!enrollmentId) return;
    setLoading(true);
    try {
      const data = await getCourse(enrollmentId);
      setEnrollment(data.enrollment);
      // The device can have a more recent position than the periodic server save.
      // Read it once per lecture, never on each player tick.
      const lectures = (data.videos || []).map((v) => {
        const saved = readCoursePosition(enrollmentId, v.youtube_video_id);
        return saved ? { ...v, watched_sec: saved.sec } : v;
      });
      setVideos(lectures);
      setSchedDate(data.enrollment.target_date || "");
      setSchedPerDay(data.enrollment.videos_per_day || 1);

      const cached = readCachedVideoMetaMap();
      const cmap: Record<string, CourseChapter[]> = {};
      const dmap: Record<string, string> = {};
      const toCache: Array<{ videoId: string; chapters?: CourseChapter[]; description?: string }> = [];

      for (const v of data.videos || []) {
        const vid = v.youtube_video_id;
        const dbChaps = Array.isArray(v.chapters_json) && v.chapters_json.length > 0 ? v.chapters_json : undefined;
        const dbDesc = v.description || undefined;
        const cEntry = cached[vid];

        const chaps = dbChaps ?? (cEntry?.chapters?.length ? cEntry.chapters : undefined);
        const desc = dbDesc ?? cEntry?.description;
        if (chaps) cmap[vid] = chaps;
        if (desc) dmap[vid] = desc;
        if (dbChaps || dbDesc) {
          toCache.push({ videoId: vid, chapters: dbChaps, description: dbDesc });
        }
      }
      if (toCache.length) writeCachedVideoMeta(toCache);
      setChaptersMap(cmap);
      setDescMap(dmap);

      const qVid = initialQueryVideoRef.current;
      const initialVid =
        qVid && data.videos.some((v) => v.youtube_video_id === qVid)
          ? qVid
          : data.enrollment.last_video_id &&
              data.videos.some((v) => v.youtube_video_id === data.enrollment.last_video_id)
            ? data.enrollment.last_video_id
            : data.videos[0]?.youtube_video_id || "";
      setCurrentVideoId(initialVid);
      setCurrentTimeSec(lectures.find((v) => v.youtube_video_id === initialVid)?.watched_sec ?? 0);
      setError("");

      // Auto-backfill chapters/descriptions once for older imported courses missing metadata
      const needsBackfill = (data.videos || []).some(
        (v) =>
          !v.description &&
          (!Array.isArray(v.chapters_json) || v.chapters_json.length === 0) &&
          !cached[v.youtube_video_id]
      );
      if (needsBackfill && !syncedCoursesRef.current.has(enrollmentId)) {
        syncedCoursesRef.current.add(enrollmentId);
        void syncCourseChapters(enrollmentId)
          .then((res) => {
            if (!res.videos?.length) return;
            const byVid = new Map(res.videos.map((u) => [u.youtube_video_id, u]));
            setVideos((cur) =>
              cur.map((v) => {
                const u = byVid.get(v.youtube_video_id);
                return u
                  ? {
                      ...v,
                      description: u.description || v.description,
                      chapters_json: u.chapters_json?.length ? u.chapters_json : v.chapters_json,
                      duration_sec: u.duration_sec || v.duration_sec,
                    }
                  : v;
              })
            );
            setChaptersMap((cur) => {
              const next = { ...cur };
              for (const u of res.videos) {
                if (u.chapters_json?.length) next[u.youtube_video_id] = u.chapters_json;
              }
              return next;
            });
            setDescMap((cur) => {
              const next = { ...cur };
              for (const u of res.videos) {
                if (u.description) next[u.youtube_video_id] = u.description;
              }
              return next;
            });
            writeCachedVideoMeta(
              res.videos.map((u) => ({
                videoId: u.youtube_video_id,
                chapters: u.chapters_json || [],
                description: u.description || "",
              }))
            );
          })
          .catch(() => {});
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load course");
    } finally {
      setLoading(false);
    }
  }, [enrollmentId]);

  useEffect(() => {
    void loadCourse();
  }, [loadCourse]);

  const handleGenerateAiChapters = useCallback(async (vid: string) => {
    setAiChaptersBusy((cur) => ({ ...cur, [vid]: true }));
    setAiChaptersErr((cur) => ({ ...cur, [vid]: "" }));
    try {
      const res = await generateAiChapters(enrollmentId, vid);
      if (Array.isArray(res.chapters) && res.chapters.length > 0) {
        setChaptersMap((cur) => ({ ...cur, [vid]: res.chapters }));
        setVideos((cur) =>
          cur.map((v) => (v.youtube_video_id === vid ? { ...v, chapters_json: res.chapters } : v))
        );
        writeCachedVideoMeta([{ videoId: vid, chapters: res.chapters }]);
      }
    } catch (e) {
      setAiChaptersErr((cur) => ({
        ...cur,
        [vid]: e instanceof Error ? e.message : "Could not generate AI subchapters",
      }));
    } finally {
      setAiChaptersBusy((cur) => ({ ...cur, [vid]: false }));
    }
  }, [enrollmentId]);

  const requestMetadata = useCallback(
    async (vid: string, autoBuildIfMissing = false) => {
      if (!vid) return;
      const existingChaps = chaptersMap[vid];
      if (existingChaps?.length && descMap[vid]) return;

      const localHit = readCachedVideoMetaMap()[vid];
      if (localHit) {
        if (localHit.description && !descMap[vid]) {
          setDescMap((cur) => ({ ...cur, [vid]: localHit.description! }));
        }
        if (localHit.chapters.length > 0) {
          if (!existingChaps?.length) {
            setChaptersMap((cur) => ({ ...cur, [vid]: localHit.chapters }));
          }
          return;
        }
        if (autoBuildIfMissing && isPaid && !autoAiTriggeredRef.current.has(vid)) {
          autoAiTriggeredRef.current.add(vid);
          void handleGenerateAiChapters(vid);
        }
        return;
      }

      setLoadingChaptersMap((cur) => ({ ...cur, [vid]: true }));
      let resolvedChaps: CourseChapter[] = existingChaps || [];
      try {
        const meta = await getVideoMetadata(vid, enrollmentId);
        if (meta.description) {
          setDescMap((cur) => ({ ...cur, [vid]: meta.description }));
        }
        if (Array.isArray(meta.chapters) && meta.chapters.length > 0) {
          resolvedChaps = meta.chapters;
          setChaptersMap((cur) => ({ ...cur, [vid]: meta.chapters }));
        }
        writeCachedVideoMeta([
          {
            videoId: vid,
            chapters: Array.isArray(meta.chapters) ? meta.chapters : [],
            description: meta.description || "",
          },
        ]);
      } catch {
      } finally {
        setLoadingChaptersMap((cur) => ({ ...cur, [vid]: false }));
      }

      if (autoBuildIfMissing && resolvedChaps.length === 0 && isPaid && !autoAiTriggeredRef.current.has(vid)) {
        autoAiTriggeredRef.current.add(vid);
        void handleGenerateAiChapters(vid);
      }
    },
    [enrollmentId, chaptersMap, descMap, isPaid, handleGenerateAiChapters]
  );

  useEffect(() => {
    if (currentVideoId) void requestMetadata(currentVideoId, true);
  }, [currentVideoId, requestMetadata]);

  const currentIdx = videos.findIndex((v) => v.youtube_video_id === currentVideoId);
  const currentVideo = currentIdx >= 0 ? videos[currentIdx] : videos[0] || null;
  const currentDesc = (currentVideo && (descMap[currentVideo.youtube_video_id] || currentVideo.description)) || "";
  const currentChapters = (currentVideo && (chaptersMap[currentVideo.youtube_video_id] || currentVideo.chapters_json)) || [];
  const activeChapter = getActiveChapter(currentChapters, currentTimeSec);
  const progressRef = useRef<{ eid: string; vid: string; sec: number }>({ eid: "", vid: "", sec: 0 });
  const lastLocalPosRef = useRef(0);
  const lastServerPosRef = useRef(0);
  const flushProgress = useCallback((keepalive = false) => {
    const p = progressRef.current;
    if (!p.eid || !p.vid) return;
    writeCoursePosition(p.eid, p.vid, p.sec);
    void updateVideoProgress(p.eid, p.vid, { watchedSec: p.sec }, keepalive ? { keepalive: true } : undefined).catch(
      () => {}
    );
  }, []);
  const handlePlayerTimeUpdate = useCallback(
    (sec: number, duration: number) => {
      const s = Math.max(0, Math.floor(sec));
      setCurrentTimeSec(s);
      if (!currentVideo) return;
      // The player knows the real length even when the imported metadata was missing or stale.
      const length = Math.floor(duration);
      if (Number.isFinite(length) && length > 0 && length !== currentVideo.duration_sec) {
        setVideos((cur) => cur.map((v) =>
          v.youtube_video_id === currentVideo.youtube_video_id ? { ...v, duration_sec: length } : v
        ));
      }
      progressRef.current = { eid: enrollmentId, vid: currentVideo.youtube_video_id, sec: s };
      const now = Date.now();
      if (now - lastLocalPosRef.current >= 2000) {
        lastLocalPosRef.current = now;
        writeCoursePosition(enrollmentId, currentVideo.youtube_video_id, s);
      }
      if (now - lastServerPosRef.current >= 15000) {
        lastServerPosRef.current = now;
        void updateVideoProgress(enrollmentId, currentVideo.youtube_video_id, { watchedSec: s }).catch(() => {});
      }
    },
    [enrollmentId, currentVideo]
  );
  useEffect(() => {
    const flush = () => flushProgress(true);
    const onVis = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      flush();
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [flushProgress]);

  const handleSelectVideo = (vid: string, seekSec?: number) => {
    setLeftMode("videos");
    if (vid === currentVideoId) {
      if (seekSec !== undefined) {
        setCurrentTimeSec(seekSec);
        playerRef.current?.seekTo(seekSec);
      }
      return;
    }
    // Freeze the outgoing card at the position displayed on the timeline.
    if (currentVideoId) {
      setVideos((cur) => cur.map((v) =>
        v.youtube_video_id === currentVideoId ? { ...v, watched_sec: currentTimeSec } : v
      ));
      if (progressRef.current.vid === currentVideoId) flushProgress();
      progressRef.current = { eid: "", vid: "", sec: 0 };
    }
    setCurrentVideoId(vid);
    setCurrentTimeSec(seekSec ?? videos.find((v) => v.youtube_video_id === vid)?.watched_sec ?? 0);
    if (typeof window !== "undefined") {
      window.history.replaceState(
        null,
        "",
        `/courses/${encodeURIComponent(enrollmentId)}?video=${encodeURIComponent(vid)}`
      );
    }
    // Explicit seeks persist their target; plain selection must NOT overwrite
    // the target video's saved resume position with 0.
    if (seekSec !== undefined) {
      writeCoursePosition(enrollmentId, vid, seekSec);
      void updateVideoProgress(enrollmentId, vid, { watchedSec: seekSec }).catch(() => {});
    }
  };

  const handleToggleComplete = async (vid: string, nextCompleted: boolean) => {
    setVideos((cur) => cur.map((v) => (v.youtube_video_id === vid ? { ...v, completed: nextCompleted } : v)));
    try {
      await updateVideoProgress(enrollmentId, vid, { completed: nextCompleted });
    } catch {}
  };

  const handleAddVideo = async (url: string) => {
    const result = await addCourseVideo(enrollmentId, url);
    const video = result.video;
    const vid = video.youtube_video_id;
    // A stale tab can learn about a previously saved lecture via a duplicate URL.
    // Keep the current player and all existing local progress intact.
    setVideos((current) => {
      if (current.some((item) => item.youtube_video_id === vid)) return current;
      return [...current, video];
    });
    if (video.chapters_json?.length || video.description) {
      writeCachedVideoMeta([{ videoId: vid, chapters: video.chapters_json, description: video.description }]);
      if (video.chapters_json?.length) setChaptersMap((prev) => ({ ...prev, [vid]: video.chapters_json! }));
      if (video.description) setDescMap((prev) => ({ ...prev, [vid]: video.description! }));
    }
    if (!currentVideoId) {
      setCurrentVideoId(vid);
      setCurrentTimeSec(video.watched_sec ?? 0);
    }
    return result;
  };

  const handleReorder = async (videoIds: string[]) => {
    const byId = new Map(videos.map((v) => [v.youtube_video_id, v]));
    const next = videoIds.map((id, i) => ({ ...byId.get(id)!, position: i })).filter(Boolean);
    setVideos(next);
    try {
      await reorderCourseVideos(enrollmentId, videoIds);
    } catch {}
  };

  const handleScheduleSync = async () => {
    setSchedMsg("");
    try {
      const res = await scheduleCourse(enrollmentId, {
        targetDate: schedDate || undefined,
        videosPerDay: schedPerDay,
        syncToPlanner: true,
      });
      setSchedMsg(`Synced ${res.scheduled} lectures to your Study Planner.`);
    } catch (e) {
      setSchedMsg(e instanceof Error ? e.message : "Could not sync schedule");
    }
  };

  if (loading) {
    return (
      <div className="sp-container" style={{ padding: 36, textAlign: "center", color: "var(--muted)" }}>
        Loading course workspace...
      </div>
    );
  }
  if (error || !enrollment) {
    return (
      <div className="sp-container" style={{ padding: 36 }}>
        <div className="sp-card" style={{ padding: 24, color: "#f87171" }}>
          {error || "Course not found."}
        </div>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 1440, margin: "0 auto", padding: "12px 16px 40px" }}>
      {/* Top workspace toolbar */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Link href="/courses" className="sp-btn" style={{ padding: "6px 10px", fontSize: 12 }}>
            <ArrowLeft size={14} /> Courses
          </Link>
          <div style={{ display: "inline-flex", padding: 3, borderRadius: 10, background: "var(--surface-2)", border: "1px solid var(--border)" }}>
            <button
              type="button"
              onClick={() => setLeftMode("videos")}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "5px 11px",
                borderRadius: 8,
                border: "none",
                background: leftMode === "videos" ? "#10b981" : "transparent",
                color: leftMode === "videos" ? "#fff" : "var(--muted)",
                fontSize: 12,
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              <Video size={13} /> Videos ({videos.length})
            </button>
            <button
              type="button"
              onClick={() => setLeftMode("calendar")}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "5px 11px",
                borderRadius: 8,
                border: "none",
                background: leftMode === "calendar" ? "#10b981" : "transparent",
                color: leftMode === "calendar" ? "#fff" : "var(--muted)",
                fontSize: 12,
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              <CalendarDays size={13} /> Calendar
            </button>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {notesFocus && (
            <button
              type="button"
              onClick={toggleSplitFullscreen}
              className="sp-btn"
              style={{ padding: "6px 12px", fontSize: 12 }}
              title="Fullscreen notes and lecture player"
            >
              {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              {expanded ? "Exit Fullscreen" : "Fullscreen"}
            </button>
          )}
          <button
            type="button"
            onClick={() => (notesFocus ? exitNotesFocus() : enterNotesFocus())}
            className="sp-btn"
            style={{ padding: "6px 12px", fontSize: 12 }}
            title={
              focusMode === "video"
                ? "Switch to Notes Focus"
                : notesFocus
                  ? "Exit Notes Focus"
                  : "Focus on notes while watching the lecture"
            }
          >
            {notesFocus ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            {notesFocus ? "Exit Notes Focus" : "Notes Focus"}
          </button>
        </div>
      </div>

      {/* Main Split Workspace */}
      <style>{`
        .sp-course-split {
          --notes-blue: #2355b4;
          --notes-green: #066a50;
          --notes-purple: #7031bd;
          display: grid;
          align-items: start;
          grid-template-columns: minmax(0, min(var(--player-width), calc(100% - 370px))) 18px minmax(0, 1fr);
        }
        .sp-course-handle {
          display: grid;
          place-items: center;
          color: var(--muted);
          touch-action: none;
          user-select: none;
          cursor: col-resize;
          height: min(74vh, 700px);
          border-radius: 8px;
        }
        .sp-course-handle:hover, .sp-course-handle:focus-visible {
          color: var(--emerald, #10b981);
          background: var(--surface-2);
        }
        @media (min-width: 1101px) {
          .sp-course-split:not(.sp-course-split--focus) > .sp-course-video {
            position: sticky;
            top: 72px;
          }
        }
        .sp-course-workbench > .sp-course-tabs {
          overflow-x: auto;
          scrollbar-width: thin;
        }
        @container course (max-width: 410px) {
          .sp-course-tabs > button:has(> span) svg { display: none; }
          .sp-course-tabs > button { padding-inline: 3px !important; }
          .sp-course-tabs { gap: 2px !important; padding: 5px !important; }
        }
        .sp-course-split--focus {
          grid-template-columns: 1fr;
        }
        .sp-course-split--notes-focus .sp-course-workbench {
          height: calc(100dvh - 104px);
          max-height: none;
        }
        .sp-course-split:fullscreen {
          padding: 12px;
          background: var(--bg);
          overflow: auto;
        }
        .sp-course-split:fullscreen .sp-course-workbench {
          position: static;
          height: calc(100dvh - 24px);
          max-height: none;
        }
        .sp-course-split.is-pseudo-fs {
          position: fixed;
          inset: 0;
          z-index: 100;
          padding: 12px;
          background: var(--bg);
          overflow: auto;
        }
        .sp-course-split.is-pseudo-fs .sp-course-workbench {
          position: static;
          height: calc(100dvh - 24px);
          max-height: none;
        }
        .sp-course-player-float {
          box-shadow: 0 18px 50px rgba(0, 0, 0, 0.55);
          border-radius: 12px;
          background: #000;
        }
        .sp-course-player-floatbar {
          display: flex;
          align-items: center;
          gap: 6px;
          padding: 5px 8px;
          background: var(--surface-2);
          border: 1px solid var(--border);
          border-bottom: none;
          border-radius: 12px 12px 0 0;
          cursor: grab;
          user-select: none;
          touch-action: none;
          font-size: 11px;
          font-weight: 700;
          color: var(--muted);
        }
        .sp-course-player-floatbar:active {
          cursor: grabbing;
        }
        .sp-course-player-floatbtn {
          padding: 2px 8px;
          border-radius: 6px;
          border: 1px solid var(--border);
          background: rgba(255, 255, 255, 0.06);
          color: var(--text);
          font-size: 10.5px;
          font-weight: 700;
          cursor: pointer;
        }
        .sp-course-workbench {
          min-width: 0;
          container: course / inline-size;
          position: sticky;
          top: 72px;
          display: flex;
          flex-direction: column;
          height: calc(100vh - 96px);
          min-height: 480px;
          max-height: 1050px;
          padding: 0 !important;
          overflow: hidden;
        }
        html.dark-mode .sp-course-split {
          --notes-blue: #60a5fa;
          --notes-green: #34d399;
          --notes-purple: #c084fc;
        }
        @media (max-width: 1100px) {
          .sp-course-split {
            grid-template-columns: minmax(0, 1fr);
            gap: 12px;
          }
          .sp-course-handle { display: none; }
          .sp-course-workbench {
            position: static;
            height: min(82dvh, 780px);
            min-height: 460px;
            max-height: none;
          }
          .sp-course-split--notes-focus .sp-course-workbench {
            height: calc(100dvh - 90px);
          }
        }
        /* Keep the player mounted but in the grid when there isn't enough
           horizontal space to reserve a margin for a floating lecture. */
        @media (max-width: 1199px) {
          .sp-course-split--notes-focus:has(.sp-course-video) {
            grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
            gap: 10px;
          }
          .sp-course-player-float {
            position: static !important;
            width: 100% !important;
            max-width: 100% !important;
            box-shadow: none;
          }
          .sp-course-player-floatbar { display: none; }
          .sp-course-split--notes-focus:has(.sp-course-video) .sp-course-workbench {
            position: static;
            min-height: 420px;
          }
        }
        @media (max-width: 740px), (max-width: 1199px) and (orientation: portrait) {
          .sp-course-split--notes-focus:has(.sp-course-video) {
            grid-template-columns: minmax(0, 1fr);
            grid-template-rows: auto minmax(420px, 1fr);
            height: calc(100dvh - 80px);
            gap: 8px;
          }
          .sp-course-split--notes-focus:has(.sp-course-video):is(:fullscreen,.is-pseudo-fs) {
            height: 100dvh;
          }
          .sp-course-split--notes-focus .sp-course-video {
            width: min(100%, 430px);
            justify-self: center;
          }
          .sp-course-split--notes-focus:has(.sp-course-video) .sp-course-workbench {
            height: 100%;
          }
        }
      `}</style>
      <div
        ref={splitRef}
        style={{ "--player-width": `${playerWidth}%`, "--float-w": `${floatWidth}px` } as React.CSSProperties}
        className={
          (focusMode === "notes"
            ? "sp-course-split sp-course-split--focus sp-course-split--notes-focus"
            : focusMode === "video"
              ? "sp-course-split sp-course-split--focus"
              : "sp-course-split") + (pseudoFs ? " is-pseudo-fs" : "")
        }
      >
        {/* LEFT COLUMN */}
        <div className={leftMode === "videos" ? "sp-course-video" : undefined} style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 12 }}>
          {leftMode === "videos" && currentVideo ? (
            <>
              {/*
                The player wrapper stays mounted at this exact tree position in
                every layout mode — only its style changes (inline ↔ floating).
                Moving the YouTube iframe to a different parent would reload it
                and lose playback position, so never reparent it conditionally.
              */}
              <div
                ref={floatWrapRef}
                className={notesFocus ? "sp-course-player-float" : undefined}
                style={
                  notesFocus
                    ? {
                        position: "fixed",
                        zIndex: 80,
                        width: floatWidth,
                        maxWidth: "calc(100vw - 24px)",
                        ...(floatPos
                          ? { left: floatPos.x, top: floatPos.y }
                          : { right: 16, bottom: 16 }),
                      }
                    : undefined
                }
              >
                {notesFocus && (
                  <div
                    className="sp-course-player-floatbar"
                    onPointerDown={startFloatDrag}
                    title="Drag to move the lecture player"
                  >
                    <GripVertical size={13} style={{ flexShrink: 0 }} />
                    <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      Lecture · floating
                    </span>
                    {[
                      { label: "S", w: 290 },
                      { label: "M", w: 360 },
                      { label: "L", w: 480 },
                    ].map(({ label, w }) => (
                      <button
                        key={label}
                        type="button"
                        className="sp-course-player-floatbtn"
                        onClick={() => {
                          setFloatWidth(w);
                          persistFloatPlayer(floatPos, w);
                        }}
                        style={floatWidth === w ? { background: "rgba(16,185,129,0.25)", borderColor: "#10b981" } : undefined}
                        title={`Player width ${w}px`}
                      >
                        {label}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="sp-course-player-floatbtn"
                      onClick={exitNotesFocus}
                      title="Dock the lecture back beside the notes"
                    >
                      Dock
                    </button>
                  </div>
                )}
                <YouTubeCoursePlayer
                  ref={playerRef}
                  videoId={currentVideo.youtube_video_id}
                  initialSeconds={currentTimeSec}
                  onTimeUpdate={handlePlayerTimeUpdate}
                  onEnded={() => {
                    clearCoursePosition(enrollmentId, currentVideo.youtube_video_id);
                    progressRef.current = { eid: enrollmentId, vid: currentVideo.youtube_video_id, sec: 0 };
                    void handleToggleComplete(currentVideo.youtube_video_id, true);
                  }}
                />
              </div>
              {!notesFocus && (

              <div className="sp-card" style={{ padding: 14 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      padding: "2px 9px",
                      borderRadius: 999,
                      background: "rgba(16,185,129,0.14)",
                      color: "#34d399",
                    }}
                  >
                    Video {(currentIdx >= 0 ? currentIdx : 0) + 1} of {videos.length}
                  </span>
                  {activeChapter && (
                    <span style={{ fontSize: 11, color: "var(--muted)" }}>· {activeChapter.title}</span>
                  )}
                </div>
                <h1 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: "var(--text)", lineHeight: 1.4 }}>
                  {currentVideo.title}
                </h1>
                <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
                  {[enrollment.channel_title, enrollment.title.trim() !== currentVideo.title.trim() && enrollment.title].filter(Boolean).join(" · ")}
                </div>

                {currentDesc && (
                  <div style={{ marginTop: 10 }}>
                    <button
                      type="button"
                      onClick={() => setShowDesc((s) => !s)}
                      className="sp-btn"
                      style={{ padding: "5px 10px", fontSize: 11.5 }}
                    >
                      {showDesc ? "Hide Description" : "Show Description"}
                      {showDesc ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                    </button>
                    {showDesc && (
                      <div
                        style={{
                          marginTop: 10,
                          padding: 12,
                          borderRadius: 10,
                          background: "var(--surface-2)",
                          border: "1px solid var(--border)",
                          fontSize: 12,
                          lineHeight: 1.65,
                          color: "var(--text)",
                          whiteSpace: "pre-wrap",
                          maxHeight: 280,
                          overflowY: "auto",
                        }}
                      >
                        {currentDesc.split(TS_SPLIT_RE).map((part, i) =>
                          /^(?:\d{1,2}:)?[0-5]?\d:[0-5]\d$/.test(part) ? (
                            <button
                              key={i}
                              type="button"
                              onClick={() => playerRef.current?.seekTo(toSec(part))}
                              style={{
                                display: "inline",
                                padding: "1px 5px",
                                margin: "0 2px",
                                borderRadius: 5,
                                border: "none",
                                background: "rgba(16,185,129,0.16)",
                                color: "#34d399",
                                fontFamily: "monospace",
                                fontSize: 11.5,
                                fontWeight: 700,
                                cursor: "pointer",
                              }}
                            >
                              {part}
                            </button>
                          ) : (
                            <React.Fragment key={i}>{part}</React.Fragment>
                          )
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
              )}
            </>
          ) : (
            <div className="sp-card" style={{ padding: 18 }}>
              <h2 style={{ margin: "0 0 6px", fontSize: 16, fontWeight: 800, color: "var(--text)" }}>
                Course Study Schedule
              </h2>
              <p style={{ margin: "0 0 14px", fontSize: 12.5, color: "var(--muted)" }}>
                Set your daily lecture pace and sync remaining lectures directly onto your StudyPlanner calendar.
              </p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end", marginBottom: 16 }}>
                <label style={{ fontSize: 12, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                  Target finish date
                  <input
                    type="date"
                    value={schedDate}
                    onChange={(e) => setSchedDate(e.target.value)}
                    style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
                  />
                </label>
                <label style={{ fontSize: 12, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                  Lectures / day
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={schedPerDay}
                    onChange={(e) => setSchedPerDay(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
                    style={{ width: 80, padding: "7px 10px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
                  />
                </label>
                <button type="button" onClick={() => void handleScheduleSync()} className="sp-btn sp-btn-primary">
                  Sync Lectures to Planner
                </button>
                <Link href="/planner" className="sp-btn">
                  Open Planner
                </Link>
              </div>
              {schedMsg && <p style={{ fontSize: 12, color: "#34d399", marginBottom: 12 }}>{schedMsg}</p>}

              <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 420, overflowY: "auto" }}>
                {videos.map((v, i) => {
                  const dayOffset = Math.floor(i / Math.max(1, schedPerDay));
                  const d = new Date();
                  d.setDate(d.getDate() + dayOffset);
                  return (
                    <button
                      key={v.youtube_video_id}
                      type="button"
                      onClick={() => handleSelectVideo(v.youtube_video_id)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 12,
                        padding: "9px 12px",
                        borderRadius: 10,
                        border: "1px solid var(--border)",
                        background: "var(--surface-2)",
                        color: "var(--text)",
                        textAlign: "left",
                        cursor: "pointer",
                      }}
                    >
                      <span style={{ fontSize: 11, fontWeight: 700, color: "#34d399", minWidth: 74 }}>
                        {d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                      </span>
                      <span style={{ fontSize: 12.5, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {v.title}
                      </span>
                      <span style={{ fontSize: 11, color: v.completed ? "#34d399" : "var(--muted)" }}>
                        {v.completed ? "Done" : "Pending"}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {focusMode === "none" && (
          <div className="sp-course-handle" role="separator" tabIndex={0}
            aria-label="Resize video and study panel" aria-orientation="vertical"
            aria-valuemin={38} aria-valuemax={64} aria-valuenow={playerWidth}
            title="Drag or use arrow keys to resize. Double-click to reset."
            onDoubleClick={() => resizePlayer(54)}
            onKeyDown={event => {
              const sizes: Record<string, number> = { ArrowLeft: playerWidth - 2, ArrowRight: playerWidth + 2, Home: 38, End: 64 };
              if (event.key in sizes) {
                event.preventDefault();
                resizePlayer(sizes[event.key]);
              }
            }}
            onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
            onPointerMove={event => {
              if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
              const rect = splitRef.current?.getBoundingClientRect();
              if (rect?.width) resizePlayer(100 * (event.clientX - rect.left - 9) / rect.width);
            }}>
            <GripVertical size={16}/>
          </div>
        )}

        {/* RIGHT WORKBENCH — hidden only in video-focus; full-size in notes-focus */}
        {focusMode !== "video" && (
          <div className="sp-card sp-course-workbench">
            <div className="sp-course-tabs" style={{ padding: 8, borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
              {(
                [
                  { id: "content", label: "Content", Icon: ListVideo, accent: "var(--text)", tint: false, purple: false },
                  { id: "notes", label: "Notes", Icon: NotebookPen, accent: "var(--notes-blue)", tint: false, purple: false },
                  { id: "ai", label: "AI Tutor", Icon: Sparkles, accent: "var(--notes-green)", tint: true, purple: false },
                  { id: "quiz", label: "Quiz", Icon: HelpCircle, accent: "var(--notes-purple)", tint: false, purple: true },
                ] as const
              ).map(({ id, label, Icon, accent, tint, purple }) => {
                const active = tab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTab(id)}
                    style={{
                      flex: 1,
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 5,
                      padding: "7px 6px",
                      borderRadius: 9,
                      border: active
                        ? `1px solid ${purple ? "rgba(168,85,247,0.55)" : "rgba(16,185,129,0.45)"}`
                        : purple
                          ? "1px solid rgba(168,85,247,0.3)"
                          : "1px solid transparent",
                      background: active
                        ? purple
                          ? "rgba(168,85,247,0.18)"
                          : "var(--surface-2)"
                        : purple
                          ? "rgba(168,85,247,0.08)"
                          : "transparent",
                      color: active || tint || purple ? accent : "var(--muted)",
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                    }}
                  >
                    <Icon size={13} />
                    <span>{label}</span>
                  </button>
                );
              })}
              {notesFocus && (
                <button
                  type="button"
                  className="sp-btn"
                  onClick={toggleSplitFullscreen}
                  aria-label={expanded ? "Exit fullscreen" : "Fullscreen"}
                  title={expanded ? "Exit fullscreen" : "Fullscreen"}
                  style={{ padding: "5px 8px", borderRadius: 8, flexShrink: 0 }}
                >
                  {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                </button>
              )}
              <button
                type="button"
                onClick={() => (notesFocus ? exitNotesFocus() : setFocusMode("video"))}
                title={notesFocus ? "Dock panel (exit Notes Focus)" : "Collapse sidebar (Focus View)"}
                aria-label={notesFocus ? "Dock panel" : "Collapse right panel"}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: 30,
                  height: 30,
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                  background: "transparent",
                  color: "var(--muted)",
                  cursor: "pointer",
                  flexShrink: 0,
                }}
              >
                <PanelRightClose size={14} />
              </button>
            </div>

            <div style={{ flex: 1, minHeight: 0, overflow: "hidden", display: "flex", flexDirection: "column" }}>
              {tab === "content" && (
                <CourseContentTab
                  videos={videos}
                  currentVideoId={currentVideoId}
                  currentTimeSec={currentTimeSec}
                  chaptersMap={chaptersMap}
                  descMap={descMap}
                  loadingChaptersMap={loadingChaptersMap}
                  aiChaptersBusy={aiChaptersBusy}
                  aiChaptersErr={aiChaptersErr}
                  isPaid={isPaid}
                  onSelectVideo={handleSelectVideo}
                  onToggleComplete={(vid, next) => void handleToggleComplete(vid, next)}
                  onRequestChapters={(vid) => void requestMetadata(vid, true)}
                  onGenerateAiChapters={(vid) => void handleGenerateAiChapters(vid)}
                  onAddVideo={handleAddVideo}
                  onReorder={(ids) => void handleReorder(ids)}
                />
              )}
              {tab === "notes" && currentVideo && (
                <NotesTab
                  key={currentVideo.youtube_video_id}
                  videoTitle={currentVideo.title}
                  activeChapter={activeChapter?.title || ""}
                  enrollmentId={enrollmentId}
                  videoId={currentVideo.youtube_video_id}
                  isPaid={isPaid}
                  currentTimeSec={currentTimeSec}
                  onGetTimestamp={() => playerRef.current?.getCurrentTime() || currentTimeSec}
                  onSeekTo={(sec) => playerRef.current?.seekTo(sec)}
                />
              )}
              {tab === "ai" && currentVideo && (
                <CourseAiTutorTab
                  key={currentVideo.youtube_video_id}
                  quizRequest={quizRequest}
                  enrollmentId={enrollmentId}
                  videoId={currentVideo.youtube_video_id}
                  videoTitle={currentVideo.title}
                  videoDescription={currentDesc}
                  activeChapter={activeChapter?.title || ""}
                  currentTimeSec={currentTimeSec}
                  getTimestamp={() => playerRef.current?.getCurrentTime() ?? currentTimeSec}
                  onSeekTo={(sec) => playerRef.current?.seekTo(sec)}
                  onSwitchTab={(t) => setTab(t)}
                  isPaid={isPaid}
                />
              )}
              {/* Preserve the review filter and scroll position during an explanation,
                  including on devices where local storage is unavailable. */}
              {currentVideo && (tab === "quiz" || (tab === "ai" && quizRequest)) && (
                <div hidden={tab !== "quiz"} style={{ height: "100%", minHeight: 0 }}>
                  <CourseQuizTab
                    chapters={currentChapters}
                    currentTimeSec={currentTimeSec}
                    onExplain={(request) => {
                      setQuizRequest(request);
                      setTab("ai");
                    }}
                    enrollmentId={enrollmentId}
                    videoId={currentVideo.youtube_video_id}
                    videoTitle={currentVideo.title}
                    videoDescription={currentDesc}
                    activeChapter={activeChapter?.title || ""}
                    onSeekTo={(sec) => playerRef.current?.seekTo(sec)}
                    isPaid={isPaid}
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function CourseWorkspacePage() {
  return (
    <Suspense fallback={<div className="sp-container" style={{ padding: 36, textAlign: "center", color: "var(--muted)" }}>Loading course workspace...</div>}>
      <CourseWorkspaceInner />
    </Suspense>
  );
}
