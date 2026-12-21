"use client";

import React, { useState } from "react";
import { type MockKind } from "@/lib/mock-scheduler";
import {
  PLANNER_EXAM_CHOICES,
  generateMocks,
  getMockOptions,
  previewMocks,
  type MockOptions,
} from "@/lib/planner-client";
import { MockBrowserModal } from "./MockBrowserModal";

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

/* Demo (AI Generator card) field + button classes, all present in the scoped SyncStudy CSS. */
const INPUT_XS =
  "w-full bg-muted border border-border rounded-xl px-2 py-2 text-xs text-foreground focus:outline-none focus:border-emerald-500/50 transition-colors";
const LABEL = "text-xs font-medium text-muted-foreground block mb-1.5";
const SECONDARY =
  "w-full bg-muted hover:bg-muted/70 text-foreground text-xs font-bold rounded-xl py-2.5 transition-colors";
const STEP_BTN =
  "w-6 h-6 rounded-lg border border-border bg-card text-foreground font-extrabold leading-none transition-colors hover:border-emerald-500/40";

type Props = {
  planId: string;
  defaultExam?: string;
  defaultBoard?: string;
  selectedDate?: string;
  existingTasks?: Array<{ quizId?: string; section?: string; title?: string }>;
  onGenerated: (items: unknown[]) => void;
};

