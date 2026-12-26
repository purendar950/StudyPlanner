"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, ArrowUpDown, BookOpen, Check, ChevronDown, Clock, ListTree, Loader2, Lock, Sparkles } from "lucide-react";
import { AddVideoForm } from "./AddVideoForm";
import { extractOutlineTopics, formatHms, formatShortDur, type CourseChapter, type CourseVideo } from "@/lib/courses-client";

function VideoTimeline({ video, seconds }: { video: CourseVideo; seconds: number }) {
  const duration = Math.floor(video.duration_sec);
  if (!(duration > 0)) return null;
  const position = Math.min(duration, Math.max(0, seconds || 0));
  const label = `${formatHms(position)} / ${formatHms(duration)}`;
  return (
    <div
      className="sp-video-timeline"
      role="progressbar"
      aria-label={`Playback position for ${video.title}`}
      aria-valuemin={0}
      aria-valuemax={duration}
      aria-valuenow={position}
      aria-valuetext={label}
      title={label}
    >
      <span style={{ transform: `scaleX(${position / duration})` }} />
    </div>
  );
}

export function CourseContentTab({
  videos,
  currentVideoId,
  currentTimeSec,
  chaptersMap,
  descMap = {},
  loadingChaptersMap = {},
  aiChaptersBusy = {},
  aiChaptersErr = {},
  isPaid = false,
  onSelectVideo,
  onToggleComplete,
  onRequestChapters,
  onGenerateAiChapters,
  onReorder,
  onAddVideo,
}: {
  videos: CourseVideo[];
  currentVideoId: string;
  currentTimeSec: number;
  chaptersMap: Record<string, CourseChapter[]>;
  descMap?: Record<string, string>;
  loadingChaptersMap?: Record<string, boolean>;
  aiChaptersBusy?: Record<string, boolean>;
  aiChaptersErr?: Record<string, string>;
  isPaid?: boolean;
  onSelectVideo: (vid: string, seekSec?: number) => void;
  onToggleComplete: (vid: string, nextCompleted: boolean) => void;
  onRequestChapters: (vid: string) => void;
  onGenerateAiChapters?: (vid: string) => void;
  onReorder: (videoIds: string[]) => void;
  onAddVideo: React.ComponentProps<typeof AddVideoForm>["onAdd"];
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [reordering, setReordering] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const list = listRef.current;
    if (!list || !currentVideoId) return;
    const activeEl = list.querySelector<HTMLElement>("[data-active-video='true']");
    if (!activeEl) return;
    const lRect = list.getBoundingClientRect();
    const aRect = activeEl.getBoundingClientRect();
    if (aRect.top < lRect.top || aRect.bottom > lRect.bottom) {
      list.scrollTop += aRect.top - lRect.top - 10;
    }
  }, [currentVideoId]);

  const completedCount = useMemo(() => videos.filter((v) => v.completed).length, [videos]);
  const pct = videos.length ? Math.round((completedCount / videos.length) * 100) : 0;
  const totalTopics = useMemo(
    () =>
      videos.reduce((sum, v) => {
        const list = chaptersMap[v.youtube_video_id] || v.chapters_json || [];
        return sum + list.length;
      }, 0),
    [videos, chaptersMap]
  );

  const moveBy = (idx: number, delta: number) => {
    const target = idx + delta;
    if (target < 0 || target >= videos.length) return;
    const copy = videos.slice();
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item);
    onReorder(copy.map((v) => v.youtube_video_id));
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <style>{`
        @keyframes sp-beacon-ping {
          0% { transform: scale(0.95); opacity: 0.75; }
          75%, 100% { transform: scale(2.05); opacity: 0; }
        }
        @keyframes sp-eq-bar {
          0%, 100% { height: 4px; }
          50% { height: 11px; }
        }
        .sp-beacon-ring {
          animation: sp-beacon-ping 1.8s cubic-bezier(0, 0, 0.2, 1) infinite;
        }
        .sp-eq-b1 { animation: sp-eq-bar 0.75s ease-in-out infinite; }
        .sp-eq-b2 { animation: sp-eq-bar 0.75s ease-in-out 0.2s infinite; }
        .sp-eq-b3 { animation: sp-eq-bar 0.75s ease-in-out 0.4s infinite; }
        .sp-video-timeline {
          height: 4px;
          margin: 0 10px 10px;
          border-radius: 999px;
          overflow: hidden;
          background: var(--border-strong, var(--border));
        }
        .sp-video-timeline > span {
          display: block;
          position: relative;
          overflow: hidden;
          height: 100%;
          border-radius: inherit;
          background: linear-gradient(90deg, #e11d36, #ff4545);
          transform-origin: left;
        }
        @keyframes sp-timeline-glint {
          from { transform: translateX(-100%); }
          75%, to { transform: translateX(100%); }
        }
        @media (prefers-reduced-motion: no-preference) {
          [data-active-video="true"] > .sp-video-timeline > span {
            transition: transform .35s linear;
          }
          .sp-course-split:has([data-course-playing]) [data-active-video="true"] > .sp-video-timeline > span::after {
            content: "";
            position: absolute;
            inset: 0;
            background: linear-gradient(90deg, transparent 28%, rgba(255,210,210,.65), transparent 72%);
            animation: sp-timeline-glint 2.4s ease-in-out infinite;
          }
        }
      `}</style>
      <div style={{ padding: "12px 14px", borderBottom: "1px solid var(--border)", flexShrink: 0 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontSize: 14, fontWeight: 800, color: "var(--text)" }}>Course Content</span>
            {totalTopics > 0 && (
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  fontSize: 11,
                  fontWeight: 700,
                  padding: "2px 8px",
                  borderRadius: 999,
                  background: "rgba(16,185,129,0.14)",
                  color: "#34d399",
                  border: "1px solid rgba(16,185,129,0.28)",
                }}
              >
                <ListTree size={11} /> {totalTopics} Topics
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setReordering((r) => !r)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              padding: "4px 10px",
              borderRadius: 8,
              border: "1px solid var(--border)",
              background: reordering ? "rgba(16,185,129,0.15)" : "var(--surface-2)",
              color: reordering ? "#34d399" : "var(--muted)",
              fontSize: 11,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            <ArrowUpDown size={12} /> {reordering ? "Done" : "Reorder"}
          </button>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "var(--muted)", marginTop: 8 }}>
          <span>{pct}% Completed</span>
          <span>
            {completedCount} / {videos.length} videos
          </span>
        </div>
        <div style={{ height: 5, borderRadius: 999, background: "var(--surface-2)", overflow: "hidden", marginTop: 6 }}>
          <div
            style={{
              width: `${pct}%`,
              height: "100%",
              background: "linear-gradient(90deg, #10b981, #34d399)",
              transition: "width .3s ease",
            }}
          />
        </div>
        <AddVideoForm onAdd={onAddVideo} onOpen={onSelectVideo} />
      </div>

      <div
        ref={listRef}
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          WebkitOverflowScrolling: "touch",
          padding: 10,
          display: "flex",
          flexDirection: "column",
          gap: 8,
        }}
      >
        {videos.map((v, idx) => {
          const isCurrent = v.youtube_video_id === currentVideoId;
          const chapters = chaptersMap[v.youtube_video_id] || v.chapters_json || [];
          const isAiBusy = Boolean(aiChaptersBusy[v.youtube_video_id]);
          const isOpen = expanded[v.youtube_video_id] ?? (isCurrent && (chapters.length > 0 || isAiBusy));

          return (
            <div
              key={v.youtube_video_id}
              data-active-video={isCurrent ? "true" : undefined}
              style={{
                flexShrink: 0,
                borderRadius: 12,
                border: isCurrent ? "1px solid rgba(16,185,129,0.45)" : "1px solid var(--border)",
                background: isCurrent ? "rgba(16,185,129,0.08)" : "var(--surface-2)",
                overflow: "hidden",
              }}
            >
              <div
                onClick={() => onSelectVideo(v.youtube_video_id)}
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 10,
                  padding: "10px 10px",
                  cursor: "pointer",
                }}
              >
                <button
                  type="button"
                  aria-label={v.completed ? "Mark incomplete" : "Mark complete"}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleComplete(v.youtube_video_id, !v.completed);
                  }}
                  style={{
                    width: 20,
                    height: 20,
                    borderRadius: 999,
                    marginTop: 2,
                    flexShrink: 0,
                    border: v.completed ? "none" : "2px solid var(--border)",
                    background: v.completed ? "#10b981" : "transparent",
                    color: "#fff",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  {v.completed && <Check size={12} strokeWidth={3} />}
                </button>

                <div style={{ position: "relative", width: 82, height: 48, borderRadius: 8, overflow: "hidden", flexShrink: 0, background: "#000" }}>
                  <img
                    src={v.thumbnail_url || `https://i.ytimg.com/vi/${v.youtube_video_id}/hqdefault.jpg`}
                    alt=""
                    style={{ width: "100%", height: "100%", objectFit: "cover" }}
                    loading="lazy"
                  />
                  <span
                    style={{
                      position: "absolute",
                      left: 4,
                      top: 4,
                      fontSize: 9,
                      fontWeight: 800,
                      padding: "1px 4px",
                      borderRadius: 4,
                      background: "rgba(0,0,0,0.78)",
                      color: "#fff",
                    }}
                  >
                    #{idx + 1}
                  </span>
                  {v.duration_sec > 0 && (
                    <span
                      style={{
                        position: "absolute",
                        right: 4,
                        bottom: 4,
                        fontSize: 9,
                        fontWeight: 700,
                        padding: "1px 4px",
                        borderRadius: 4,
                        background: "rgba(0,0,0,0.82)",
                        color: "#fff",
                      }}
                    >
                      {formatHms(v.duration_sec)}
                    </span>
                  )}
                </div>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color: isCurrent ? "#34d399" : "var(--text)",
                      lineHeight: 1.35,
                      display: "-webkit-box",
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: "vertical",
                      overflow: "hidden",
                    }}
                  >
                    {v.title}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const next = !isOpen;
                        setExpanded((cur) => ({ ...cur, [v.youtube_video_id]: next }));
                        if (next && chapters.length === 0) onRequestChapters(v.youtube_video_id);
                      }}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        padding: "3px 8px",
                        borderRadius: 8,
                        border: "1px solid rgba(16,185,129,0.28)",
                        background: isOpen ? "rgba(16,185,129,0.16)" : "var(--surface)",
                        color: "#34d399",
                        fontSize: 11,
                        fontWeight: 700,
                        cursor: "pointer",
                      }}
                    >
                      <BookOpen size={11} />
                      {chapters.length > 0
                        ? `${chapters.length} Subchapters`
                        : isAiBusy
                          ? "Building Subchapters..."
                          : "Topics"}
                      <ChevronDown
                        size={12}
                        style={{ transform: isOpen ? "rotate(180deg)" : "none", transition: "transform .2s" }}
                      />
                    </button>

                    {reordering && (
                      <div style={{ display: "inline-flex", gap: 4, marginLeft: "auto" }}>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={(e) => {
                            e.stopPropagation();
                            moveBy(idx, -1);
                          }}
                          style={{ padding: 4, borderRadius: 6, border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)", cursor: "pointer", opacity: idx === 0 ? 0.35 : 1 }}
                          title="Move up"
                        >
                          <ArrowUp size={12} />
                        </button>
                        <button
                          type="button"
                          disabled={idx === videos.length - 1}
                          onClick={(e) => {
                            e.stopPropagation();
                            moveBy(idx, 1);
                          }}
                          style={{ padding: 4, borderRadius: 6, border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)", cursor: "pointer", opacity: idx === videos.length - 1 ? 0.35 : 1 }}
                          title="Move down"
                        >
                          <ArrowDown size={12} />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <VideoTimeline video={v} seconds={isCurrent ? currentTimeSec : v.watched_sec} />

              {isOpen && chapters.length > 0 && (
                <div style={{ padding: "10px 10px 12px", borderTop: "1px solid var(--border)", background: "var(--surface)" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 11, marginBottom: 10 }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 700, color: "var(--text)" }}>
                      <ListTree size={13} style={{ color: "#34d399" }} />
                      Curriculum Breakdown
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 800,
                          padding: "2px 7px",
                          borderRadius: 999,
                          background: "rgba(16,185,129,0.16)",
                          color: "#34d399",
                        }}
                      >
                        {chapters.length} Topics
                      </span>
                    </span>
                    <span style={{ fontSize: 10, color: "var(--muted)" }}>Click topic to jump</span>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 7, maxHeight: 460, overflowY: "auto", paddingRight: 2 }}>
                    {chapters.map((ch, ci) => {
                      const nxt = chapters[ci + 1];
                      const segDur = nxt ? Math.max(0, nxt.time - ch.time) : 0;
                      const isActiveTopic = isCurrent && currentTimeSec >= ch.time && (!nxt || currentTimeSec < nxt.time);
                      const isPassed = isCurrent && nxt && currentTimeSec >= nxt.time;
                      return (
                        <div key={`${ch.time}-${ci}`} style={{ display: "flex", alignItems: "stretch", gap: 8, flexShrink: 0 }}>
                          {/* SyncStudy-style 3-state animated timeline marker + line */}
                          <div style={{ width: 20, display: "flex", flexDirection: "column", alignItems: "center", flexShrink: 0 }}>
                            <div
                              style={{
                                width: 1.5,
                                flex: 1,
                                background: ci === 0 ? "transparent" : isPassed || isActiveTopic ? "rgba(16,185,129,0.45)" : "var(--border)",
                              }}
                            />
                            {isActiveTopic ? (
                              <span
                                style={{
                                  position: "relative",
                                  width: 18,
                                  height: 18,
                                  display: "inline-flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  flexShrink: 0,
                                }}
                              >
                                <span
                                  className="sp-beacon-ring"
                                  style={{
                                    position: "absolute",
                                    inset: 1,
                                    borderRadius: 999,
                                    background: "rgba(16,185,129,0.55)",
                                  }}
                                />
                                <span
                                  style={{
                                    position: "relative",
                                    width: 12,
                                    height: 12,
                                    borderRadius: 999,
                                    background: "#10b981",
                                    boxShadow: "0 0 12px rgba(52,211,153,0.95)",
                                    display: "inline-flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                  }}
                                >
                                  <span style={{ width: 4, height: 4, borderRadius: 999, background: "#ffffff" }} />
                                </span>
                              </span>
                            ) : isPassed ? (
                              <span
                                style={{
                                  width: 17,
                                  height: 17,
                                  borderRadius: 999,
                                  background: "rgba(16,185,129,0.16)",
                                  border: "1px solid rgba(16,185,129,0.5)",
                                  color: "#10b981",
                                  display: "inline-flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  flexShrink: 0,
                                }}
                              >
                                <Check size={10} strokeWidth={3} />
                              </span>
                            ) : (
                              <span
                                style={{
                                  width: 14,
                                  height: 14,
                                  borderRadius: 999,
                                  background: "var(--surface-2)",
                                  border: "1px solid var(--border)",
                                  display: "inline-flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  flexShrink: 0,
                                }}
                              >
                                <span style={{ width: 4, height: 4, borderRadius: 999, background: "var(--muted)", opacity: 0.7 }} />
                              </span>
                            )}
                            <div
                              style={{
                                width: 1.5,
                                flex: 1,
                                background: ci === chapters.length - 1 ? "transparent" : isPassed ? "rgba(16,185,129,0.45)" : "var(--border)",
                              }}
                            />
                          </div>

                          <button
                            type="button"
                            onClick={() => onSelectVideo(v.youtube_video_id, ch.time)}
                            style={{
                              flex: 1,
                              minWidth: 0,
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 8,
                              textAlign: "left",
                              padding: "8px 10px",
                              borderRadius: 10,
                              border: isActiveTopic ? "1px solid rgba(16,185,129,0.55)" : "1px solid var(--border)",
                              background: isActiveTopic ? "rgba(16,185,129,0.14)" : "var(--surface-2)",
                              cursor: "pointer",
                              transition: "background 0.2s ease, border-color 0.2s ease",
                            }}
                          >
                            <div style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0, flex: 1 }}>
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 800,
                                  fontFamily: "monospace",
                                  padding: "3px 6px",
                                  borderRadius: 6,
                                  background: isActiveTopic ? "rgba(16,185,129,0.28)" : "rgba(255,255,255,0.05)",
                                  color: isActiveTopic ? "#34d399" : isPassed ? "#10b981" : "var(--muted)",
                                  flexShrink: 0,
                                }}
                              >
                                {String(ci + 1).padStart(2, "0")}
                              </span>
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div
                                  style={{
                                    fontSize: 12,
                                    fontWeight: isActiveTopic ? 700 : 600,
                                    color: isActiveTopic ? "#34d399" : "var(--text)",
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {ch.title}
                                </div>
                                {segDur > 0 && (
                                  <div style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10, color: "var(--muted)", marginTop: 2 }}>
                                    <Clock size={10} /> {formatShortDur(segDur)}
                                  </div>
                                )}
                              </div>
                            </div>
                            <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                              {isActiveTopic && (
                                <span
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 4,
                                    fontSize: 9,
                                    fontWeight: 800,
                                    padding: "3px 7px",
                                    borderRadius: 999,
                                    background: "#10b981",
                                    color: "#052e16",
                                  }}
                                >
                                  <span style={{ display: "inline-flex", alignItems: "flex-end", gap: 1.5, height: 11 }}>
                                    <span className="sp-eq-b1" style={{ width: 2, borderRadius: 2, background: "#052e16" }} />
                                    <span className="sp-eq-b2" style={{ width: 2, borderRadius: 2, background: "#052e16" }} />
                                    <span className="sp-eq-b3" style={{ width: 2, borderRadius: 2, background: "#052e16" }} />
                                  </span>
                                  PLAYING
                                </span>
                              )}
                              <span
                                style={{
                                  fontSize: 11,
                                  fontFamily: "monospace",
                                  padding: "3px 7px",
                                  borderRadius: 6,
                                  background: "rgba(255,255,255,0.06)",
                                  color: isActiveTopic ? "#34d399" : "var(--muted)",
                                }}
                              >
                                {ch.timeStr}
                              </span>
                            </div>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {isOpen && chapters.length === 0 && (() => {
                const isMetaLoading = Boolean(loadingChaptersMap[v.youtube_video_id]);
                const isAiBusy = Boolean(aiChaptersBusy[v.youtube_video_id]);
                const aiErr = aiChaptersErr[v.youtube_video_id] || "";
                const outline = extractOutlineTopics(descMap[v.youtube_video_id] || v.description || "");
                return (
                  <div style={{ padding: "10px 12px", borderTop: "1px solid var(--border)", background: "var(--surface)", display: "flex", flexDirection: "column", gap: 8 }}>
                    {isMetaLoading || isAiBusy ? (
                      <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11.5, color: "#34d399", fontWeight: 600 }}>
                        <Loader2 size={13} className="animate-spin" />
                        {isAiBusy ? "Building accurate clickable subchapters..." : "Loading subchapters & topics..."}
                      </div>
                    ) : (
                      <>
                        {outline.length > 0 ? (
                          <div>
                            <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text)", marginBottom: 6 }}>
                              Topics Covered in This Lecture ({outline.length})
                            </div>
                            <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                              {outline.map((topic, ti) => (
                                <span
                                  key={ti}
                                  style={{
                                    fontSize: 11,
                                    padding: "3px 8px",
                                    borderRadius: 7,
                                    background: "var(--surface-2)",
                                    border: "1px solid var(--border)",
                                    color: "var(--text)",
                                  }}
                                >
                                  {topic}
                                </span>
                              ))}
                            </div>
                          </div>
                        ) : (
                          <div style={{ fontSize: 11.5, color: "var(--muted)" }}>
                            No creator timestamps found in this YouTube description.
                          </div>
                        )}

                        {aiErr && <div style={{ fontSize: 11, color: "#f87171" }}>{aiErr}</div>}

                        {onGenerateAiChapters && (
                          isPaid ? (
                            <button
                              type="button"
                              disabled={isAiBusy}
                              onClick={(e) => {
                                e.stopPropagation();
                                onGenerateAiChapters(v.youtube_video_id);
                              }}
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                justifyContent: "center",
                                gap: 6,
                                padding: "7px 11px",
                                borderRadius: 9,
                                border: "1px solid rgba(16,185,129,0.35)",
                                background: "rgba(16,185,129,0.14)",
                                color: "#34d399",
                                fontSize: 11.5,
                                fontWeight: 700,
                                cursor: isAiBusy ? "wait" : "pointer",
                                opacity: isAiBusy ? 0.7 : 1,
                              }}
                            >
                              {isAiBusy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                              {isAiBusy ? "Building Timestamped Subchapters..." : "Auto-Generate Subchapters from Transcript"}
                            </button>
                          ) : (
                            <Link
                              href="/my-passes"
                              onClick={(e) => e.stopPropagation()}
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                justifyContent: "center",
                                gap: 6,
                                padding: "7px 11px",
                                borderRadius: 9,
                                border: "1px solid rgba(251,191,36,0.35)",
                                background: "rgba(251,191,36,0.1)",
                                color: "#fbbf24",
                                fontSize: 11,
                                fontWeight: 700,
                                textDecoration: "none",
                              }}
                            >
                              <Lock size={12} /> Unlock Pass for AI Subchapter Timestamps
                            </Link>
                          )
                        )}
                      </>
                    )}
                  </div>
                );
              })()}
            </div>
          );
        })}
      </div>
    </div>
  );
}
