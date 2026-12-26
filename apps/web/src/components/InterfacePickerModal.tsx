"use client";

import { useEffect, useState } from "react";
import { Monitor, X } from "lucide-react";
import type { TestInterfaceMode, TestRunMode } from "@/lib/types";

const IFACE_KEY = "sp_test_interface";

function MonitorThumb({ isTcs }: { isTcs?: boolean }) {
  return (
    <svg viewBox="0 0 92 64" style={{ width: "100%", height: "100%", display: "block" }}>
      <rect width="92" height="64" fill="#f1f5ff" />
      <rect x="22" y="10" width="48" height="33" rx="4" fill={isTcs ? "#1a7cba" : "#3b5bfd"} />
      <rect x="25.5" y="13.5" width="41" height="26" rx="2" fill="#fff" />
      <rect x="29" y="17" width="20" height="3" rx="1.2" fill="#cbd5e1" />
      <circle cx="30.5" cy="24.5" r="1.5" fill="none" stroke="#94a3b8" strokeWidth=".8" />
      <rect x="33.5" y="23.5" width="14" height="2" rx="1" fill="#e2e8f0" />
      <circle cx="30.5" cy="29.5" r="1.5" fill={isTcs ? "#1a7cba" : "#3b5bfd"} />
      <rect x="33.5" y="28.5" width="12" height="2" rx="1" fill="#e2e8f0" />
      <rect x="29" y="34" width="8" height="3" rx="1" fill={isTcs ? "#16a34a" : "#3b5bfd"} />
      <g fill={isTcs ? "#bae6fd" : "#c7d2fe"}>
        <rect x="54" y="17" width="3.5" height="3" rx=".6" />
        <rect x="58.5" y="17" width="3.5" height="3" rx=".6" />
        <rect x="54" y="21.5" width="3.5" height="3" rx=".6" />
        <rect x="58.5" y="21.5" width="3.5" height="3" rx=".6" />
        <rect x="54" y="26" width="3.5" height="3" rx=".6" />
        <rect x="58.5" y="26" width="3.5" height="3" rx=".6" />
      </g>
      <path d="M42 43h8l2 7H40z" fill="#94a3b8" />
      <rect x="35" y="50" width="22" height="3" rx="1.5" fill="#64748b" />
    </svg>
  );
}

export function InterfacePickerModal({
  open,
  title,
  warning,
  defaultMinutes = 15,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  warning?: string;
  defaultMinutes?: number;
  onClose: () => void;
  onConfirm: (opts: { iface: TestInterfaceMode; runMode: TestRunMode; mins: number }) => void;
}) {
  const [iface, setIface] = useState<TestInterfaceMode>("ediquity");
  const [runMode, setRunMode] = useState<TestRunMode>("cbt");
  const [mins, setMins] = useState<number>(0);

  useEffect(() => {
    if (!open) return;
    try {
      const si = localStorage.getItem(IFACE_KEY);
      if (si === "tcs" || si === "ediquity") setIface(si);
    } catch {}
    // Always open on Timed CBT. A remembered practice mode used to make
    // "START TEST" launch straight into questions, skipping instructions.
    setRunMode("cbt");
    setMins(0);
  }, [open]);

  if (!open) return null;

  const confirm = () => {
    try {
      localStorage.setItem(IFACE_KEY, iface);
    } catch {}
    onConfirm({ iface, runMode, mins });
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 90,
        background: "rgba(15,23,42,0.58)",
        backdropFilter: "blur(3px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sp-card" role="dialog" aria-modal="true" aria-label="Select Test Interface"
        style={{ width: "100%", maxWidth: 480, maxHeight: "100%", overflowY: "auto", position: "relative" }}>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          style={{ position: "absolute", top: 14, right: 14, background: "transparent", border: 0, cursor: "pointer", color: "var(--muted)" }}
        >
          <X size={18} />
        </button>

        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
          <Monitor size={20} color="var(--primary)" />
          <h3 style={{ margin: 0, fontSize: 18 }}>Select Test Interface</h3>
        </div>
        <p style={{ margin: "0 0 14px", fontSize: 13, color: "var(--muted)" }}>{title}</p>
        {warning && <p role="status" style={{ margin: "0 0 12px", fontSize: 13, color: "var(--text)" }}>{warning}</p>}

        {/* 2 Visual Test Engines: EDIQUITY & TCS */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          {(["ediquity", "tcs"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setIface(m)}
              className="sp-card"
              style={{
                textAlign: "left",
                color: "var(--text)",
                cursor: "pointer",
                padding: 10,
                borderColor: iface === m ? "var(--primary)" : "var(--border)",
                background: iface === m ? "var(--primary-soft)" : "var(--surface)",
              }}
            >
              <div style={{ aspectRatio: "92/64", borderRadius: 8, overflow: "hidden", border: "1px solid var(--border)", marginBottom: 8 }}>
                <MonitorThumb isTcs={m === "tcs"} />
              </div>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <span style={{ fontWeight: 800, textTransform: "uppercase", fontSize: 14 }}>{m}</span>
                {iface === m && <span style={{ color: "var(--primary)", fontWeight: 900 }}>✓</span>}
              </div>
              <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 2 }}>
                {m === "ediquity" ? "Modern clean CBT layout" : "TCS iON classic exam view"}
              </div>
            </button>
          ))}
        </div>

        {/* 3 Run Modes */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, marginTop: 14 }}>
          {([
            ["cbt", "⏱ Timed CBT"],
            ["practice", "⚡ Practice"],
            ["practice_notimer", "♾ No Timer"],
          ] as const).map(([val, lbl]) => (
            <button
              key={val}
              type="button"
              onClick={() => setRunMode(val)}
              className={`sp-btn ${runMode === val ? "sp-btn-primary" : ""}`}
              style={{ padding: "8px 6px", fontSize: 12 }}
            >
              {lbl}
            </button>
          ))}
        </div>

        {/* Time Limit selector */}
        <div style={{ marginTop: 12, opacity: runMode === "practice_notimer" ? 0.5 : 1 }}>
          <label style={{ display: "block", fontSize: 11.5, fontWeight: 700, color: "var(--muted)", marginBottom: 4 }}>
            Time Limit
          </label>
          <select
            disabled={runMode === "practice_notimer"}
            value={mins}
            onChange={(e) => setMins(Number(e.target.value) || 0)}
            style={{ width: "100%", padding: 9, borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
          >
            <option value={0}>Auto ({defaultMinutes} min)</option>
            {[10, 15, 20, 30, 45, 60, 75, 90, 120].map((m) => (
              <option key={m} value={m}>
                {m} min
              </option>
            ))}
          </select>
        </div>

        {runMode === "practice_notimer" && (
          <p style={{ margin: "10px 0 0", fontSize: 11.5, color: "var(--muted)", lineHeight: 1.45 }}>
            ♾ Untimed practice — no countdown. Elapsed time (mm:ss) is counted and answers reveal instantly.
          </p>
        )}

        <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
          <button type="button" className="sp-btn" style={{ flex: 1 }} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="sp-btn sp-btn-primary" style={{ flex: 1.5 }} onClick={confirm}>
            Start Test
          </button>
        </div>
      </div>
    </div>
  );
}
