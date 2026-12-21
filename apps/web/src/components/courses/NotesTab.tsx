"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Bold,
  Check,
  Clock,
  Copy,
  Eraser,
  Heading2,
  Italic,
  List,
  ListOrdered,
  Loader2,
  NotebookPen,
  Save,
  Sparkles,
  Underline,
} from "lucide-react";
import {
  generateCompleteVideoNotes,
  getCourseNote,
  notifyCourseNoteUpdated,
  saveCourseNote,
} from "@/lib/courses-client";

function parseTimestampSec(raw: string): number | null {
  const clean = raw.replace(/[\[\]]/g, "").trim();
  const parts = clean.split(":").map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function fmtTag(secTotal: number): string {
  const t = Math.max(0, Math.floor(secTotal || 0));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  return h > 0
    ? `[${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}]`
    : `[${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}]`;
}

function noteCacheKey(enrollmentId: string, videoId: string): string {
  return `sp_course_note_v1:${enrollmentId}:${videoId}`;
}

function readLocalNote(enrollmentId: string, videoId: string): string {
  try {
    return typeof window !== "undefined" ? localStorage.getItem(noteCacheKey(enrollmentId, videoId)) || "" : "";
  } catch {
    return "";
  }
}

function writeLocalNote(enrollmentId: string, videoId: string, html: string): void {
  try {
    if (typeof window !== "undefined") {
      localStorage.setItem(noteCacheKey(enrollmentId, videoId), html);
    }
  } catch {}
}

export function NotesTab({
  enrollmentId,
  videoId,
  isPaid = false,
  onGetTimestamp,
  onSeekTo,
}: {
  enrollmentId: string;
  videoId: string;
  isPaid?: boolean;
  onGetTimestamp: () => number;
  onSeekTo: (seconds: number) => void;
}) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);
  const loadedRef = useRef(false);

  const [status, setStatus] = useState<"loading" | "idle" | "saving" | "saved" | "error">("loading");
  const [started, setStarted] = useState(false);
  const [htmlState, setHtmlState] = useState("");
  const [copied, setCopied] = useState(false);
  const [aiNotesBusy, setAiNotesBusy] = useState(false);
  const [aiNotesErr, setAiNotesErr] = useState("");

  const persistNow = useCallback(
    async (html: string, eid = enrollmentId, vid = videoId) => {
      writeLocalNote(eid, vid, html);
      setStatus("saving");
      try {
        await saveCourseNote(eid, vid, html);
        dirtyRef.current = false;
        setStatus("saved");
        window.setTimeout(() => setStatus((s) => (s === "saved" ? "idle" : s)), 2000);
      } catch {
        setStatus("error");
      }
    },
    [enrollmentId, videoId]
  );

  useEffect(() => {
    let alive = true;
    loadedRef.current = false;
    dirtyRef.current = false;

    const cached = readLocalNote(enrollmentId, videoId);
    const hasCachedText = cached.replace(/<[^>]*>/g, "").trim().length > 0;
    if (hasCachedText) {
      setHtmlState(cached);
      setStarted(true);
      if (editorRef.current) editorRef.current.innerHTML = cached;
    } else {
      setHtmlState("");
      setStarted(false);
    }

    setStatus("loading");
    void getCourseNote(enrollmentId, videoId)
      .then((res) => {
        if (!alive) return;
        const remote = res.contentHtml || "";
        const hasRemote = remote.replace(/<[^>]*>/g, "").trim().length > 0;
        const finalHtml = dirtyRef.current ? (editorRef.current?.innerHTML || cached) : (hasRemote ? remote : cached);
        const hasFinal = finalHtml.replace(/<[^>]*>/g, "").trim().length > 0;
        setHtmlState(finalHtml);
        setStarted(hasFinal);
        if (hasRemote) writeLocalNote(enrollmentId, videoId, remote);
        if (editorRef.current && !dirtyRef.current) {
          editorRef.current.innerHTML = finalHtml;
        }
        loadedRef.current = true;
        setStatus("idle");
      })
      .catch(() => {
        if (!alive) return;
        loadedRef.current = true;
        setStatus(hasCachedText ? "idle" : "error");
      });

    return () => {
      alive = false;
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (dirtyRef.current && editorRef.current) {
        const latest = editorRef.current.innerHTML;
        writeLocalNote(enrollmentId, videoId, latest);
        void saveCourseNote(enrollmentId, videoId, latest).catch(() => {});
      }
    };
  }, [enrollmentId, videoId]);

  useEffect(() => {
    if (started && editorRef.current && editorRef.current.innerHTML !== htmlState) {
      editorRef.current.innerHTML = htmlState;
    }
  }, [started, htmlState]);

  useEffect(() => {
    const onExternalUpdate = (ev: Event) => {
      const detail = (ev as CustomEvent<{ enrollmentId: string; videoId: string; contentHtml: string }>).detail;
      if (!detail || detail.enrollmentId !== enrollmentId || detail.videoId !== videoId) return;
      const next = detail.contentHtml || "";
      setHtmlState(next);
      setStarted(next.replace(/<[^>]*>/g, "").trim().length > 0);
      dirtyRef.current = false;
      if (editorRef.current) editorRef.current.innerHTML = next;
    };
    window.addEventListener("sp-course-note-updated", onExternalUpdate);
    return () => window.removeEventListener("sp-course-note-updated", onExternalUpdate);
  }, [enrollmentId, videoId]);

  const handleGenerateFullNotes = async () => {
    if (aiNotesBusy) return;
    setAiNotesBusy(true);
    setAiNotesErr("");
    try {
      const res = await generateCompleteVideoNotes(enrollmentId, videoId);
      const html = res.contentHtml || "";
      setHtmlState(html);
      setStarted(true);
      dirtyRef.current = false;
      notifyCourseNoteUpdated(enrollmentId, videoId, html);
      if (editorRef.current) editorRef.current.innerHTML = html;
      setStatus("saved");
      window.setTimeout(() => setStatus((s) => (s === "saved" ? "idle" : s)), 2000);
    } catch (err) {
      setAiNotesErr(err instanceof Error ? err.message : "Could not generate AI lecture notes.");
    } finally {
      setAiNotesBusy(false);
    }
  };

  const scheduleSave = (html: string) => {
    setHtmlState(html);
    dirtyRef.current = true;
    writeLocalNote(enrollmentId, videoId, html);
    if (!loadedRef.current) return;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      void persistNow(html);
    }, 1000);
  };

  const execFmt = (cmd: string, val?: string) => {
    editorRef.current?.focus();
    try {
      document.execCommand(cmd, false, val);
      if (editorRef.current) scheduleSave(editorRef.current.innerHTML);
    } catch {}
  };

  const insertTimestamp = () => {
    const tag = fmtTag(onGetTimestamp());
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();

    const tsNode = document.createElement("strong");
    tsNode.setAttribute("data-timestamp", tag);
    tsNode.style.color = "#34d399";
    tsNode.style.cursor = "pointer";
    tsNode.style.fontFamily = "monospace";
    tsNode.style.background = "rgba(16,185,129,0.14)";
    tsNode.style.padding = "1px 6px";
    tsNode.style.borderRadius = "6px";
    tsNode.textContent = tag;

    const spaceAfter = document.createTextNode("\u00A0");
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && editor.contains(sel.anchorNode)) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      range.insertNode(spaceAfter);
      range.insertNode(tsNode);
      range.setStartAfter(spaceAfter);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    } else {
      editor.appendChild(document.createTextNode(" "));
      editor.appendChild(tsNode);
      editor.appendChild(spaceAfter);
    }
    scheduleSave(editor.innerHTML);
  };

  const handleEditorClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement | null;
    if (!el) return;
    const tsEl = el.closest("[data-timestamp]") as HTMLElement | null;
    const raw = tsEl?.dataset.timestamp || el.textContent?.match(/\[(?:\d{1,2}:)?\d{2}:\d{2}\]/)?.[0] || "";
    if (!raw) return;
    const sec = parseTimestampSec(raw);
    if (sec !== null) {
      e.preventDefault();
      onSeekTo(sec);
    }
  };

  const copyNotesText = async () => {
    const plain = (editorRef.current?.innerText || "").trim();
    if (!plain) return;
    try {
      await navigator.clipboard.writeText(plain);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  if (!started) {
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
          gap: 16,
        }}
      >
        {/* SyncStudy-style pinned yellow/blue sticky note illustration */}
        <svg width="76" height="76" viewBox="0 0 76 76" fill="none" aria-hidden="true">
          <rect x="10" y="18" width="44" height="46" rx="8" transform="rotate(-7 10 18)" fill="#38BDF8" />
          <rect x="20" y="14" width="44" height="48" rx="8" fill="#FACC15" />
          <path d="M52 62L64 50H54C52.8954 50 52 50.8954 52 52V62Z" fill="#EAB308" />
          <rect x="28" y="27" width="26" height="3.5" rx="1.75" fill="#CA8A04" fillOpacity="0.65" />
          <rect x="28" y="35" width="22" height="3.5" rx="1.75" fill="#CA8A04" fillOpacity="0.65" />
          <rect x="28" y="43" width="24" height="3.5" rx="1.75" fill="#CA8A04" fillOpacity="0.65" />
          <circle cx="42" cy="14" r="5" fill="#EF4444" />
          <path d="M40.5 18L37 25L43 19.5" fill="#DC2626" />
        </svg>
        <div>
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: "var(--text)" }}>Your Study Notes</h3>
          <p style={{ margin: "8px 0 0", fontSize: 13, color: "var(--muted)", maxWidth: 310, lineHeight: 1.55 }}>
            Write and save notes for this video. Add <strong style={{ color: "var(--text)" }}>timestamps</strong> that jump directly to that moment in the video.
          </p>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "center" }}>
          <button
            type="button"
            onClick={() => {
              setStarted(true);
              window.setTimeout(() => editorRef.current?.focus(), 40);
            }}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              padding: "10px 18px",
              borderRadius: 10,
              border: "none",
              background: "#2563eb",
              color: "#fff",
              fontWeight: 700,
              fontSize: 13,
              cursor: "pointer",
              boxShadow: "0 6px 20px rgba(37,99,235,0.35)",
            }}
          >
            <NotebookPen size={15} /> Start Taking Notes
          </button>
          {isPaid && (
            <button
              type="button"
              disabled={aiNotesBusy}
              onClick={() => void handleGenerateFullNotes()}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 7,
                padding: "10px 16px",
                borderRadius: 10,
                border: "1px solid rgba(16,185,129,0.45)",
                background: "rgba(16,185,129,0.16)",
                color: "#34d399",
                fontWeight: 700,
                fontSize: 13,
                cursor: aiNotesBusy ? "wait" : "pointer",
              }}
            >
              {aiNotesBusy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
              {aiNotesBusy ? "Writing Complete Notes..." : "AI Full Color Notes"}
            </button>
          )}
        </div>
        {aiNotesErr && <div style={{ fontSize: 11.5, color: "#f87171" }}>{aiNotesErr}</div>}
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <style>{`
        .sp-notes-editor:empty::before {
          content: attr(data-placeholder);
          color: var(--muted);
          opacity: 0.65;
          pointer-events: none;
        }
        .sp-notes-editor ul { list-style: disc; padding-left: 20px; margin: 6px 0; }
        .sp-notes-editor ol { list-style: decimal; padding-left: 20px; margin: 6px 0; }
        .sp-notes-editor h2, .sp-notes-editor h3, .sp-notes-editor h4 { font-size: 14.5px; font-weight: 800; margin: 12px 0 5px; }
        .sp-notes-editor blockquote { margin: 8px 0; }
        .sp-notes-editor [data-timestamp] { cursor: pointer; font-family: monospace; background: rgba(16,185,129,0.14); padding: 1px 6px; border-radius: 6px; }
        .sp-notes-editor [data-timestamp]:hover { text-decoration: underline; }
      `}</style>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
          padding: "8px 10px",
          borderBottom: "1px solid var(--border)",
          flexWrap: "wrap",
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 3, flexWrap: "wrap" }}>
          <button type="button" onClick={() => execFmt("formatBlock", "H3")} title="Heading" style={tbBtnStyle}>
            <Heading2 size={14} />
          </button>
          <button type="button" onClick={() => execFmt("bold")} title="Bold" style={tbBtnStyle}>
            <Bold size={14} />
          </button>
          <button type="button" onClick={() => execFmt("italic")} title="Italic" style={tbBtnStyle}>
            <Italic size={14} />
          </button>
          <button type="button" onClick={() => execFmt("underline")} title="Underline" style={tbBtnStyle}>
            <Underline size={14} />
          </button>
          <button type="button" onClick={() => execFmt("insertUnorderedList")} title="Bullet List" style={tbBtnStyle}>
            <List size={14} />
          </button>
          <button type="button" onClick={() => execFmt("insertOrderedList")} title="Numbered List" style={tbBtnStyle}>
            <ListOrdered size={14} />
          </button>
          <button type="button" onClick={() => execFmt("removeFormat")} title="Clear Formatting" style={tbBtnStyle}>
            <Eraser size={14} />
          </button>
          <span style={{ width: 1, height: 16, background: "var(--border)", margin: "0 3px" }} />
          {["#f87171", "#fbbf24", "#34d399", "#e2e8f0"].map((c) => (
            <button
              key={c}
              type="button"
              title={`Color ${c}`}
              onClick={() => execFmt("foreColor", c)}
              style={{
                width: 14,
                height: 14,
                borderRadius: 999,
                border: "1px solid rgba(255,255,255,0.22)",
                background: c,
                cursor: "pointer",
              }}
            />
          ))}
          <span style={{ width: 1, height: 16, background: "var(--border)", margin: "0 3px" }} />
          <button
            type="button"
            onClick={insertTimestamp}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              padding: "4px 9px",
              borderRadius: 8,
              border: "1px solid rgba(16,185,129,0.35)",
              background: "rgba(16,185,129,0.14)",
              color: "#34d399",
              fontSize: 11,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            <Clock size={12} /> Timestamp
          </button>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ fontSize: 11, color: status === "error" ? "#f87171" : status === "saved" ? "#34d399" : "var(--muted)" }}>
            {status === "loading" && <Loader2 size={12} className="animate-spin" />}
            {status === "saving" && "Saving..."}
            {status === "saved" && "Saved"}
            {status === "error" && "Saved locally"}
          </span>
          {isPaid && (
            <button
              type="button"
              disabled={aiNotesBusy}
              onClick={() => void handleGenerateFullNotes()}
              title="Generate complete sequential color-coded lecture notes"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "4px 8px",
                borderRadius: 8,
                border: "1px solid rgba(16,185,129,0.35)",
                background: "rgba(16,185,129,0.14)",
                color: "#34d399",
                fontSize: 11,
                fontWeight: 700,
                cursor: aiNotesBusy ? "wait" : "pointer",
              }}
            >
              {aiNotesBusy ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />}
              {aiNotesBusy ? "Writing..." : "AI Full Notes"}
            </button>
          )}
          <button
            type="button"
            onClick={() => void copyNotesText()}
            title="Copy notes text"
            style={tbBtnStyle}
          >
            {copied ? <Check size={13} style={{ color: "#34d399" }} /> : <Copy size={13} />}
          </button>
          <button
            type="button"
            onClick={() => editorRef.current && void persistNow(editorRef.current.innerHTML)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              padding: "5px 10px",
              borderRadius: 8,
              border: "1px solid rgba(59,130,246,0.35)",
              background: "rgba(59,130,246,0.16)",
              color: "#60a5fa",
              fontSize: 11,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            <Save size={12} /> Save
          </button>
        </div>
      </div>

      <div
        ref={editorRef}
        className="sp-notes-editor"
        contentEditable
        suppressContentEditableWarning
        onInput={(e) => scheduleSave((e.currentTarget as HTMLDivElement).innerHTML)}
        onClick={handleEditorClick}
        data-placeholder="Type lecture notes here... Click [Timestamp] to insert a clickable video jump link."
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          padding: 14,
          fontSize: 13.5,
          lineHeight: 1.65,
          color: "var(--text)",
          outline: "none",
          whiteSpace: "pre-wrap",
        }}
      />
    </div>
  );
}

const tbBtnStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 26,
  height: 26,
  borderRadius: 6,
  border: "none",
  background: "transparent",
  color: "var(--muted)",
  cursor: "pointer",
};
