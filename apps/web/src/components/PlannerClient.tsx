"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, apiJson } from "@/lib/api";
import { MockAutoScheduler } from "./MockAutoScheduler";

type MockKind = "full" | "chapter" | "topic" | "sectional";
type Task = {
  id: string; title: string; status: string; priority: string; exam: string;
  time: string; duration?: string; note?: string; date: string;
  mockKind?: string; score?: number | null; testUrl?: string;
};

const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const esc = (s: string) => s;
const same = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const fmt = (d: Date) => `${WD[(d.getDay() + 6) % 7]}, ${MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}th`;

const svg = {
  chevL: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide w-3.5 h-3.5"><path d="m15 18-6-6 6-6"/></svg>',
  chevR: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide w-3.5 h-3.5"><path d="m9 18 6-6-6-6"/></svg>',
  check: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" class="lucide w-3.5 h-3.5"><path d="M20 6 9 17l-5-5"/></svg>',
  clock: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="lucide w-3 h-3"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>',
  chart: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="lucide w-4 h-4 text-emerald-400"><path d="M3 3v16h18"/><path d="M18 17V9M13 17V5M8 17v-3"/></svg>',
};
const Ico = ({ d, c }: { d: keyof typeof svg; c?: string }) => <span dangerouslySetInnerHTML={{ __html: svg[d].replace('class="', `class="${c || ""} `) }} />;

const SB: Record<string, string> = {
  done: "inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  in_progress: "inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-amber-500/10 text-amber-400 border-amber-500/20",
  todo: "inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-muted text-muted-foreground border-border",
};
const PB: Record<string, string> = {
  high: "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border uppercase tracking-wide bg-red-500/10 text-red-400 border-red-500/20",
  medium: "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border uppercase tracking-wide bg-amber-500/10 text-amber-400 border-amber-500/20",
  low: "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border uppercase tracking-wide bg-blue-500/10 text-blue-400 border-blue-500/20",
};
const EX: Record<string, string> = {
  JEE: "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-blue-500/10 text-blue-400 border-blue-500/20",
  NEET: "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  UPSC: "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-purple-500/10 text-purple-400 border-purple-500/20",
  Coding: "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-purple-500/10 text-purple-400 border-purple-500/20",
  GATE: "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-orange-500/10 text-orange-400 border-orange-500/20",
};

