"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { clearCheckpoint } from "@/lib/notes-resume";
import {
  BookmarkPlus,
  BookOpenCheck,
  Captions,
  Check,
  ChevronDown,
  FileText,
  ImagePlus,
  Loader2,
  Lock,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { MathText } from "@/components/MathText";
import { formatAiMarkdown } from "@/lib/ai-client";
import { backupNote, extractOwnNotes, readNotesLanguage } from "@/lib/course-note-versions";
import {
  courseAiChatStream,
  courseNoteCacheKey,
  findCoursePyqs,
  formatHms,
  generateCompleteVideoNotes,
  getCourseNote,
  getTranscriptSnippet,
  notifyCourseNoteUpdated,
  parseStoredCourseNote,
  saveCourseNote,
  type CoursePyqItem,
  type TutorMode,
} from "@/lib/courses-client";
import { loadWebResearchEnabled } from "@/lib/web-research";

interface ChatItem {
  role: "user" | "assistant";
  content: string;
  imagePreview?: string;
  pyqs?: CoursePyqItem[];
  savedToNotes?: boolean;
  providerLabel?: string;
}

const TUTOR_MODES: Array<{ id: TutorMode; label: string; hint: string }> = [
  { id: "simple", label: "Simple", hint: "Clear step-by-step concepts" },
  { id: "hinglish", label: "Hinglish", hint: "Hindi + English mix" },
  { id: "tricks", label: "Exam Tricks", hint: "Shortcuts & CBT traps" },
  { id: "socratic", label: "Test Me", hint: "Socratic check question" },
];

const QUICK_PROMPTS = [
  "Summarize this topic",
  "Explain current concept simply",
  "Important formulas & key facts",
  "Give 2 practice examples",
];

function parseClockSec(ts: string): number | null {
  const parts = ts.replace(/[\[\]]/g, "").trim().split(":").map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function linkifyTimestamps(htmlStr: string): string {
  return htmlStr.replace(/(?![^<]*>)\[((?:\d{1,2}:)?[0-5]?\d:[0-5]\d)\]/g, (full, inner) => {
    const sec = parseClockSec(inner);
    if (sec === null) return full;
    return `<button type="button" data-seek-sec="${sec}" class="sp-ai-ts-chip">[${inner}]</button>`;
  });
}

export async function compressImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image"));
      img.onload = () => {
        const maxDim = 1024;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return reject(new Error("Canvas unavailable"));
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", 0.78));
      };
      img.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  });
}

