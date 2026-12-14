"use client";

import { useEffect, useState } from "react";
import { Monitor, X } from "lucide-react";
import type { TestInterfaceMode } from "@/lib/types";

const IFACE_KEY = "sp_test_interface";

export function InterfacePickerModal({
  open,
  title,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  onConfirm: (mode: TestInterfaceMode) => void;
}) {
  const [choice, setChoice] = useState<TestInterfaceMode>("ediquity");

  useEffect(() => {
    try {
      const saved = localStorage.getItem(IFACE_KEY);
      if (saved === "tcs" || saved === "ediquity") setChoice(saved);
    } catch {}
  }, [open]);

  if (!open) return null;

  const confirm = () => {
    try {
      localStorage.setItem(IFACE_KEY, choice);
    } catch {}
    onConfirm(choice);
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 90,
        background: "rgba(15,23,42,0.55)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <div className="sp-card" style={{ width: "100%", maxWidth: 460, position: "relative" }}>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          style={{ position: "absolute", top: 14, right: 14, background: "transparent", border: 0, cursor: "pointer", color: "var(--muted)" }}
        >
          <X size={18} />
        </button>

        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
          <Monitor size={20} color="var(--primary)" />
          <h3 style={{ margin: 0, fontSize: 18 }}>Select Test Interface</h3>
        </div>
        <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--muted)" }}>{title}</p>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          {(["ediquity", "tcs"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setChoice(m)}
              className="sp-card"
              style={{
                textAlign: "left",
                cursor: "pointer",
                borderColor: choice === m ? "var(--primary)" : "var(--border)",
                background: choice === m ? "var(--primary-soft)" : "var(--surface)",
              }}
            >
              <div style={{ fontWeight: 800, textTransform: "uppercase", fontSize: 14 }}>{m}</div>
              <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
                {m === "ediquity" ? "Modern clean CBT layout" : "Classic TCS iON exam split view"}
              </div>
            </button>
          ))}
        </div>

        <div style={{ display: "flex", gap: 10, marginTop: 18 }}>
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
