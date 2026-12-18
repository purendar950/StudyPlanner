"use client";

import React, { useMemo, useState } from "react";
import { generateMockSchedule, type MockCatalogEntry, type MockKind } from "@/lib/mock-scheduler";
import { generateMocks, getMockOptions, type MockOptions } from "@/lib/planner-client";

export const KINDS: MockKind[] = ["full", "sectional", "chapter", "topic"];
const LABELS: Record<MockKind, string> = {
  full: "Full mocks",
  sectional: "Sectional mocks",
  chapter: "Chapter-wise",
  topic: "Topic-wise",
};

/** Pure: clamp a stepper value into 0..10. */
export function stepMix(mix: Record<MockKind, number>, kind: MockKind, delta: number): Record<MockKind, number> {
  return { ...mix, [kind]: Math.max(0, Math.min(10, (mix[kind] || 0) + delta)) };
}

/** Pure: total mocks per day. */
export function dailyTotal(mix: Record<MockKind, number>): number {
  return KINDS.reduce((n, k) => n + (mix[k] || 0), 0);
}

const inputStyle: React.CSSProperties = {
  width: "100%", padding: "9px 12px", borderRadius: 12,
  border: "1px solid var(--border)", background: "var(--surface-2)",
  color: "var(--text)", fontSize: 14, outline: "none",
};
const labelStyle: React.CSSProperties = { display: "block", fontSize: 12, fontWeight: 700, color: "var(--muted)", marginBottom: 6 };
const rowStyle: React.CSSProperties = {
  display: "flex", alignItems: "center", gap: 12, padding: "10px 12px",
  border: "1px solid var(--border)", borderRadius: 12, background: "var(--surface-2)",
};
const smallBtn: React.CSSProperties = {
  width: 30, height: 30, borderRadius: 9, border: "1px solid var(--border)",
  background: "var(--surface)", color: "var(--text)", cursor: "pointer", fontWeight: 800,
};

type Props = { planId: string; onGenerated: (items: unknown[]) => void };

export function MockAutoScheduler({ planId, onGenerated }: Props) {
  const [exam, setExam] = useState("cgl");
  const [board, setBoard] = useState("ssc");
  const [mix, setMix] = useState<Record<MockKind, number>>({ full: 1, sectional: 0, chapter: 0, topic: 0 });
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [targetDate, setTargetDate] = useState(() => {
    const d = new Date(); d.setMonth(d.getMonth() + 1); return d.toISOString().slice(0, 10);
  });
  const [days, setDays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [options, setOptions] = useState<MockOptions | null>(null);
  const [preview, setPreview] = useState<Array<{ date: string; title: string; kind: MockKind }>>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const pool = useMemo<MockCatalogEntry[]>(
    () => (options ? KINDS.flatMap((k) => options[k] || []) : []),
    [options],
  );

  const load = async () => {
    setBusy(true); setMsg("");
    try { setOptions(await getMockOptions(exam, board)); }
    catch (e) { setMsg(e instanceof Error ? e.message : "Failed to load mocks"); }
    finally { setBusy(false); }
  };

  const showPreview = () => {
    const rows = generateMockSchedule({
      startDate, targetDate, daysOfWeek: days, mix, pool, existing: [], seed: `preview|${planId}`,
    });
    setPreview(rows.slice(0, 20).map((r) => ({ date: r.date, title: r.entry.title, kind: r.entry.kind })));
  };

  const generate = async () => {
    setBusy(true); setMsg("");
    try {
      const res = await generateMocks({
        planId, startDate, targetDate, daysOfWeek: days, mix, runMode: "cbt", interface: "ediquity", exam, board,
      });
      onGenerated(res.items);
      setMsg(`Scheduled ${res.items.length} mocks${res.skipped.length ? `, skipped ${res.skipped.length}` : ""}.`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Failed to generate schedule");
    } finally { setBusy(false); }
  };

  return (
    <section className="sp-card" style={{ maxWidth: 720 }}>
      <h2 style={{ margin: "0 0 4px", fontSize: 20, fontWeight: 800 }}>Mock Auto-Scheduler</h2>
      <p style={{ margin: "0 0 20px", fontSize: 13, color: "var(--muted)" }}>
        Choose how many mocks to attempt each day, across four kinds.
      </p>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 18 }}>
        <label style={labelStyle}>Exam
          <input style={inputStyle} value={exam} onChange={(e) => setExam(e.target.value)} placeholder="e.g. cgl" />
        </label>
        <label style={labelStyle}>Board
          <input style={inputStyle} value={board} onChange={(e) => setBoard(e.target.value)} placeholder="e.g. ssc" />
        </label>
      </div>

      <div style={{ display: "grid", gap: 8, marginBottom: 12 }}>
        {KINDS.map((k) => (
          <div key={k} style={rowStyle}>
            <span style={{ flex: 1, fontWeight: 700, fontSize: 14 }}>{LABELS[k]}</span>
            <span style={{ fontSize: 11, color: "var(--muted)" }}>{pool.filter((p) => p.kind === k).length} available</span>
            <button type="button" aria-label={`decrease ${k}`} style={smallBtn}
              onClick={() => setMix((m) => stepMix(m, k, -1))}>−</button>
            <span style={{ width: 22, textAlign: "center", fontWeight: 800 }}>{mix[k]}</span>
            <button type="button" aria-label={`increase ${k}`} style={smallBtn}
              onClick={() => setMix((m) => stepMix(m, k, 1))}>+</button>
          </div>
        ))}
        <p style={{ textAlign: "right", fontSize: 13, fontWeight: 800, color: "var(--emerald)", margin: "4px 0 0" }}>
          {dailyTotal(mix)} mocks / day
        </p>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 18 }}>
        <label style={labelStyle}>Start date
          <input type="date" style={inputStyle} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </label>
        <label style={labelStyle}>Target exam date
          <input type="date" style={inputStyle} value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
        </label>
      </div>

      <div style={{ marginBottom: 18 }}>
        <p style={{ ...labelStyle, marginBottom: 8 }}>Days of week</p>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
            <button key={i} type="button" aria-label={`day ${i}`}
              style={{ ...smallBtn, borderRadius: 999, background: days.includes(i) ? "var(--emerald)" : "var(--surface)", color: days.includes(i) ? "#fff" : "var(--text)" }}
              onClick={() => setDays((cur) => (cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i]))}
            >{d}</button>
          ))}
        </div>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        <button type="button" className="sp-btn" onClick={load} disabled={busy}>Load mocks</button>
        <button type="button" className="sp-btn" onClick={showPreview} disabled={!options}>Preview</button>
        <button type="button" className="sp-btn sp-btn-emerald" onClick={generate} disabled={busy || !options}>
          Generate schedule
        </button>
      </div>

      {preview.length > 0 && (
        <div style={{ border: "1px solid var(--border)", borderRadius: 12, padding: 12, marginBottom: 12 }}>
          <p style={{ fontSize: 12, fontWeight: 800, margin: "0 0 8px" }}>Preview (first {preview.length})</p>
          <div style={{ maxHeight: 200, overflow: "auto", fontSize: 12 }}>
            {preview.map((r, i) => (
              <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "4px 0", borderBottom: "1px solid var(--border)" }}>
                <span>{r.date}</span><span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.title}</span>
                <span style={{ color: "var(--muted)" }}>{r.kind}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {msg && <p style={{ fontSize: 13, color: "var(--amber)" }}>{msg}</p>}
    </section>
  );
}
