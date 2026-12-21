"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Bold, Clock, Eraser, Italic, Loader2, NotebookPen, Save, Underline } from "lucide-react";
import { getCourseNote, saveCourseNote } from "@/lib/courses-client";

function parseTimestampSec(raw: string): number | null {
  const clean = raw.replace(/[\[\]]/g, "").trim();
  const parts = clean.split(":").map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

export function NotesTab({
  enrollmentId,
  videoId,
  onGetTimestamp,
  onSeekTo,
}: {
  enrollmentId: string;
  videoId: string;
  onGetTimestamp: () => number;
  onSeekTo: (seconds: number) => void;
}) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const loadedRef = useRef(false);

  const [status, setStatus] = useState<"loading" | "idle" | "saving" | "saved" | "error">("loading");
  const [started, setStarted] = useState(false);
  const [htmlState, setHtmlState] = useState("");

  useEffect(() => {
    let alive = true;
    loadedRef.current = false;
    setStatus("loading");
    void getCourseNote(enrollmentId, videoId)
      .then((res) => {
        if (!alive) return;
        const html = res.contentHtml || "";
        setHtmlState(html);
        const hasText = html.replace(/<[^>]*>/g, "").trim().length > 0;
        setStarted(hasText);
        if (editorRef.current) editorRef.current.innerHTML = html;
        loadedRef.current = true;
        setStatus("idle");
      })
      .catch(() => {
        if (!alive) return;
        loadedRef.current = true;
        setStatus("error");
      });
    return () => {
      alive = false;
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, [enrollmentId, videoId]);

  useEffect(() => {
    if (started && editorRef.current && editorRef.current.innerHTML !== htmlState) {
      editorRef.current.innerHTML = htmlState;
    }
  }, [started]);

  const persistNow = useCallback(
    async (html: string) => {
      setStatus("saving");
      try {
        await saveCourseNote(enrollmentId, videoId, html);
        setStatus("saved");
        window.setTimeout(() => setStatus((s) => (s === "saved" ? "idle" : s)), 2000);
      } catch {
        setStatus("error");
      }
    },
    [enrollmentId, videoId]
  );

  const scheduleSave = (html: string) => {
    setHtmlState(html);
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
    const t = Math.max(0, Math.floor(onGetTimestamp() || 0));
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const s = t % 60;
    const tag = h > 0 ? `[${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}]` : `[${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}]`;

    editorRef.current?.focus();
    const chipHtml = ` <strong data-timestamp="${tag}" style="color:#34d399;cursor:pointer;font-family:monospace;background:rgba(16,185,129,0.12);padding:1px 6px;border-radius:6px">${tag}</strong>&nbsp;`;
    try {
      if (!document.execCommand("insertHTML", false, chipHtml) && editorRef.current) {
        editorRef.current.innerHTML += chipHtml;
      }
    } catch {
      if (editorRef.current) editorRef.current.innerHTML += chipHtml;
    }
    if (editorRef.current) scheduleSave(editorRef.current.innerHTML);
  };

  const handleEditorClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement | null;
    if (!el) return;
    const tsEl = el.closest("[data-timestamp]") as HTMLElement | null;
    const raw = tsEl?.dataset.timestamp || (el.textContent?.match(/\[(?:\d{1,2}:)?\d{2}:\d{2}\]/)?.[0] || "");
    if (!raw) return;
    const sec = parseTimestampSec(raw);
    if (sec !== null) {
      e.preventDefault();
      onSeekTo(sec);
    }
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
          gap: 14,
        }}
      >
        <div
          style={{
            width: 56,
            height: 56,
            borderRadius: 16,
            background: "rgba(59,130,246,0.14)",
            color: "#60a5fa",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <NotebookPen size={26} />
        </div>
        <div>
          <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: "var(--text)" }}>Your Study Notes</h3>
          <p style={{ margin: "6px 0 0", fontSize: 13, color: "var(--muted)", maxWidth: 300 }}>
            Write formatted notes for this lecture and insert clickable timestamps that jump right back to that second.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setStarted(true)}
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
          }}
        >
          <NotebookPen size={15} /> Start Taking Notes
        </button>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: "8px 10px",
          borderBottom: "1px solid var(--border)",
          flexWrap: "wrap",
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
          <button type="button" onClick={() => execFmt("bold")} title="Bold" style={tbBtnStyle}>
            <Bold size={14} />
          </button>
          <button type="button" onClick={() => execFmt("italic")} title="Italic" style={tbBtnStyle}>
            <Italic size={14} />
          </button>
          <button type="button" onClick={() => execFmt("underline")} title="Underline" style={tbBtnStyle}>
            <Underline size={14} />
          </button>
          <button type="button" onClick={() => execFmt("removeFormat")} title="Clear Formatting" style={tbBtnStyle}>
            <Eraser size={14} />
          </button>
          <span style={{ width: 1, height: 16, background: "var(--border)", margin: "0 3px" }} />
          {["#f87171", "#fbbf24", "#34d399"].map((c) => (
            <button
              key={c}
              type="button"
              title={`Color ${c}`}
              onClick={() => execFmt("foreColor", c)}
              style={{
                width: 15,
                height: 15,
                borderRadius: 999,
                border: "1px solid rgba(255,255,255,0.2)",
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
              border: "1px solid rgba(16,185,129,0.3)",
              background: "rgba(16,185,129,0.12)",
              color: "#34d399",
              fontSize: 11,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            <Clock size={12} /> Timestamp
          </button>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 11, color: status === "error" ? "#f87171" : status === "saved" ? "#34d399" : "var(--muted)" }}>
            {status === "loading" && <Loader2 size={12} className="animate-spin" />}
            {status === "saving" && "Saving..."}
            {status === "saved" && "Saved"}
            {status === "error" && "Error"}
          </span>
          <button
            type="button"
            onClick={() => editorRef.current && void persistNow(editorRef.current.innerHTML)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              padding: "5px 10px",
              borderRadius: 8,
              border: "1px solid rgba(59,130,246,0.3)",
              background: "rgba(59,130,246,0.14)",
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
        contentEditable
        suppressContentEditableWarning
        onInput={(e) => scheduleSave((e.currentTarget as HTMLDivElement).innerHTML)}
        onClick={handleEditorClick}
        data-placeholder="Type lecture notes here... Click [Timestamp] to link the current video second."
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          padding: 14,
          fontSize: 13,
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
