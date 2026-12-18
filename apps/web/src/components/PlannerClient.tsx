"use client";

import React, { useCallback, useEffect, useState } from "react";
import { apiFetch, apiJson } from "@/lib/api";
import { MockAutoScheduler } from "./MockAutoScheduler";

type Task = {
  id: string; title: string; status: string; priority: string; exam: string;
  time: string; note?: string; date: string; mockKind?: string;
};

const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const same = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const fmt = (d: Date) => `${WD[(d.getDay() + 6) % 7]}, ${MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}${[1, 21, 31].includes(d.getDate()) ? "st" : [2, 22].includes(d.getDate()) ? "nd" : [3, 23].includes(d.getDate()) ? "rd" : "th"}`;

const lucide = (name: string, cls: string) => {
  const paths: Record<string, string> = {
    chevronLeft: '<path d="m15 18-6-6 6-6"/>', chevronRight: '<path d="m9 18 6-6-6-6"/>',
    check: '<path d="M20 6 9 17l-5-5"/>', plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
    book: '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
    chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9M13 17V5M8 17v-3"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    board: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 7h4v10H7zM15 7h2v6h-2z"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    play: '<path d="m5 3 14 9-14 9V3z"/>', lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-${name} ${cls}" aria-hidden="true">${paths[name] || ""}</svg>`;
};
const Ico = ({ n, c }: { n: string; c?: string }) => <span dangerouslySetInnerHTML={{ __html: lucide(n, c || "w-4 h-4") }} />;

const SB: Record<string, string> = {
  done: "inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  in_progress: "inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-amber-500/10 text-amber-400 border-amber-500/20",
  todo: "inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-muted text-muted-foreground border-border",
};

export function PlannerClient() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [planId, setPlanId] = useState("");
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(new Date());
  const [month, setMonth] = useState(new Date().getMonth());
  const [year, setYear] = useState(new Date().getFullYear());
  const [view, setView] = useState<"day" | "week" | "month" | "year">("day");
  const [layout, setLayout] = useState<"list" | "table" | "board">("list");
  const [courseSync, setCourseSync] = useState(false);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const plans = await apiJson<Array<{ id: string }>>("/planner/plans");
      const id = plans[0]?.id || "";
      setPlanId(id);
      if (id) setTasks(await apiJson<Task[]>(`/planner/items?planId=${encodeURIComponent(id)}`));
    } catch { /* keep the demo-empty state */ }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const patch = async (id: string, data: Partial<Task>) => {
    setTasks((cur) => cur.map((t) => t.id === id ? { ...t, ...data } : t));
    try { await apiFetch(`/planner/items/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(data) }); }
    catch { void load(); }
  };
  const onStatus = (t: Task) => void patch(t.id, { status: t.status === "todo" ? "in_progress" : t.status === "in_progress" ? "done" : "todo" });

  const dayTasks = (d: Date) => tasks.filter((t) => t.date && same(new Date(t.date), d));
  const todays = dayTasks(selected);
  const done = todays.filter((t) => t.status === "done").length;
  const rate = todays.length ? Math.round(done / todays.length * 100) : 0;

  const createPlan = async () => {
    try {
      const p = await apiJson<{ id: string }>("/planner/plans", { method: "POST", body: JSON.stringify({ title: "My Study Plan", exam: "cgl", board: "ssc" }) });
      setPlanId(p.id); setMsg(""); void load();
    } catch (e) { setMsg(e instanceof Error ? e.message : "Could not create plan"); }
  };

  const calDays = [...Array(new Date(year, month + 1, 0).getDate())].map((_, i) => i + 1);
  const leading = (new Date(year, month, 1).getDay() + 6) % 7;

  return (
    <div className="planner-root dark min-h-screen bg-background text-foreground pt-20 md:pt-24 pb-12">
      {msg && <p className="text-center text-sm text-amber-400 py-2">{msg}</p>}
      <div className="w-full max-w-7xl mx-auto px-4 md:px-6 pb-6 grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-6 items-start">
        {/* left rail */}
        <div className="space-y-4 order-2 lg:order-1 lg:sticky lg:top-28">
          <div className="bg-card border border-border rounded-2xl p-4 sm:p-5 shadow-xl">
            <div className="flex items-center justify-between mb-1">
              <div><h3 className="text-sm font-bold text-foreground">{MONTHS[month]} {year}</h3><p className="text-[11px] text-muted-foreground">Select date to view schedule</p></div>
              <div className="flex items-center gap-0.5 bg-muted rounded-xl p-1">
                <button aria-label="Previous month" className="p-1.5 rounded-lg hover:bg-background text-muted-foreground" onClick={() => { let m = month - 1, y = year; if (m < 0) { m = 11; y--; } setMonth(m); setYear(y); }}><Ico n="chevronLeft" c="w-3.5 h-3.5" /></button>
                <button className="px-2 py-1 text-[11px] font-semibold text-muted-foreground hover:text-foreground" onClick={() => { const d = new Date(); setSelected(d); setMonth(d.getMonth()); setYear(d.getFullYear()); }}>Today</button>
                <button aria-label="Next month" className="p-1.5 rounded-lg hover:bg-background text-muted-foreground" onClick={() => { let m = month + 1, y = year; if (m > 11) { m = 0; y++; } setMonth(m); setYear(y); }}><Ico n="chevronRight" c="w-3.5 h-3.5" /></button>
              </div>
            </div>
            <div className="grid grid-cols-7 mb-1">{[["Su","Mo","Tu","We","Th","Fr","Sa"]].flat().map((w, i) => <div key={i} className="text-[9px] text-center text-muted-foreground/60 font-semibold uppercase py-1">{w}</div>)}</div>
            <div className="grid grid-cols-7 gap-y-1">
              {[...Array((new Date(year, month, 1).getDay() + 7) % 7)].map((_, i) => <span key={`p${i}`} className="text-center text-xs text-muted-foreground/25 py-2">{new Date(year, month, 1 - ((new Date(year, month, 1).getDay() + 7) % 7) + i).getDate()}</span>)}
              {calDays.map((d) => {
                const dt = new Date(year, month, d), sel = same(dt, selected);
                const has = tasks.some((t) => t.date && same(new Date(t.date), dt));
                return <button key={d} onClick={() => { setSelected(dt); setMonth(dt.getMonth()); setYear(dt.getFullYear()); }}
                  className={`relative aspect-square flex flex-col items-center justify-center text-xs transition-all rounded-xl cursor-pointer ${sel ? "bg-emerald-500 text-white font-bold shadow-md" : has ? "text-emerald-400 hover:bg-muted" : "text-muted-foreground/40 hover:bg-muted"}`}>{d}
                  {has && !sel && <span className="absolute bottom-0.5 w-1 h-1 rounded-full bg-emerald-400" />}</button>;
              })}
            </div>
          </div>

          <div className="bg-card border border-border rounded-2xl p-4 shadow-xl">
            <div className="flex items-center gap-2"><span className="w-8 h-8 rounded-xl bg-purple-500/15 flex items-center justify-center text-purple-400"><Ico n="refresh" c="w-4 h-4" /></span>
              <div className="flex-1 min-w-0"><h3 className="text-sm font-bold text-foreground">Daily Routines</h3><p className="text-[11px] text-muted-foreground">Auto-added to your plan each day</p></div>
              <button className="text-[11px] font-bold text-purple-400 bg-purple-500/15 px-2.5 py-1.5 rounded-lg">+ New</button></div>
            <div className="mt-4 text-center py-4"><span className="inline-flex w-10 h-10 rounded-xl bg-muted items-center justify-center text-muted-foreground"><Ico n="clock" c="w-5 h-5" /></span>
              <p className="text-sm font-semibold mt-2">No routines yet</p><p className="text-[11px] text-muted-foreground mt-1">Create a routine and it will auto-appear in your daily plan!</p></div>
          </div>

          <div className="bg-card border border-border rounded-2xl p-4 shadow-xl flex items-center gap-3">
            <span className="w-9 h-9 rounded-xl bg-muted flex items-center justify-center text-muted-foreground"><Ico n="book" c="w-4 h-4" /></span>
            <div className="flex-1 min-w-0"><h3 className="text-sm font-bold text-foreground">Course Schedule</h3><p className="text-[11px] text-muted-foreground truncate">Sync videos from enrolled courses</p></div>
            <button role="switch" aria-checked={courseSync} onClick={() => setCourseSync(!courseSync)} className={`relative w-11 h-6 rounded-full transition-colors ${courseSync ? "bg-emerald-500" : "bg-muted border border-border"}`}>
              <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${courseSync ? "left-5" : "left-0.5"}`} /></button>
          </div>

          <div className="bg-card border border-border rounded-2xl p-4 sm:p-5 shadow-xl">
            <h3 className="text-sm font-bold mb-3">Mock Scheduler</h3>
            {planId ? <MockAutoScheduler planId={planId} onGenerated={() => void load()} /> : (
              <button className="w-full py-2.5 rounded-xl bg-emerald-500 text-white text-sm font-bold" onClick={() => void createPlan()}>Create my first plan</button>
            )}
          </div>
        </div>

        {/* main */}
        <div className="space-y-4 order-1 lg:order-2 min-w-0">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="flex gap-1 bg-card border border-border rounded-xl p-1">
                <button aria-label="Previous day" className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground" onClick={() => { const d = new Date(selected); d.setDate(d.getDate() - 1); setSelected(d); setMonth(d.getMonth()); setYear(d.getFullYear()); }}><Ico n="chevronLeft" c="w-4 h-4" /></button>
                <button aria-label="Next day" className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground" onClick={() => { const d = new Date(selected); d.setDate(d.getDate() + 1); setSelected(d); setMonth(d.getMonth()); setYear(d.getFullYear()); }}><Ico n="chevronRight" c="w-4 h-4" /></button>
              </div>
              <div><h1 className="text-xl sm:text-2xl font-extrabold text-foreground">{fmt(selected)}</h1>
                <p className="text-[11px] text-muted-foreground mt-0.5">{todays.length} tasks · {done} completed · <span className="text-emerald-400">Saved</span></p></div>
            </div>
            <button className="cp-button cp-primary text-xs gap-1.5"><Ico n="plus" c="w-3.5 h-3.5" /> Add Task <span className="text-[9px] opacity-70 border rounded px-1">N</span></button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex bg-card border border-border rounded-xl p-1">
              {(["day", "week", "month", "year"] as const).map((v) => <button key={v} onClick={() => setView(v)} className={`px-5 py-1.5 text-xs font-semibold rounded-lg capitalize ${view === v ? "bg-background shadow text-foreground" : "text-muted-foreground hover:text-foreground"}`}>{v}</button>)}
            </div>
            <div className="flex bg-card border border-border rounded-xl p-1">
              {(["list", "table", "board"] as const).map((v) => <button key={v} onClick={() => setLayout(v)} className={`p-1.5 rounded-lg ${layout === v ? "bg-muted text-foreground" : "text-muted-foreground"}`}><Ico n={v === "list" ? "list" : v === "table" ? "board" : "calendar"} c="w-3.5 h-3.5" /></button>)}
            </div>
            <button className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-400 border border-emerald-500/30 rounded-xl px-3 py-1.5"><Ico n="play" c="w-3.5 h-3.5" /> Guide</button>
          </div>

          <div className="bg-card border border-border rounded-2xl px-4 py-3 flex items-center gap-3">
            <Ico n="chart" c="w-4 h-4 text-emerald-400" /><span className="text-xs font-bold">Progress Overview <span className="text-muted-foreground font-normal">({done}/{todays.length})</span></span>
            <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden ml-3"><div className="h-full bg-emerald-500 rounded-full" style={{ width: `${rate}%` }} /></div>
            <span className="text-xs font-bold text-emerald-400">{rate}%</span>
          </div>

          <div className="bg-card border border-border rounded-2xl overflow-hidden">
            <div className="flex items-center gap-2 px-4 py-3"><Ico n="calendar" c="w-4 h-4 text-emerald-400" /><span className="text-sm font-bold">Scheduled Course Videos</span><span className="ml-auto text-muted-foreground">⌃</span></div>
          </div>

          <div className="border border-dashed border-border rounded-2xl min-h-[360px] flex flex-col items-center justify-center p-8 text-center">
            {todays.length ? <div className="w-full space-y-2.5 text-left">{todays.map((t) => (
              <div key={t.id} className="group flex items-start gap-3 p-3.5 rounded-2xl border bg-card border-border">
                <button aria-label="Change status" onClick={() => onStatus(t)} className={`mt-1 w-6 h-6 shrink-0 rounded-full flex items-center justify-center ${t.status === "done" ? "bg-emerald-500 text-white" : t.status === "in_progress" ? "border-2 border-dashed border-amber-400" : "border-2 border-dashed border-border"}`}>
                  {t.status === "done" ? <Ico n="check" c="w-3.5 h-3.5" /> : <span className="w-2 h-2 rounded-full bg-muted-foreground/40" />}</button>
                <div className="flex-1 min-w-0"><h3 className={`text-sm font-medium ${t.status === "done" ? "line-through text-muted-foreground" : "text-foreground"}`}>{t.title}</h3>
                  <div className="flex flex-wrap gap-1.5 mt-1"><span className={SB[t.status] || SB.todo}>{t.status === "in_progress" ? "In Progress" : t.status === "done" ? "Done" : "To Do"}</span><span className="text-[10px] px-1.5 py-0.5 rounded-full border bg-red-500/10 text-red-400 border-red-500/20 uppercase">{t.priority}</span><span className="text-[10px] px-1.5 py-0.5 rounded-full border bg-blue-500/10 text-blue-400 border-blue-500/20">{t.exam}</span></div>
                  {t.note && <p className="text-[11px] text-muted-foreground mt-1">{t.note}</p>}</div>
                <span className="text-[11px] text-muted-foreground whitespace-nowrap inline-flex items-center gap-1"><Ico n="clock" c="w-3 h-3" />{t.time}</span>
              </div>
            ))}</div> : (
              <>
                <span className="inline-flex w-14 h-14 rounded-2xl bg-emerald-500/10 text-emerald-400 items-center justify-center"><Ico n="plus" c="w-7 h-7" /></span>
                <h2 className="text-lg font-extrabold mt-4">Plan your day with intention</h2>
                <p className="text-xs text-muted-foreground mt-1 max-w-md">Add your high-priority study sessions or let AI structure a productive day for you.</p>
                <div className="flex items-center gap-3 mt-5"><button onClick={() => void createPlan()} className="cp-button cp-primary text-xs gap-1.5"><Ico n="plus" c="w-3.5 h-3.5" /> Add First Task</button><span className="text-[11px] text-muted-foreground border border-border rounded-lg px-2 py-1.5">Shortcut: N</span></div>
              </>
            )}
          </div>

          <div className="bg-emerald-500/5 border border-emerald-500/20 rounded-2xl px-4 py-3 flex items-center gap-2 text-xs text-emerald-400">
            <Ico n="lock" c="w-4 h-4" /> Your plan is private to your account and synced across devices.
          </div>
        </div>
      </div>
    </div>
  );
}