export function InlinePyqPractice({ items }: { items: CoursePyqItem[] }) {
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [showSol, setShowSol] = useState<Record<string, boolean>>({});

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
      {items.map((q, idx) => {
        const ansIdx = Number(q.answer) - 1;
        if (!Number.isInteger(ansIdx) || !q.options[ansIdx]) return null;
        const sel = picked[q.quid];
        const answered = sel !== undefined;
        return (
          <div
            key={q.quid}
            style={{
              padding: 10,
              borderRadius: 10,
              border: "1px solid var(--border)",
              background: "var(--surface)",
              display: "flex",
              flexDirection: "column",
              gap: 6,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, flexWrap: "wrap" }}>
              <span style={{ fontSize: 10, fontWeight: 800, color: "#c084fc" }}>
                Question #{idx + 1} {q.topic ? `· ${q.topic}` : ""}
              </span>
              {q.examTitle && (
                <span style={{ fontSize: 10, color: "var(--muted)", maxWidth: 180, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {q.examTitle}
                </span>
              )}
            </div>
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text)", lineHeight: 1.45 }}>
              <MathText html={q.question} />
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {q.options.map((opt, oi) => {
                if (!opt) return null;
                const isRight = oi === ansIdx;
                const isMine = sel === oi;
                let borderCol = "var(--border)";
                let bg = "var(--surface-2)";
                if (answered) {
                  if (isRight) {
                    borderCol = "rgba(16,185,129,0.6)";
                    bg = "rgba(16,185,129,0.16)";
                  } else if (isMine) {
                    borderCol = "rgba(244,63,94,0.6)";
                    bg = "rgba(244,63,94,0.15)";
                  }
                }
                return (
                  <button
                    key={oi}
                    type="button"
                    onClick={() => setPicked((cur) => ({ ...cur, [q.quid]: oi }))}
                    style={{
                      textAlign: "left",
                      padding: "6px 8px",
                      borderRadius: 8,
                      border: `1px solid ${borderCol}`,
                      background: bg,
                      color: "var(--text)",
                      fontSize: 11.5,
                      cursor: "pointer",
                      display: "flex",
                      gap: 6,
                    }}
                  >
                    <b>{String.fromCharCode(65 + oi)}.</b>
                    <span style={{ flex: 1 }}>
                      <MathText html={opt} />
                    </span>
                  </button>
                );
              })}
            </div>
            {answered && q.solution && (
              <div>
                <button
                  type="button"
                  onClick={() => setShowSol((cur) => ({ ...cur, [q.quid]: !cur[q.quid] }))}
                  style={{ border: "none", background: "transparent", color: "#34d399", fontSize: 11, fontWeight: 700, cursor: "pointer", padding: 0 }}
                >
                  {showSol[q.quid] ? "Hide Solution" : "View Solution"}
                </button>
                {showSol[q.quid] && (
                  <div style={{ marginTop: 4, fontSize: 11.5, color: "var(--muted)", lineHeight: 1.45 }}>
                    <MathText html={q.solution} />
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function CourseAiTutorTab({
  enrollmentId,
  videoId,
  videoTitle,
  videoDescription,
  activeChapter,
  currentTimeSec,
  getTimestamp,
  onSeekTo,
  onSwitchTab,
  isPaid,
}: {
  enrollmentId: string;
  videoId: string;
  videoTitle: string;
  videoDescription: string;
  activeChapter: string;
  currentTimeSec: number;
  getTimestamp: () => number;
  onSeekTo: (seconds: number) => void;
  onSwitchTab?: (tab: "content" | "notes" | "ai" | "quiz") => void;
  isPaid: boolean;
}) {
  const [messages, setMessages] = useState<ChatItem[]>([]);
  const [input, setInput] = useState("");
  const [mode, setMode] = useState<TutorMode>(() => {
    try {
      const m = localStorage.getItem("sp_course_tutor_mode_v1") as TutorMode | null;
      return m && TUTOR_MODES.some((x) => x.id === m) ? m : "simple";
    } catch {
      return "simple";
    }
  });
  const [busy, setBusy] = useState(false);
  const [pyqBusy, setPyqBusy] = useState(false);
  const [notesBusy, setNotesBusy] = useState(false);
  const [locked, setLocked] = useState(!isPaid);
  const [imageDataUrl, setImageDataUrl] = useState("");

  // Collapsible live transcript context bar ("What Sir Just Explained")
  const [snipOpen, setSnipOpen] = useState(false);
  const [snipLoading, setSnipLoading] = useState(false);
  const [snipData, setSnipData] = useState<{ timeStr: string; snippet: string } | null>(null);

  const listRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setLocked(!isPaid);
  }, [isPaid]);

  useEffect(() => {
    setSnipData(null);
    setSnipOpen(false);
    try {
      const raw = localStorage.getItem(`sp_course_chat_${videoId}`);
      setMessages(raw ? (JSON.parse(raw) as ChatItem[]) : []);
    } catch {
      setMessages([]);
    }
  }, [videoId]);

  useEffect(() => {
    if (!messages.length) return;
    try {
      const compact = messages.slice(-40).map((m) => ({
        role: m.role,
        content: m.content,
        ...(m.pyqs ? { pyqs: m.pyqs } : {}),
        ...(m.savedToNotes ? { savedToNotes: true } : {}),
        ...(m.providerLabel ? { providerLabel: m.providerLabel } : {}),
      }));
      localStorage.setItem(`sp_course_chat_${videoId}`, JSON.stringify(compact));
    } catch {}
    requestAnimationFrame(() => {
      if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
    });
  }, [messages, videoId]);

  const changeMode = (next: TutorMode) => {
    setMode(next);
    try {
      localStorage.setItem("sp_course_tutor_mode_v1", next);
    } catch {}
  };

  const loadLiveSnippet = async () => {
    const nextOpen = !snipOpen;
    setSnipOpen(nextOpen);
    if (!nextOpen) return;
    setSnipLoading(true);
    try {
      const res = await getTranscriptSnippet(videoId, getTimestamp() || currentTimeSec);
      setSnipData({ timeStr: res.timeStr, snippet: res.snippet });
    } catch {
      setSnipData({ timeStr: formatHms(getTimestamp() || currentTimeSec), snippet: "" });
    } finally {
      setSnipLoading(false);
    }
  };

  const send = async (text: string) => {
    const q = text.trim();
    if ((!q && !imageDataUrl) || busy) return;
    if (!isPaid) {
      setLocked(true);
      return;
    }
    const promptText = q || "Solve and explain this problem screenshot step by step.";
    const pendingImg = imageDataUrl;
    const userMsg: ChatItem = {
      role: "user",
      content: promptText,
      ...(pendingImg ? { imagePreview: pendingImg } : {}),
    };
    const nextHistory = [...messages, userMsg];
    setMessages([...nextHistory, { role: "assistant", content: "" }]);
    setInput("");
    setImageDataUrl("");
    setBusy(true);

    let streamedText = "";
    try {
      await courseAiChatStream(
        {
          enrollmentId,
          videoId,
          videoTitle,
          videoDescription,
          timestamp: getTimestamp() || currentTimeSec,
          activeChapter,
          mode,
          ...(pendingImg ? { imageDataUrl: pendingImg } : {}),
          messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
        },
        {
          onDelta: (chunk) => {
            streamedText += chunk;
            setMessages((cur) => {
              const copy = cur.slice();
              const last = copy[copy.length - 1];
              if (last && last.role === "assistant") {
                copy[copy.length - 1] = { ...last, content: streamedText };
              }
              return copy;
            });
          },
          onDone: (meta) => {
            setMessages((cur) => {
              const copy = cur.slice();
              const last = copy[copy.length - 1];
              if (last && last.role === "assistant") {
                copy[copy.length - 1] = {
                  ...last,
                  providerLabel: meta.model || meta.provider || "",
                };
              }
              return copy;
            });
          },
        }
      );
    } catch (err) {
      const status = (err as { status?: number } | null)?.status;
      if (status === 403) {
        setLocked(true);
        setMessages((cur) => cur.slice(0, -2));
        return;
      }
      const msg = err instanceof Error ? err.message : "Could not reach AI Tutor.";
      setMessages((cur) => {
        const copy = cur.slice();
        const last = copy[copy.length - 1];
        if (last && last.role === "assistant") {
          copy[copy.length - 1] = { ...last, content: `⚠️ ${msg}` };
        }
        return copy;
      });
    } finally {
      setBusy(false);
    }
  };

  const fetchMatchingPyqs = async () => {
    if (pyqBusy || busy) return;
    if (!isPaid) {
      setLocked(true);
      return;
    }
    setPyqBusy(true);
    const topicLabel = activeChapter || videoTitle || "this topic";
    try {
      const res = await findCoursePyqs({
        videoTitle,
        activeChapter,
        topicQuery: input.trim(),
        limit: 4,
      });
      if (!res.items.length) {
        setMessages((cur) => [
          ...cur,
          {
            role: "assistant",
            content: `No question bank matches for **${topicLabel}**. Try typing a specific chapter keyword (e.g., *Article 14*, *Profit Loss*, *Cell*) and click **PYQs** again.`,
          },
        ]);
      } else {
        setMessages((cur) => [
          ...cur,
          {
            role: "assistant",
            content: `Found **${res.items.length} Real Exam PYQs** matching **${topicLabel}**:`,
            pyqs: res.items,
          },
        ]);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not fetch matching PYQs.";
      setMessages((cur) => [...cur, { role: "assistant", content: `⚠️ ${msg}` }]);
    } finally {
      setPyqBusy(false);
    }
  };

  const buildFullNotes = async () => {
    if (notesBusy || busy) return;
    if (!isPaid) {
      setLocked(true);
      return;
    }
    setNotesBusy(true);
    const useWebResearch = loadWebResearchEnabled();
    let webChecked = false;
    try {
      let current = parseStoredCourseNote(localStorage.getItem(courseNoteCacheKey(enrollmentId, videoId)));
      if (!current.html) current = { html: (await getCourseNote(enrollmentId, videoId)).contentHtml || "", ts: Date.now() };
      backupNote(enrollmentId, videoId, current);
      const ownHtml = extractOwnNotes(current.html);
      const language = readNotesLanguage();
      let chunkIndex: number | null = 0;
      let sectionOffset = 1;
      let totalChunks = 0;
      let hasTranscript = false;
      let lastRes: Awaited<ReturnType<typeof generateCompleteVideoNotes>> | null = null;
      while (chunkIndex !== null) {
        const res = await generateCompleteVideoNotes(enrollmentId, videoId, {
          chunkIndex,
          sectionOffset,
          existingHtml: lastRes?.contentHtml || "",
          language,
          useWebResearch,
        });
        webChecked = webChecked || Boolean(res.webResearchUsed);
        lastRes = res;
        clearCheckpoint(enrollmentId, videoId);
        hasTranscript = Boolean(res.hasTranscript);
        totalChunks = Number(res.totalChunks || 1);
        sectionOffset = Number(res.nextSectionNumber || sectionOffset + 1);
        notifyCourseNoteUpdated(enrollmentId, videoId, ownHtml + res.contentHtml, {
          ts: res.updatedAt ? Date.parse(res.updatedAt) : undefined,
          localOnly: true,
        });
        chunkIndex = typeof res.nextChunkIndex === "number" ? res.nextChunkIndex : null;
      }
      if (hasTranscript) {
        const fin = await generateCompleteVideoNotes(enrollmentId, videoId, {
          chunkIndex: totalChunks,
          sectionOffset,
          finalize: true,
          existingHtml: lastRes?.contentHtml || "",
          language,
        });
        lastRes = fin;
        notifyCourseNoteUpdated(enrollmentId, videoId, ownHtml + fin.contentHtml, {
          ts: fin.updatedAt ? Date.parse(fin.updatedAt) : undefined,
          localOnly: true,
        });
      }
      const partTxt = hasTranscript ? ` across all **${totalChunks}/${totalChunks} transcript segments**` : "";
      setMessages((cur) => [
        ...cur,
        {
          role: "assistant",
          content: `Generated **complete, strictly sequential, structured notes**${partTxt} with clickable timestamps and revision summary for **${videoTitle || "this lecture"}**${webChecked ? " (web fact-checked with Keenable)" : ""} and saved them **on this device only** in your **Notes** tab.`,
          providerLabel: lastRes?.model || lastRes?.provider || "",
        },
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not generate full notes.";
      setMessages((cur) => [...cur, { role: "assistant", content: `⚠️ ${msg}` }]);
    } finally {
      setNotesBusy(false);
    }
  };

  const saveReplyToNotes = async (msgIdx: number, content: string) => {
    const tag = `[${formatHms(getTimestamp() || currentTimeSec)}]`;
    const snippetHtml = `<blockquote style="border-left:3px solid #34d399;background-color:rgba(16,185,129,0.08);padding:10px 12px;border-radius:10px"><p><strong data-timestamp="${tag}" style="color:#34d399">${tag}</strong> <strong style="color:#60a5fa">${(activeChapter || "AI Tutor Insight").replace(/</g, "&lt;")}</strong></p>${formatAiMarkdown(content)}</blockquote><p></p>`;
    try {
      let existingHtml = "";
      let localOnlyNote = false;
      try {
        const stored = parseStoredCourseNote(
          localStorage.getItem(courseNoteCacheKey(enrollmentId, videoId))
        );
        existingHtml = stored.html;
        localOnlyNote = stored.localOnly === true;
      } catch {}
      if (!existingHtml && !localOnlyNote) {
        const remote = await getCourseNote(enrollmentId, videoId).catch(() => ({ contentHtml: "" }));
        existingHtml = remote.contentHtml || "";
      }
      const nextHtml = `${existingHtml}${snippetHtml}`;
      if (localOnlyNote) {
        notifyCourseNoteUpdated(enrollmentId, videoId, nextHtml, { localOnly: true });
      } else {
        const saved = await saveCourseNote(enrollmentId, videoId, nextHtml);
        notifyCourseNoteUpdated(enrollmentId, videoId, saved.contentHtml || nextHtml, {
          ts: saved.updatedAt ? Date.parse(saved.updatedAt) : undefined,
        });
      }
      setMessages((cur) => cur.map((m, i) => (i === msgIdx ? { ...m, savedToNotes: true } : m)));
    } catch {}
  };

  const handleMessageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement | null;
    const btn = el?.closest("[data-seek-sec]") as HTMLElement | null;
    if (!btn) return;
    const sec = Number(btn.getAttribute("data-seek-sec"));
    if (Number.isFinite(sec)) {
      e.preventDefault();
      onSeekTo(sec);
    }
  };

  const handleImagePick = async (file: File | undefined) => {
    if (!file) return;
    try {
      const dataUrl = await compressImageFile(file);
      setImageDataUrl(dataUrl);
    } catch {}
  };

  if (locked) {
    return (
      <div
        style={{
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          padding: 24,
          textAlign: "center",
          gap: 14,
        }}
      >
        <div
          style={{
            width: 56,
            height: 56,
            borderRadius: 16,
            background: "rgba(16,185,129,0.14)",
            color: "#34d399",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Lock size={25} />
        </div>
        <div>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: "var(--text)" }}>
            AI Tutor — Paid Pass Feature
          </h3>
          <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--muted)", maxWidth: 300 }}>
            Get streaming timestamped explanations, Hinglish &amp; Exam Shortcut modes, screenshot doubt solving, real DB PYQs, and complete color-coded AI lecture notes.
          </p>
        </div>
        <Link href="/my-passes" className="sp-btn sp-btn-primary">
          Unlock Pass
        </Link>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <style>{`
        .sp-ai-ts-chip {
          display: inline;
          padding: 1px 6px;
          margin: 0 2px;
          border-radius: 6px;
          border: 1px solid rgba(16,185,129,0.35);
          background: rgba(16,185,129,0.14);
          color: #34d399;
          font-family: monospace;
          font-size: 11px;
          font-weight: 700;
          cursor: pointer;
        }
        .sp-ai-ts-chip:hover {
          background: rgba(16,185,129,0.26);
        }
      `}</style>

      {/* Top Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "9px 12px",
          borderBottom: "1px solid var(--border)",
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <Sparkles size={15} style={{ color: "#34d399", flexShrink: 0 }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 800, color: "var(--text)" }}>AI Study Mentor</div>
            <div style={{ fontSize: 10.5, color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              @ {formatHms(currentTimeSec || getTimestamp())} {activeChapter ? `· ${activeChapter}` : ""}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
          <button
            type="button"
            onClick={() => void fetchMatchingPyqs()}
            disabled={pyqBusy}
            title="Find matching real PYQs from DB"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "4px 8px",
              borderRadius: 8,
              border: "1px solid rgba(168,85,247,0.35)",
              background: "rgba(168,85,247,0.12)",
              color: "#c084fc",
              fontSize: 10.5,
              fontWeight: 700,
              cursor: pyqBusy ? "wait" : "pointer",
            }}
          >
            {pyqBusy ? <Loader2 size={11} className="animate-spin" /> : <BookOpenCheck size={11} />} PYQs
          </button>
          <button
            type="button"
            onClick={() => void buildFullNotes()}
            disabled={notesBusy}
            title="Generate full color-coded sequential notes"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "4px 8px",
              borderRadius: 8,
              border: "1px solid rgba(59,130,246,0.35)",
              background: "rgba(59,130,246,0.12)",
              color: "#60a5fa",
              fontSize: 10.5,
              fontWeight: 700,
              cursor: notesBusy ? "wait" : "pointer",
            }}
          >
            {notesBusy ? <Loader2 size={11} className="animate-spin" /> : <FileText size={11} />} Full Notes
          </button>
          {messages.length > 0 && (
            <button
              type="button"
              title="Clear chat"
              onClick={() => {
                setMessages([]);
                try {
                  localStorage.removeItem(`sp_course_chat_${videoId}`);
                } catch {}
              }}
              style={{
                padding: 5,
                borderRadius: 8,
                border: "none",
                background: "rgba(244,63,94,0.12)",
                color: "#f87171",
                cursor: "pointer",
              }}
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Mode Selector + Live Transcript Context Toggle */}
      <div
        style={{
          padding: "6px 10px",
          borderBottom: "1px solid var(--border)",
          display: "flex",
          flexDirection: "column",
          gap: 6,
          background: "var(--surface-2)",
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
          {TUTOR_MODES.map((m) => {
            const active = mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                title={m.hint}
                onClick={() => changeMode(m.id)}
                style={{
                  padding: "3px 8px",
                  borderRadius: 999,
                  border: active ? "1px solid rgba(16,185,129,0.5)" : "1px solid var(--border)",
                  background: active ? "rgba(16,185,129,0.16)" : "transparent",
                  color: active ? "#34d399" : "var(--muted)",
                  fontSize: 10.5,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                {m.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => void loadLiveSnippet()}
            style={{
              marginLeft: "auto",
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "3px 8px",
              borderRadius: 999,
              border: "1px solid var(--border)",
              background: snipOpen ? "rgba(59,130,246,0.14)" : "transparent",
              color: snipOpen ? "#60a5fa" : "var(--muted)",
              fontSize: 10.5,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            <Captions size={11} /> Transcript
            <ChevronDown size={11} style={{ transform: snipOpen ? "rotate(180deg)" : "none" }} />
          </button>
        </div>

        {snipOpen && (
          <div
            style={{
              padding: "7px 9px",
              borderRadius: 8,
              background: "var(--surface)",
              border: "1px solid var(--border)",
              fontSize: 11,
              lineHeight: 1.45,
              color: "var(--text)",
              maxHeight: 110,
              overflowY: "auto",
            }}
          >
            {snipLoading ? (
              <span style={{ color: "var(--muted)" }}>Loading spoken transcript around {formatHms(currentTimeSec)}...</span>
            ) : snipData?.snippet ? (
              <div>
                <div style={{ whiteSpace: "pre-wrap", color: "var(--muted)" }}>{snipData.snippet}</div>
                <button
                  type="button"
                  onClick={() => void send(`Explain clearly what the teacher just said around [${snipData.timeStr}].`)}
                  style={{
                    marginTop: 5,
                    padding: "3px 8px",
                    borderRadius: 6,
                    border: "1px solid rgba(16,185,129,0.35)",
                    background: "rgba(16,185,129,0.12)",
                    color: "#34d399",
                    fontSize: 10.5,
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  Explain what sir just said @ {snipData.timeStr}
                </button>
              </div>
            ) : (
              <span style={{ color: "var(--muted)" }}>No spoken caption snippet returned at this moment.</span>
            )}
          </div>
        )}
      </div>

      {/* Chat Stream */}
      <div
        ref={listRef}
        onClick={handleMessageClick}
        style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 12, display: "flex", flexDirection: "column", gap: 10 }}
      >
        {messages.length === 0 ? (
          <div style={{ margin: "auto 0", textAlign: "center", display: "flex", flexDirection: "column", gap: 10 }}>
            <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>
              Ask doubts or paste a question screenshot about <b>{activeChapter || videoTitle || "this lecture"}</b>
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, justifyContent: "center" }}>
              {QUICK_PROMPTS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => void send(p)}
                  style={{
                    padding: "6px 10px",
                    borderRadius: 999,
                    border: "1px solid rgba(16,185,129,0.3)",
                    background: "rgba(16,185,129,0.1)",
                    color: "#34d399",
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m, idx) => (
            <div
              key={idx}
              style={{
                flexShrink: 0,
                alignSelf: m.role === "user" ? "flex-end" : "flex-start",
                maxWidth: m.pyqs ? "100%" : "92%",
                width: m.pyqs ? "100%" : undefined,
                padding: "9px 12px",
                borderRadius: 12,
                fontSize: 12.5,
                lineHeight: 1.55,
                background: m.role === "user" ? "rgba(16,185,129,0.16)" : "var(--surface-2)",
                border: m.role === "user" ? "1px solid rgba(16,185,129,0.35)" : "1px solid var(--border)",
                color: "var(--text)",
              }}
            >
              {m.imagePreview && (
                <img
                  src={m.imagePreview}
                  alt="Doubt screenshot"
                  style={{ maxWidth: "100%", maxHeight: 140, borderRadius: 8, marginBottom: 6, display: "block" }}
                />
              )}
              {m.content ? (
                <MathText html={linkifyTimestamps(formatAiMarkdown(m.content))} />
              ) : (
                <span style={{ color: "var(--muted)", fontSize: 12 }}>Thinking...</span>
              )}
              {m.pyqs && m.pyqs.length > 0 && <InlinePyqPractice items={m.pyqs} />}

              {m.role === "assistant" && m.content && !m.content.startsWith("⚠️") && !m.pyqs && (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 6, paddingTop: 5, borderTop: "1px solid rgba(255,255,255,0.06)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <button
                      type="button"
                      onClick={() => void saveReplyToNotes(idx, m.content)}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        border: "none",
                        background: "transparent",
                        color: m.savedToNotes ? "#34d399" : "#60a5fa",
                        fontSize: 10.5,
                        fontWeight: 700,
                        cursor: "pointer",
                        padding: 0,
                      }}
                    >
                      {m.savedToNotes ? <Check size={11} /> : <BookmarkPlus size={11} />}
                      {m.savedToNotes ? "Saved to Notes" : "Save to Notes"}
                    </button>
                    {onSwitchTab && m.savedToNotes && (
                      <button
                        type="button"
                        onClick={() => onSwitchTab("notes")}
                        style={{ border: "none", background: "transparent", color: "var(--muted)", fontSize: 10.5, cursor: "pointer", padding: 0, textDecoration: "underline" }}
                      >
                        Open Notes
                      </button>
                    )}
                  </div>
                  {m.providerLabel && (
                    <span style={{ fontSize: 9.5, color: "var(--muted)" }}>{m.providerLabel}</span>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Image Preview + Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
        style={{ display: "flex", flexDirection: "column", gap: 6, padding: 10, borderTop: "1px solid var(--border)", flexShrink: 0 }}
      >
        {imageDataUrl && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 8px", borderRadius: 8, background: "var(--surface-2)", border: "1px solid var(--border)" }}>
            <img src={imageDataUrl} alt="Attached" style={{ width: 38, height: 28, objectFit: "cover", borderRadius: 5 }} />
            <span style={{ fontSize: 11, color: "var(--muted)", flex: 1 }}>Screenshot attached</span>
            <button type="button" onClick={() => setImageDataUrl("")} style={{ border: "none", background: "transparent", color: "#f87171", cursor: "pointer" }}>
              <X size={14} />
            </button>
          </div>
        )}
        <div style={{ display: "flex", gap: 6 }}>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            style={{ display: "none" }}
            onChange={(e) => void handleImagePick(e.target.files?.[0])}
          />
          <button
            type="button"
            title="Attach question / board screenshot"
            onClick={() => fileRef.current?.click()}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "0 10px",
              borderRadius: 10,
              border: "1px solid var(--border)",
              background: "var(--surface-2)",
              color: imageDataUrl ? "#34d399" : "var(--muted)",
              cursor: "pointer",
            }}
          >
            <ImagePlus size={15} />
          </button>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onPaste={(e) => {
              const items = Array.from(e.clipboardData?.items || []);
              const imgItem = items.find((it) => it.type.startsWith("image/"));
              if (imgItem) {
                const file = imgItem.getAsFile();
                if (file) void handleImagePick(file);
              }
            }}
            placeholder="Ask doubt or paste screenshot..."
            style={{
              flex: 1,
              minWidth: 0,
              padding: "8px 11px",
              borderRadius: 10,
              border: "1px solid var(--border)",
              background: "var(--surface-2)",
              color: "var(--text)",
              fontSize: 12.5,
              outline: "none",
            }}
          />
          <button
            type="submit"
            disabled={busy || (!input.trim() && !imageDataUrl)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "0 12px",
              borderRadius: 10,
              border: "none",
              background: "#10b981",
              color: "#fff",
              cursor: busy ? "wait" : "pointer",
              opacity: busy || (!input.trim() && !imageDataUrl) ? 0.5 : 1,
            }}
          >
            <Send size={14} />
          </button>
        </div>
      </form>
    </div>
  );
}
