"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, CalendarDays, Clock, PlaySquare, Plus, Trash2, Youtube } from "lucide-react";
import {
  deleteCourse,
  formatShortDur,
  importCourse,
  listCourses,
  readCachedCourses,
  writeCachedCourses,
  type CourseEnrollment,
} from "@/lib/courses-client";
import { scoreTargetExamMatch } from "@/lib/exam-personalization";
import { getLocalProfile } from "@/lib/supabase";

export default function CoursesPage() {
  const router = useRouter();
  const [courses, setCourses] = useState<CourseEnrollment[]>([]);
  const [loading, setLoading] = useState(true);
  const [url, setUrl] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const [perDay, setPerDay] = useState(1);
  const [syncPlanner, setSyncPlanner] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const [targetExam, setTargetExam] = useState("");

  useEffect(() => {
    setTargetExam(getLocalProfile()?.target_exam || "");
    const onProf = () => setTargetExam(getLocalProfile()?.target_exam || "");
    window.addEventListener("spProfileUpdated", onProf);
    return () => window.removeEventListener("spProfileUpdated", onProf);
  }, []);

  const load = useCallback(async () => {
    const userId = getLocalProfile()?.id || "";
    const cached = userId ? readCachedCourses(userId) : [];
    if (cached.length) setCourses(cached);
    setLoading(!cached.length);
    setLoadFailed(false);
    try {
      const rows = await listCourses();
      const list = Array.isArray(rows) ? rows : [];
      const curTarget = getLocalProfile()?.target_exam || "";
      if (curTarget) {
        list.sort((a, b) => {
          const sa = scoreTargetExamMatch(`${a.title} ${a.channel_title || ""}`, curTarget);
          const sb = scoreTargetExamMatch(`${b.title} ${b.channel_title || ""}`, curTarget);
          return sb - sa;
        });
      }
      setCourses(list);
      if (userId) writeCachedCourses(userId, list);
    } catch {
      setLoadFailed(Boolean(userId));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim() || importing) return;
    if (!getLocalProfile()) {
      window.dispatchEvent(new Event("spOpenAuth"));
      return;
    }
    setImporting(true);
    setError("");
    try {
      const res = await importCourse({
        url: url.trim(),
        targetDate: targetDate || undefined,
        videosPerDay: perDay,
        scheduleInPlanner: syncPlanner,
      });
      if (res?.enrollment?.id) {
        router.push(`/courses/${encodeURIComponent(res.enrollment.id)}`);
        return;
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not import playlist");
    } finally {
      setImporting(false);
    }
  };

  const handleDelete = async (id: string) => {
    setCourses((cur) => cur.filter((c) => c.id !== id));
    try {
      await deleteCourse(id);
      const userId = getLocalProfile()?.id;
      if (userId) writeCachedCourses(userId, readCachedCourses(userId).filter((c) => c.id !== id));
    } catch {
      void load();
    }
  };

  return (
    <div className="sp-container" style={{ maxWidth: 1100, paddingTop: 24, paddingBottom: 48 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 20 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 900, color: "var(--text)", display: "flex", alignItems: "center", gap: 10 }}>
            <PlaySquare size={24} style={{ color: "#ec4899" }} /> YouTube Courses
          </h1>
          <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--muted)" }}>
            Distraction-free lecture player with auto-subchapters, timestamped notes, AI Tutor &amp; 5-MCQ quizzes.
          </p>
        </div>
        <Link href="/planner" className="sp-btn">
          <CalendarDays size={15} /> Open Planner
        </Link>
      </div>

      <form onSubmit={(e) => void handleImport(e)} className="sp-card" style={{ padding: 18, marginBottom: 24 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
          <Youtube size={18} style={{ color: "#ef4444" }} />
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: "var(--text)" }}>
            Import YouTube Playlist or Video
          </h2>
        </div>
        <div style={{ display: "grid", gap: 10, gridTemplateColumns: "minmax(0, 1fr) auto" }}>
          <input
            type="text"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://www.youtube.com/playlist?list=PL... or video URL"
            style={{
              padding: "10px 12px",
              borderRadius: 10,
              border: "1px solid var(--border)",
              background: "var(--surface-2)",
              color: "var(--text)",
              fontSize: 13.5,
              outline: "none",
            }}
          />
          <button type="submit" disabled={importing || !url.trim()} className="sp-btn sp-btn-primary">
            <Plus size={15} /> {importing ? "Importing..." : "Create Course"}
          </button>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 14, marginTop: 12, fontSize: 12, color: "var(--muted)" }}>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            Target date:
            <input
              type="date"
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
              style={{
                padding: "4px 8px",
                borderRadius: 8,
                border: "1px solid var(--border)",
                background: "var(--surface-2)",
                color: "var(--text)",
                fontSize: 12,
              }}
            />
          </label>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            Lectures / day:
            <input
              type="number"
              min={1}
              max={20}
              value={perDay}
              onChange={(e) => setPerDay(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
              style={{
                width: 56,
                padding: "4px 8px",
                borderRadius: 8,
                border: "1px solid var(--border)",
                background: "var(--surface-2)",
                color: "var(--text)",
                fontSize: 12,
              }}
            />
          </label>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
            <input type="checkbox" checked={syncPlanner} onChange={(e) => setSyncPlanner(e.target.checked)} />
            Auto-schedule lectures into Planner
          </label>
        </div>

        {error && <p style={{ margin: "10px 0 0", fontSize: 12, color: "#f87171" }}>{error}</p>}
      </form>

      {loadFailed && (
        <div className="sp-card" role="alert" style={{ padding: 14, marginBottom: 16, display: "flex", alignItems: "center", gap: 12, fontSize: 13 }}>
          <span style={{ flex: 1 }}>
            {courses.length ? "Could not refresh your courses. This list may be out of date." : "Could not load your courses."}
          </span>
          <button type="button" className="sp-btn" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}

      {loading ? (
        <div className="sp-card" style={{ padding: 28, textAlign: "center", color: "var(--muted)" }}>
          Loading your courses...
        </div>
      ) : courses.length === 0 && loadFailed ? null : courses.length === 0 ? (
        <div className="sp-card" style={{ padding: 36, textAlign: "center", color: "var(--muted)" }}>
          No courses imported yet. Paste any public YouTube playlist link above to turn it into a structured study course.
        </div>
      ) : (
        <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fill, minmax(290px, 1fr))" }}>
          {courses.map((c) => (
            <div
              key={c.id}
              className="sp-card"
              style={{ overflow: "hidden", display: "flex", flexDirection: "column" }}
            >
              <Link href={`/courses/${encodeURIComponent(c.id)}`} style={{ display: "block", position: "relative", aspectRatio: "16/9", background: "#000" }}>
                <img
                  src={c.thumbnail_url || "/og-image.png"}
                  alt={c.title}
                  style={{ width: "100%", height: "100%", objectFit: "cover" }}
                />
                <span
                  style={{
                    position: "absolute",
                    right: 8,
                    bottom: 8,
                    padding: "3px 8px",
                    borderRadius: 6,
                    background: "rgba(0,0,0,0.8)",
                    color: "#fff",
                    fontSize: 11,
                    fontWeight: 700,
                  }}
                >
                  {c.completedVideos || 0}/{c.totalVideos || 0} Lectures
                </span>
              </Link>
              <div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 8, flex: 1 }}>
                {targetExam && scoreTargetExamMatch(`${c.title} ${c.channel_title || ""}`, targetExam) >= 5 && (
                  <span
                    style={{
                      alignSelf: "flex-start",
                      fontSize: 10,
                      fontWeight: 800,
                      padding: "2px 8px",
                      borderRadius: 999,
                      background: "var(--emerald-soft)",
                      color: "var(--emerald)",
                    }}
                  >
                    Matches {targetExam}
                  </span>
                )}
                <Link
                  href={`/courses/${encodeURIComponent(c.id)}`}
                  style={{ fontSize: 14, fontWeight: 800, color: "var(--text)", textDecoration: "none", lineHeight: 1.35 }}
                >
                  {c.title}
                </Link>
                {c.channel_title && (
                  <div style={{ fontSize: 12, color: "var(--muted)" }}>{c.channel_title}</div>
                )}
                <div style={{ height: 5, borderRadius: 999, background: "var(--surface-2)", overflow: "hidden", marginTop: "auto" }}>
                  <div style={{ width: `${c.progressPct || 0}%`, height: "100%", background: "#10b981" }} />
                </div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 11.5, color: "var(--muted)" }}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                    <Clock size={12} /> {c.progressPct || 0}% · {formatShortDur(c.totalDurationSec || 0) || "Course"}
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <button
                      type="button"
                      onClick={() => void handleDelete(c.id)}
                      title="Delete course"
                      style={{ padding: 5, borderRadius: 6, border: "none", background: "transparent", color: "var(--muted)", cursor: "pointer" }}
                    >
                      <Trash2 size={14} />
                    </button>
                    <Link href={`/courses/${encodeURIComponent(c.id)}`} className="sp-btn sp-btn-primary" style={{ padding: "5px 10px", fontSize: 11.5 }}>
                      Study <ArrowRight size={12} />
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
