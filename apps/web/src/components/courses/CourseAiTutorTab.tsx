"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Lock, Send, Sparkles, Trash2 } from "lucide-react";
import { MathText } from "@/components/MathText";
import { formatAiMarkdown } from "@/lib/ai-client";
import { courseAiChat, formatHms } from "@/lib/courses-client";

interface ChatItem {
  role: "user" | "assistant";
  content: string;
}

const QUICK_PROMPTS = [
  "Summarize this topic",
  "Explain current concept simply",
  "Important formulas & key facts",
  "Give 2 practice examples",
];

export function CourseAiTutorTab({
  enrollmentId,
  videoId,
  videoTitle,
  videoDescription,
  activeChapter,
  getTimestamp,
  isPaid,
}: {
  enrollmentId: string;
  videoId: string;
  videoTitle: string;
  videoDescription: string;
  activeChapter: string;
  getTimestamp: () => number;
  isPaid: boolean;
}) {
  const [messages, setMessages] = useState<ChatItem[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(!isPaid);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setLocked(!isPaid);
  }, [isPaid]);

  useEffect(() => {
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
      localStorage.setItem(`sp_course_chat_${videoId}`, JSON.stringify(messages.slice(-50)));
    } catch {}
    requestAnimationFrame(() => {
      if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
    });
  }, [messages, videoId]);

  const send = async (text: string) => {
    const q = text.trim();
    if (!q || busy) return;
    if (!isPaid) {
      setLocked(true);
      return;
    }
    const nextHistory: ChatItem[] = [...messages, { role: "user", content: q }];
    setMessages(nextHistory);
    setInput("");
    setBusy(true);
    try {
      const res = await courseAiChat({
        enrollmentId,
        videoId,
        videoTitle,
        videoDescription,
        timestamp: getTimestamp(),
        activeChapter,
        messages: nextHistory,
      });
      setMessages((cur) => [...cur, { role: "assistant", content: res.reply }]);
    } catch (err) {
      const status = (err as { status?: number } | null)?.status;
      if (status === 403) {
        setLocked(true);
        setMessages((cur) => cur.slice(0, -1));
        return;
      }
      const msg = err instanceof Error ? err.message : "Could not reach AI Tutor.";
      setMessages((cur) => [...cur, { role: "assistant", content: `⚠️ ${msg}` }]);
    } finally {
      setBusy(false);
    }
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
            Ask doubts grounded to your exact playback timestamp and active chapter. Unlock any pass to activate AI Tutor &amp; Video Quiz.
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
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "10px 14px",
          borderBottom: "1px solid var(--border)",
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <Sparkles size={15} style={{ color: "#34d399", flexShrink: 0 }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 800, color: "var(--text)" }}>Study Assistant</div>
            <div style={{ fontSize: 10, color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              @ {formatHms(getTimestamp())} {activeChapter ? `· ${activeChapter}` : ""}
            </div>
          </div>
        </div>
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
              padding: 6,
              borderRadius: 8,
              border: "none",
              background: "rgba(244,63,94,0.12)",
              color: "#f87171",
              cursor: "pointer",
            }}
          >
            <Trash2 size={14} />
          </button>
        )}
      </div>

      <div ref={listRef} style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 12, display: "flex", flexDirection: "column", gap: 10 }}>
        {messages.length === 0 ? (
          <div style={{ margin: "auto 0", textAlign: "center", display: "flex", flexDirection: "column", gap: 10 }}>
            <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>
              Ask anything about <b>{activeChapter || videoTitle || "this lecture"}</b>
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
                maxWidth: "90%",
                padding: "9px 12px",
                borderRadius: 12,
                fontSize: 12.5,
                lineHeight: 1.55,
                background: m.role === "user" ? "rgba(16,185,129,0.16)" : "var(--surface-2)",
                border: m.role === "user" ? "1px solid rgba(16,185,129,0.35)" : "1px solid var(--border)",
                color: "var(--text)",
              }}
            >
              <MathText html={formatAiMarkdown(m.content)} />
            </div>
          ))
        )}
        {busy && <div style={{ fontSize: 12, color: "var(--muted)" }}>Thinking...</div>}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
        style={{ display: "flex", gap: 8, padding: 10, borderTop: "1px solid var(--border)", flexShrink: 0 }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask doubt about this timestamp..."
          style={{
            flex: 1,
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
          disabled={busy || !input.trim()}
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
            opacity: busy || !input.trim() ? 0.5 : 1,
          }}
        >
          <Send size={14} />
        </button>
      </form>
    </div>
  );
}