export function PlannerClient() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [plans, setPlans] = useState<Array<{ id: string }>>([]);
  const [planId, setPlanId] = useState("");
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(new Date());
  const [view, setView] = useState<"day" | "week" | "month" | "year">("day");
  const [layout, setLayout] = useState<"list" | "table" | "board">("list");
  const [month, setMonth] = useState(new Date().getMonth());
  const [year, setYear] = useState(new Date().getFullYear());
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const p = await apiJson<Array<{ id: string }>>("/planner/plans");
      setPlans(p);
      const id = p[0]?.id || "";
      setPlanId(id);
      if (id) {
        const items = await apiJson<Task[]>(`/planner/items?planId=${encodeURIComponent(id)}`);
        setTasks(items);
      }
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Could not load plan");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const patch = async (id: string, data: Partial<Task>) => {
    setTasks((cur) => cur.map((t) => t.id === id ? { ...t, ...data } : t));
    try {
      await apiFetch(`/planner/items/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(data) });
    } catch { void load(); }
  };

  const onStatus = (t: Task) => {
    const next = t.status === "todo" ? "in_progress" : t.status === "in_progress" ? "done" : "todo";
    void patch(t.id, { status: next });
  };

  const dayTasks = (d: Date) => tasks.filter((t) => t.date && same(new Date(t.date), d));
  const todays = dayTasks(selected);
  const done = todays.filter((t) => t.status === "done").length;
  const rate = todays.length ? Math.round(done / todays.length * 100) : 0;

  const createPlan = async () => {
    try {
      const p = await apiJson<{ id: string }>("/planner/plans", {
        method: "POST", body: JSON.stringify({ title: "My Study Plan", exam: "cgl", board: "ssc" }),
      });
      setPlanId(p.id);
      setPlans((c) => [...c, p]);
      setMsg("Plan created. Add mocks or tasks to get started.");
    } catch (e) { setMsg(e instanceof Error ? e.message : "Could not create plan"); }
  };

  const calendar = (
    <div className="bg-card border border-border rounded-2xl p-4 sm:p-5 shadow-xl">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-bold text-foreground">{MONTHS[month]} {year}</h3>
        <div className="flex gap-0.5">
          <button aria-label="Previous month" className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground" onClick={() => {
            let m = month - 1, y = year; if (m < 0) { m = 11; y--; } setMonth(m); setYear(y);
          }}><Ico d="chevL" /></button>
          <button aria-label="Next month" className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground" onClick={() => {
            let m = month + 1, y = year; if (m > 11) { m = 0; y++; } setMonth(m); setYear(y);
          }}><Ico d="chevR" /></button>
        </div>
      </div>
      <div className="grid grid-cols-7 mb-1">{["M", "T", "W", "T", "F", "S", "S"].map((w, i) => <div key={i} className="text-[9px] text-center text-muted-foreground/60 font-semibold uppercase py-1">{w}</div>)}</div>
      <div className="grid grid-cols-7 gap-y-1">
        {[...Array((new Date(year, month, 1).getDay() + 6) % 7)].map((_, i) => <button key={`b${i}`} disabled className="relative aspect-square pointer-events-none" />)}
        {[...Array(new Date(year, month + 1, 0).getDate())].map((_, i) => {
          const d = i + 1, dt = new Date(year, month, d), sel = same(dt, selected);
          const has = tasks.some((t) => t.date && same(new Date(t.date), dt));
          return (
            <button key={d} onClick={() => { setSelected(dt); setMonth(dt.getMonth()); setYear(dt.getFullYear()); }}
              className={`relative aspect-square flex flex-col items-center justify-center rounded-xl text-xs transition-all cursor-pointer ${sel ? "bg-gradient-to-br from-emerald-500 to-emerald-600 text-white shadow-md shadow-emerald-500/30 font-bold scale-105" : has ? "text-emerald-400 hover:bg-muted" : "text-muted-foreground/40 hover:bg-muted"}`}>
              {d}{has && !sel && <span className="absolute bottom-0.5 w-1 h-1 rounded-full bg-emerald-400" />}
            </button>
          );
        })}
      </div>
    </div>
  );

  const progress = (
    <div className="bg-card border border-border rounded-2xl p-4 sm:p-5 shadow-xl">
      <div className="flex items-center gap-2 mb-4 text-foreground"><Ico d="chart" c="w-4 h-4 text-emerald-400" /><h3 className="text-xs font-bold uppercase tracking-wider">Today's Progress</h3></div>
      <div className="grid grid-cols-3 gap-2">
        {[[String(todays.length), "Total", "text-foreground"], [String(done), "Done", "text-emerald-400"], [`${rate}%`, "Rate", "text-blue-400"]].map(([v, l, c], i) => (
          <div key={i} className="bg-muted/50 rounded-xl p-3 text-center"><div className={`text-xl font-extrabold ${c}`}>{v}</div><div className="text-[10px] text-muted-foreground mt-0.5">{l}</div></div>
        ))}
      </div>
      <div className="mt-3 h-1.5 bg-muted rounded-full overflow-hidden"><div className="h-full bg-gradient-to-r from-emerald-500 to-emerald-400 rounded-full transition-all" style={{ width: `${rate}%` }} /></div>
      <p className="text-[11px] text-muted-foreground mt-2">{done} of {todays.length} tasks done today</p>
    </div>
  );

  const taskCard = (t: Task) => (
    <div key={t.id} className="group flex items-start gap-2.5 sm:gap-3 p-3.5 sm:p-4 rounded-2xl border transition-all bg-card border-border hover:border-emerald-500/30">
      <button aria-label="Change status"
        className={`mt-1 w-6 h-6 shrink-0 rounded-full flex items-center justify-center transition-transform hover:scale-110 ${t.status === "done" ? "bg-emerald-500 text-white shadow-md" : t.status === "in_progress" ? "border-2 border-dashed border-amber-400 text-amber-400" : "border-2 border-dashed border-border"}`}
        onClick={() => onStatus(t)}>
        {t.status === "done" ? <Ico d="check" /> : <span className={`w-2 h-2 rounded-full ${t.status === "in_progress" ? "bg-amber-400" : "bg-muted-foreground/40"}`} />}
      </button>
      <div className="flex-1 min-w-0 cursor-pointer" onClick={() => onStatus(t)}>
        <h3 className={`font-medium text-xs sm:text-sm leading-snug mb-1.5 ${t.status === "done" ? "line-through text-muted-foreground" : "text-foreground"}`}>{esc(t.title)}</h3>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={SB[t.status] || SB.todo}><span className={`w-1.5 h-1.5 rounded-full ${t.status === "done" ? "bg-emerald-400" : t.status === "in_progress" ? "bg-amber-400" : "bg-muted-foreground/50"}`} />{t.status === "in_progress" ? "In Progress" : t.status === "done" ? "Done" : "To Do"}</span>
          <span className={PB[t.priority] || PB.medium}>{t.priority}</span>
          <span className={EX[t.exam] || EX.JEE}>{t.exam}</span>
          {t.mockKind && t.mockKind !== "test" && <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-muted text-muted-foreground uppercase">{t.mockKind}</span>}
        </div>
        {t.note && <p className="text-[11px] text-muted-foreground mt-1.5">{esc(t.note)}</p>}
      </div>
      <div className="flex flex-col items-end gap-2 shrink-0">
        <button onClick={() => void patch(t.id, { title: "[deleted]" }).then(() => void load())} className="text-[10px] text-muted-foreground hover:text-red-400 opacity-0 group-hover:opacity-100">✕</button>
        <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground whitespace-nowrap"><Ico d="clock" />{t.time}</span>
      </div>
    </div>
  );

  const dayView = (
    <>
      <div className="flex items-center gap-3 mb-5">
        <div className="flex gap-1 bg-muted rounded-xl p-1">
          <button aria-label="Previous day" className="p-1.5 rounded-lg hover:bg-background text-muted-foreground" onClick={() => { const d = new Date(selected); d.setDate(d.getDate() - 1); setSelected(d); setMonth(d.getMonth()); setYear(d.getFullYear()); }}><Ico d="chevL" /></button>
          <button aria-label="Next day" className="p-1.5 rounded-lg hover:bg-background text-muted-foreground" onClick={() => { const d = new Date(selected); d.setDate(d.getDate() + 1); setSelected(d); setMonth(d.getMonth()); setYear(d.getFullYear()); }}><Ico d="chevR" /></button>
        </div>
        <div><h2 className="text-lg sm:text-xl font-extrabold text-foreground">{fmt(selected)}</h2>
          <p className="text-[11px] text-muted-foreground mt-0.5">{todays.length} tasks · {done} completed</p></div>
      </div>
      {todays.length ? <div className="space-y-2.5">{todays.map(taskCard)}</div>
        : <div className="bg-card border border-dashed border-border rounded-2xl p-8 text-center text-sm text-muted-foreground">No tasks scheduled for this day.</div>}
    </>
  );

  return (
    <div className="planner-root sp-container">
      <h1 className="text-2xl font-extrabold mb-1">Study Planner</h1>
      <p className="text-sm text-muted-foreground mb-6">Plan your full, sectional, chapter-wise and topic-wise mocks.</p>
      {msg && <p className="text-sm text-amber-400 mb-4">{msg}</p>}
      <div className="w-full max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-6 items-start">
        <aside className="space-y-4 order-2 lg:order-1 lg:sticky lg:top-4">
          {calendar}{progress}
          <div className="bg-card border border-border rounded-2xl p-4 sm:p-5 shadow-xl">
            <h3 className="text-sm font-bold mb-3">Mock Scheduler</h3>
            {planId ? <MockAutoScheduler planId={planId} onGenerated={() => void load()} /> : (
              <button className="sp-btn sp-btn-emerald w-full" onClick={() => void createPlan()}>Create my first plan</button>
            )}
          </div>
        </aside>
        <section className="space-y-4 order-1 lg:order-2 min-w-0">
          <div className="bg-card border border-border rounded-2xl p-2.5 shadow-xl flex flex-wrap items-center gap-2">
            <div className="flex bg-muted rounded-xl p-1">
              {(["day", "week", "month", "year"] as const).map((v) => (
                <button key={v} onClick={() => setView(v)} className={`px-4 py-1.5 text-xs font-medium rounded-lg capitalize ${view === v ? "bg-emerald-500 text-white shadow font-bold" : "text-muted-foreground"}`}>{v}</button>
              ))}
            </div>
            {view === "day" && <div className="flex bg-muted rounded-xl p-1 ml-auto">
              {(["list", "table", "board"] as const).map((v) => (
                <button key={v} onClick={() => setLayout(v)} className={`px-3 py-1.5 text-xs rounded-lg ${layout === v ? "bg-background text-foreground shadow" : "text-muted-foreground"}`}>{v}</button>
              ))}
            </div>}
          </div>
          <div className="bg-card/40 border border-border rounded-2xl p-4 sm:p-5 shadow-xl">
            {view === "day" && (loading ? <p className="text-sm text-muted-foreground">Loading…</p> : dayView)}
            {view !== "day" && <p className="text-sm text-muted-foreground">{view[0].toUpperCase() + view.slice(1)} view — {tasks.length} scheduled mocks/tasks. Open Day view to manage them.</p>}
          </div>
        </section>
      </div>
    </div>
  );
}