export function MockAutoScheduler({
  planId,
  defaultExam = "cgl",
  defaultBoard = "ssc",
  selectedDate,
  existingTasks = [],
  onGenerated,
}: Props) {
  const [exam, setExam] = useState(defaultExam || "cgl");
  const [board, setBoard] = useState(defaultBoard || "ssc");
  const [mix, setMix] = useState<Record<MockKind, number>>({ full: 1, sectional: 0, chapter: 0, topic: 0 });
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [targetDate, setTargetDate] = useState(() => {
    const d = new Date();
    d.setMonth(d.getMonth() + 1);
    return d.toISOString().slice(0, 10);
  });
  const [days, setDays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [options, setOptions] = useState<MockOptions | null>(null);
  const [preview, setPreview] = useState<Array<{ date: string; title: string; kind: MockKind }>>([]);
  const [previewTotal, setPreviewTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [msgOk, setMsgOk] = useState(false);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [browserKind, setBrowserKind] = useState<MockKind>("full");

  React.useEffect(() => {
    if (defaultExam) setExam(defaultExam);
  }, [defaultExam]);

  React.useEffect(() => {
    if (defaultBoard) setBoard(defaultBoard);
  }, [defaultBoard]);

  const openBrowser = (k: MockKind) => {
    setBrowserKind(k);
    setBrowserOpen(true);
  };

  const load = async () => {
    setBusy(true);
    setMsg("");
    try {
      setOptions(await getMockOptions(exam, board));
    } catch (e) {
      setMsgOk(false);
      setMsg(e instanceof Error ? e.message : "Failed to load mocks");
    } finally {
      setBusy(false);
    }
  };

  const showPreview = async () => {
    setBusy(true);
    setMsg("");
    try {
      const res = await previewMocks({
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
      setPreviewTotal(res.items.length);
      setPreview(res.items.slice(0, 50).map((r) => ({ date: r.date, title: r.title, kind: r.kind as MockKind })));
      if (!res.items.length) {
        setMsgOk(false);
        setMsg("Nothing left to schedule for this range (already scheduled or pool exhausted).");
      }
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Failed to build preview");
    } finally {
      setBusy(false);
    }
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
      setMsgOk(true);
      setMsg(`Scheduled ${res.items.length} mocks${res.skipped.length ? `, skipped ${res.skipped.length}` : ""}.`);
    } catch (e) {
      setMsgOk(false);
      setMsg(e instanceof Error ? e.message : "Failed to generate schedule");
    } finally {
      setBusy(false);
    }
  };

  const examValue = `${exam}:${board}`;
  const hasKnownExam = PLANNER_EXAM_CHOICES.some((c) => `${c.exam}:${c.board}` === examValue);

  return (
    <div className="bg-card border border-border rounded-2xl p-4 sm:p-5 shadow-xl">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2 text-foreground">
          <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-sparkles w-4 h-4 text-emerald-500" aria-hidden="true">
            <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />
          </svg>
          <h3 className="text-sm font-bold">Mock Scheduler</h3>
        </div>
        <button
          type="button"
          onClick={() => openBrowser("full")}
          className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/25 transition-colors"
        >
          Browse
        </button>
      </div>

      <div>
        <label className={LABEL}>Exam</label>
        <select
          className={INPUT_XS}
          value={examValue}
          onChange={(e) => {
            const [ex, bd] = e.target.value.split(":");
            if (ex && bd) {
              setExam(ex);
              setBoard(bd);
              setOptions(null);
            }
          }}
        >
          {!hasKnownExam && (
            <option value={examValue}>{exam.toUpperCase()} ({board})</option>
          )}
          {PLANNER_EXAM_CHOICES.map((c) => (
            <option key={`${c.exam}:${c.board}`} value={`${c.exam}:${c.board}`}>
              {c.label}
            </option>
          ))}
        </select>
      </div>

      <label className={`${LABEL} mt-3`}>Mocks per day</label>
      <div className="space-y-2">
        {KINDS.map((k) => (
          <div key={k} className="flex items-center gap-1.5 bg-muted/50 border border-border rounded-xl px-2.5 py-2">
            <span className="flex-1 text-xs font-semibold text-foreground truncate">{LABELS[k]}</span>
            <button
              type="button"
              onClick={() => openBrowser(k)}
              title={`Browse and pick ${LABELS[k].toLowerCase()}`}
              className="text-[10px] font-bold px-1.5 py-0.5 rounded-md border border-border bg-card text-emerald-400 hover:border-emerald-500/40 transition-colors shrink-0"
            >
              Pick
            </button>
            <button type="button" aria-label={`decrease ${k}`} className={STEP_BTN} onClick={() => setMix((m) => stepMix(m, k, -1))}>−</button>
            <span className="w-4 text-center text-xs font-extrabold text-foreground">{mix[k]}</span>
            <button type="button" aria-label={`increase ${k}`} className={STEP_BTN} onClick={() => setMix((m) => stepMix(m, k, 1))}>+</button>
          </div>
        ))}
      </div>
      <p className="text-right text-[11px] font-semibold text-emerald-400 mt-2 mb-3">{dailyTotal(mix)} mocks / day</p>

      <div className="grid grid-cols-2 gap-2 mb-3">
        <div>
          <label className={LABEL}>Start date</label>
          <input type="date" className={INPUT_XS} value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </div>
        <div>
          <label className={LABEL}>Target exam date</label>
          <input type="date" className={INPUT_XS} value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
        </div>
      </div>

      <label className={LABEL}>Days of week</label>
      <div className="flex gap-1 flex-wrap mb-3">
        {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
          <button
            key={i}
            type="button"
            aria-label={`day ${i}`}
            onClick={() => setDays((cur) => (cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i]))}
            className={`w-7 h-7 rounded-full text-[11px] font-bold border transition-colors ${days.includes(i) ? "bg-emerald-500 text-white border-emerald-500" : "bg-muted text-muted-foreground border-border"}`}
          >
            {d}
          </button>
        ))}
      </div>

      <div className="space-y-2">
        <button type="button" className={SECONDARY} onClick={() => openBrowser("full")} disabled={busy}>
          Browse &amp; Pick Mocks
        </button>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={SECONDARY} onClick={() => void showPreview()} disabled={busy}>Preview</button>
          <button type="button" className="cp-button cp-primary w-full" onClick={() => void generate()} disabled={busy}>
            Generate schedule
          </button>
        </div>
        <button type="button" className="w-full text-[10.5px] font-semibold text-muted-foreground hover:text-foreground py-1" onClick={() => void load()} disabled={busy}>
          {options ? "Reload mocks" : "Load mocks"}
        </button>
      </div>

      {preview.length > 0 && (
        <div className="mt-3 border border-border rounded-xl p-3">
          <p className="text-[11px] font-bold text-foreground mb-2">
            Preview ({previewTotal > preview.length ? `first ${preview.length} of ${previewTotal}` : preview.length})
          </p>
          <div className="max-h-[280px] overflow-auto text-[11px]">
            {preview.map((r, i) => (
              <div key={i} className="flex justify-between gap-2 py-1 border-b border-border last:border-0">
                <span className="text-muted-foreground whitespace-nowrap">{r.date}</span>
                <span className="text-foreground truncate">{r.title}</span>
                <span className="text-muted-foreground">{r.kind}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {msg && <p className={`mt-2 text-[11px] text-center ${msgOk ? "text-emerald-400" : "text-amber-400"}`}>{msg}</p>}

      <MockBrowserModal
        open={browserOpen}
        onClose={() => setBrowserOpen(false)}
        planId={planId}
        initialExam={exam}
        initialBoard={board}
        initialKind={browserKind}
        initialStartDate={selectedDate || startDate}
        cachedOptions={options}
        existingTasks={existingTasks}
        onAdded={(count) => {
          onGenerated([]);
          setMsgOk(true);
          setMsg(`Added ${count} selected mock${count === 1 ? "" : "s"} to planner.`);
        }}
      />
    </div>
  );
}
