"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  CalendarDays,
  ChevronDown,
  ChevronUp,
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
  generateAiChapters,
  getActiveChapter,
  getCourse,
  getVideoMetadata,
  readCachedVideoMetaMap,
  reorderCourseVideos,
  scheduleCourse,
  syncCourseChapters,
  updateVideoProgress,
  writeCachedVideoMeta,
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
import { CoursePomodoro } from "@/components/courses/CoursePomodoro";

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
  const [seekOverride, setSeekOverride] = useState<{ videoId: string; sec: number } | null>(null);
  const [chaptersMap, setChaptersMap] = useState<Record<string, CourseChapter[]>>({});
  const [descMap, setDescMap] = useState<Record<string, string>>({});
  const [loadingChaptersMap, setLoadingChaptersMap] = useState<Record<string, boolean>>({});
  const [aiChaptersBusy, setAiChaptersBusy] = useState<Record<string, boolean>>({});
  const [aiChaptersErr, setAiChaptersErr] = useState<Record<string, string>>({});
  const [currentTimeSec, setCurrentTimeSec] = useState(0);

  const [tab, setTab] = useState<TabKey>("content");
  const [leftMode, setLeftMode] = useState<LeftMode>("videos");
  const [focusView, setFocusView] = useState(false);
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
      setVideos(data.videos || []);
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

  const handleSelectVideo = (vid: string, seekSec?: number) => {
    setLeftMode("videos");
    if (vid === currentVideoId) {
      if (seekSec !== undefined) {
        setCurrentTimeSec(seekSec);
        playerRef.current?.seekTo(seekSec);
      }
      return;
    }
    setSeekOverride(seekSec !== undefined ? { videoId: vid, sec: seekSec } : null);
    setCurrentVideoId(vid);
    setCurrentTimeSec(seekSec || 0);
    if (typeof window !== "undefined") {
      window.history.replaceState(
        null,
        "",
        `/courses/${encodeURIComponent(enrollmentId)}?video=${encodeURIComponent(vid)}`
      );
    }
    void updateVideoProgress(enrollmentId, vid, { watchedSec: seekSec || 0 }).catch(() => {});
  };

  const handleToggleComplete = async (vid: string, nextCompleted: boolean) => {
    setVideos((cur) => cur.map((v) => (v.youtube_video_id === vid ? { ...v, completed: nextCompleted } : v)));
    try {
      await updateVideoProgress(enrollmentId, vid, { completed: nextCompleted });
    } catch {}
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

        <button
          type="button"
          onClick={() => setFocusView((f) => !f)}
          className="sp-btn"
          style={{ padding: "6px 12px", fontSize: 12 }}
        >
          {focusView ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          {focusView ? "Exit Focus View" : "Focus View"}
        </button>
      </div>

      {/* Main Split Workspace */}
      <style>{`
        .sp-course-split {
          display: grid;
          gap: 16px;
          align-items: start;
          grid-template-columns: minmax(0, 1.65fr) minmax(350px, 1fr);
        }
        .sp-course-split--focus {
          grid-template-columns: 1fr;
        }
        .sp-course-workbench {
          position: sticky;
          top: 72px;
          display: flex;
          flex-direction: column;
          height: calc(100vh - 96px);
          min-height: 480px;
          max-height: 780px;
          padding: 0 !important;
          overflow: hidden;
        }
        @media (max-width: 960px) {
          .sp-course-split {
            grid-template-columns: 1fr;
          }
          .sp-course-workbench {
            position: static;
            height: 560px;
            min-height: 460px;
            max-height: none;
          }
        }
      `}</style>
      <div className={focusView ? "sp-course-split sp-course-split--focus" : "sp-course-split"}>
        {/* LEFT COLUMN */}
        <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 12 }}>
          {leftMode === "videos" && currentVideo ? (
            <>
              <YouTubeCoursePlayer
                ref={playerRef}
                videoId={currentVideo.youtube_video_id}
                initialSeconds={
                  seekOverride?.videoId === currentVideo.youtube_video_id
                    ? seekOverride.sec
                    : currentVideo.watched_sec || 0
                }
                onTimeUpdate={(sec) => setCurrentTimeSec(sec)}
                onEnded={() => void handleToggleComplete(currentVideo.youtube_video_id, true)}
              />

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
                  {enrollment.channel_title ? `${enrollment.channel_title} · ` : ""}
                  Playlist: {enrollment.title}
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

        {/* RIGHT WORKBENCH */}
        {!focusView && (
          <div className="sp-card sp-course-workbench">
            <div style={{ padding: 8, borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
              {(
                [
                  { id: "content", label: "Content", Icon: ListVideo, accent: "var(--text)", tint: false, purple: false },
                  { id: "notes", label: "Notes", Icon: NotebookPen, accent: "#60a5fa", tint: false, purple: false },
                  { id: "ai", label: "AI Tutor", Icon: Sparkles, accent: "#34d399", tint: true, purple: false },
                  { id: "quiz", label: "Quiz", Icon: HelpCircle, accent: "#c084fc", tint: false, purple: true },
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
              <button
                type="button"
                onClick={() => setFocusView(true)}
                title="Collapse sidebar (Focus View)"
                aria-label="Collapse right panel"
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
                  onReorder={(ids) => void handleReorder(ids)}
                />
              )}
              {tab === "notes" && currentVideo && (
                <NotesTab
                  enrollmentId={enrollmentId}
                  videoId={currentVideo.youtube_video_id}
                  isPaid={isPaid}
                  onGetTimestamp={() => playerRef.current?.getCurrentTime() || currentTimeSec}
                  onSeekTo={(sec) => playerRef.current?.seekTo(sec)}
                />
              )}
              {tab === "ai" && currentVideo && (
                <CourseAiTutorTab
                  enrollmentId={enrollmentId}
                  videoId={currentVideo.youtube_video_id}
                  videoTitle={currentVideo.title}
                  videoDescription={currentDesc}
                  activeChapter={activeChapter?.title || ""}
                  currentTimeSec={currentTimeSec}
                  getTimestamp={() => playerRef.current?.getCurrentTime() || currentTimeSec}
                  onSeekTo={(sec) => playerRef.current?.seekTo(sec)}
                  onSwitchTab={(t) => setTab(t)}
                  isPaid={isPaid}
                />
              )}
              {tab === "quiz" && currentVideo && (
                <CourseQuizTab
                  enrollmentId={enrollmentId}
                  videoId={currentVideo.youtube_video_id}
                  videoTitle={currentVideo.title}
                  videoDescription={currentDesc}
                  activeChapter={activeChapter?.title || ""}
                  onSeekTo={(sec) => playerRef.current?.seekTo(sec)}
                  isPaid={isPaid}
                />
              )}
            </div>
          </div>
        )}
      </div>

      <CoursePomodoro />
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
