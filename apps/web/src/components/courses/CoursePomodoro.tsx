"use client";

import React, { useEffect, useState } from "react";
import { Minimize2, Pause, Play, RotateCcw, Timer } from "lucide-react";

export function CoursePomodoro() {
  const [mode, setMode] = useState<"focus" | "break">("focus");
  const [secondsLeft, setSecondsLeft] = useState(1500);
  const [running, setRunning] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          setRunning(false);
          const nextMode = mode === "focus" ? "break" : "focus";
          setMode(nextMode);
          return nextMode === "focus" ? 1500 : 300;
        }
        return s - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [running, mode]);

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const ss = String(secondsLeft % 60).padStart(2, "0");

  if (!expanded) {
    return (
      <div
        style={{
          position: "fixed",
          right: 16,
          bottom: 16,
          zIndex: 45,
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "8px 14px",
          borderRadius: 999,
          border: "1px solid rgba(244,63,94,0.35)",
          background: "rgba(15, 23, 42, 0.94)",
          color: "#f8fafc",
          boxShadow: "0 12px 28px rgba(0,0,0,0.45)",
          backdropFilter: "blur(10px)",
        }}
      >
        <button
          type="button"
          onClick={() => setRunning((r) => !r)}
          aria-label={running ? "Pause Pomodoro" : "Start Pomodoro"}
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: 28,
            height: 28,
            borderRadius: 999,
            border: "none",
            background: "rgba(244,63,94,0.2)",
            color: "#fb7185",
            cursor: "pointer",
          }}
        >
          {running ? <Pause size={13} /> : <Play size={13} />}
        </button>
        <button
          type="button"
          onClick={() => setExpanded(true)}
          style={{
            border: "none",
            background: "transparent",
            color: "inherit",
            textAlign: "left",
            cursor: "pointer",
            padding: 0,
          }}
        >
          <div style={{ fontSize: 9, fontWeight: 800, letterSpacing: "0.08em", color: "#fb7185", textTransform: "uppercase" }}>
            {mode === "focus" ? "POMODORO" : "SHORT BREAK"}
          </div>
          <div style={{ fontSize: 15, fontWeight: 800, fontFamily: "monospace", lineHeight: 1.1 }}>
            {mm}:{ss}
          </div>
        </button>
      </div>
    );
  }

  return (
    <div
      style={{
        position: "fixed",
        right: 16,
        bottom: 16,
        zIndex: 45,
        width: 240,
        padding: 14,
        borderRadius: 16,
        border: "1px solid var(--border)",
        background: "var(--surface)",
        boxShadow: "0 16px 36px rgba(0,0,0,0.45)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 800, color: "var(--text)" }}>
          <Timer size={14} style={{ color: "#fb7185" }} /> Pomodoro
        </span>
        <button
          type="button"
          onClick={() => setExpanded(false)}
          style={{ border: "none", background: "transparent", color: "var(--muted)", cursor: "pointer" }}
        >
          <Minimize2 size={14} />
        </button>
      </div>
      <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
        {(["focus", "break"] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => {
              setRunning(false);
              setMode(m);
              setSecondsLeft(m === "focus" ? 1500 : 300);
            }}
            style={{
              flex: 1,
              padding: "5px 0",
              borderRadius: 8,
              border: "1px solid var(--border)",
              background: mode === m ? "rgba(244,63,94,0.18)" : "var(--surface-2)",
              color: mode === m ? "#fb7185" : "var(--muted)",
              fontSize: 11,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            {m === "focus" ? "25m Focus" : "5m Break"}
          </button>
        ))}
      </div>
      <div style={{ textAlign: "center", fontSize: 28, fontWeight: 900, fontFamily: "monospace", color: "var(--text)", marginBottom: 10 }}>
        {mm}:{ss}
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <button
          type="button"
          onClick={() => setRunning((r) => !r)}
          className="sp-btn sp-btn-primary"
          style={{ flex: 1, justifyContent: "center" }}
        >
          {running ? "Pause" : "Start"}
        </button>
        <button
          type="button"
          onClick={() => {
            setRunning(false);
            setSecondsLeft(mode === "focus" ? 1500 : 300);
          }}
          className="sp-btn"
          title="Reset"
        >
          <RotateCcw size={14} />
        </button>
      </div>
    </div>
  );
}
