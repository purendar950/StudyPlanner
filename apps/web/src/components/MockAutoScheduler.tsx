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

type Props = { planId: string; onGenerated: (items: unknown[]) => void };

export function MockAutoScheduler({ planId, onGenerated }: Props) {
  const [exam, setExam] = useState("cgl");
  const [board, setBoard] = useState("ssc");
  const [mix, setMix] = useState<Record<MockKind, number>>({ full: 1, sectional: 0, chapter: 0, topic: 0 });
  const [startDate, setStartDate] = useState("2026-12-18");
  const [targetDate, setTargetDate] = useState("2026-12-31");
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
    setBusy(true);
    setMsg("");
    try {
      setOptions(await getMockOptions(exam, board));
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Failed to load mocks");
    } finally {
      setBusy(false);
    }
  };

  const showPreview = () => {
    const rows = generateMockSchedule({
      startDate,
      targetDate,
      daysOfWeek: days,
      mix,
      pool,
      existing: [],
      seed: `preview|${planId}`,
    });
    setPreview(rows.slice(0, 20).map((r) => ({ date: r.date, title: r.entry.title, kind: r.entry.kind })));
  };

  const generate = async () => {
    setBusy(true);
    setMsg("");
    try {
      const res = await generateMocks({
        planId,
        startDate,
        targetDate,
        daysOfWeek: days,
        mix,
        runMode: "cbt",
        interface: "ediquity",
        exam,
        board,
      });
      onGenerated(res.items);
      setMsg(`Scheduled ${res.items.length} mocks${res.skipped.length ? `, skipped ${res.skipped.length}` : ""}.`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Failed to generate schedule");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="sp-card rounded-2xl border p-5">
      <h2 className="mb-1 text-lg font-bold">Mock Auto-Scheduler</h2>
      <p className="mb-4 text-xs text-muted-foreground">Choose how many mocks to attempt each day, across four kinds.</p>

      <div className="mb-4 grid grid-cols-2 gap-3">
        <label className="text-xs">Exam
          <input className="mt-1 w-full rounded-lg border bg-background px-2 py-1.5" value={exam} onChange={(e) => setExam(e.target.value)} />
        </label>
        <label className="text-xs">Board
          <input className="mt-1 w-full rounded-lg border bg-background px-2 py-1.5" value={board} onChange={(e) => setBoard(e.target.value)} />
        </label>
      </div>

      <div className="mb-4 space-y-2">
        {KINDS.map((k) => (
          <div key={k} className="flex items-center gap-3 rounded-lg border px-3 py-2">
            <span className="flex-1 text-sm font-semibold">{LABELS[k]}</span>
            <span className="text-[11px] text-muted-foreground">{pool.filter((p) => p.kind === k).length} available</span>
            <button type="button" aria-label={`decrease ${k}`} className="rounded-md border px-2" onClick={() => setMix((m) => stepMix(m, k, -1))}>−</button>
            <span className="w-6 text-center text-sm font-bold">{mix[k]}</span>
            <button type="button" aria-label={`increase ${k}`} className="rounded-md border px-2" onClick={() => setMix((m) => stepMix(m, k, 1))}>+</button>
          </div>
        ))}
        <p className="text-right text-xs font-bold text-emerald-400">{dailyTotal(mix)} mocks / day</p>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3">
        <label className="text-xs">Start date
          <input type="date" className="mt-1 w-full rounded-lg border bg-background px-2 py-1.5" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </label>
        <label className="text-xs">Target exam date
          <input type="date" className="mt-1 w-full rounded-lg border bg-background px-2 py-1.5" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
        </label>
      </div>

      <div className="mb-4">
        <p className="mb-1 text-xs font-semibold">Days of week</p>
        <div className="flex flex-wrap gap-1">
          {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
            <button
              key={i}
              type="button"
              aria-label={`day ${i}`}
              className={`h-7 w-7 rounded-full border text-xs ${days.includes(i) ? "border-emerald-500 bg-emerald-500 text-white" : ""}`}
              onClick={() => setDays((cur) => (cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i]))}
            >{d}</button>
          ))}
        </div>
      </div>

      <div className="mb-4 flex gap-2">
        <button type="button" onClick={load} disabled={busy} className="sp-btn rounded-lg border px-3 py-2 text-xs">Load mocks</button>
        <button type="button" onClick={showPreview} disabled={!options} className="sp-btn rounded-lg border px-3 py-2 text-xs">Preview</button>
        <button type="button" onClick={generate} disabled={busy || !options} className="sp-btn rounded-lg bg-emerald-600 px-3 py-2 text-xs text-white">Generate schedule</button>
      </div>

      {preview.length > 0 && (
        <div className="mb-4 rounded-lg border p-3">
          <p className="mb-2 text-xs font-bold">Preview (first {preview.length})</p>
          <ul className="max-h-48 overflow-auto text-xs">
            {preview.map((r, i) => (
              <li key={i} className="flex justify-between gap-2 border-b py-1 last:border-0">
                <span>{r.date}</span><span className="truncate">{r.title}</span><span className="text-muted-foreground">{r.kind}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {msg && <p className="text-xs text-amber-400">{msg}</p>}
    </section>
  );
}
