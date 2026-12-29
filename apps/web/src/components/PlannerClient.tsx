"use client";

import { PageSkeleton } from "@/components/PageSkeleton";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { apiFetch, apiJson } from "@/lib/api";
import { importCourse } from "@/lib/courses-client";
import { resolveTargetExamProfile } from "@/lib/exam-personalization";
import { createPlan, rescheduleOverdue } from "@/lib/planner-client";
import { getLocalProfile } from "@/lib/supabase";
import { subscribeThemeChange } from "@/lib/theme";
import { MockAutoScheduler } from "./MockAutoScheduler";

type View = "day" | "week" | "month" | "year";
type Layout = "list" | "table" | "board";
type Status = "todo" | "progress" | "done";
type Priority = "high" | "medium" | "low";

interface Task {
  id: string;
  title: string;
  status: Status;
  priority: Priority;
  exam: string;
  time: string;
  dur: string;
  note: string;
  date: string;
  testUrl: string;
  mockKind: string;
  source: string;
  quizId: string;
  attemptScore: number | null;
  attemptAtNo: number | null;
  latestScore: number | null;
  completionSource: string;
  completedAt: string;
  plannedDate: string;
}

interface ApiItem {
  id: string;
  title?: string;
  date?: string;
  scheduled_date?: string;
  status?: string;
  priority?: string;
  exam?: string;
  time?: string;
  duration?: string;
  notes?: string;
  note?: string;
  test_url?: string;
  testUrl?: string;
  mock_kind?: string;
  mockKind?: string;
  source?: string;
  quiz_id?: string;
  attempt_score?: number | string | null;
  attempt_at_no?: number | null;
  latest_attempt_score?: number | string | null;
  completion_source?: string | null;
  completed_at?: string | null;
}

interface PlanRow {
  id: string;
  title?: string;
  exam?: string;
  board?: string;
}

const API_STATUS: Record<Status, string> = { todo: "todo", progress: "in_progress", done: "done" };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const pad2 = (n: number) => String(n).padStart(2, "0");
/** Infer the plan's exam/board from the topics the user typed. */
function inferExamBoard(text: string): { exam: string; board: string } {
  const t = text.toLowerCase();
  if (/\bgroup\s*-?\s*d\b/.test(t)) return { exam: "group-d", board: "railway" };
  if (/\bntpc\b/.test(t)) return { exam: "ntpcg", board: "railway" };
  if (/\balp\b/.test(t)) return { exam: "alp", board: "railway" };
  if (/\btechnician\b/.test(t)) return { exam: "rrb-technician-gr3", board: "railway" };
  if (/\bje\b|junior engineer/.test(t)) return { exam: "rrb-je", board: "railway" };
  if (/\brrb\b|railway/.test(t)) return { exam: "group-d", board: "railway" };
  if (/\bchsl\b/.test(t)) return { exam: "chsl", board: "ssc" };
  if (/\bmts\b/.test(t)) return { exam: "mts", board: "ssc" };
  if (/\bsteno|stenographer\b/.test(t)) return { exam: "steno", board: "ssc" };
  return { exam: "cgl", board: "ssc" };
}

const EXAM_DISPLAY_LABELS: Record<string, string> = {
  "group-d": "Group D", ntpc: "NTPC", ntpcg: "NTPC", "ntpc-ug": "NTPC UG", alp: "ALP",
  "rrb-je": "RRB JE", "rrb-technician-gr1": "Tech Gr I", "rrb-technician-gr3": "Technician",
  "rrb-section-controller": "RRB", chsl: "CHSL", mts: "MTS", steno: "Steno", cpo: "CPO",
  cgl: "CGL", gd: "GD", "selection-post": "SSC Phase", "delhi-police": "Delhi Police",
  "dp-head-constable": "DP Head Constable", cop: "UP Police COP",
};

/** Short exam label shown on a task chip. */
function taskExamLabel(topic: string, planExam: string): string {
  const t = topic.toLowerCase();
  if (/\bjee\b/.test(t)) return "JEE";
  if (/\bneet\b/.test(t)) return "NEET";
  if (/\bupsc\b/.test(t)) return "UPSC";
  if (/\bgate\b/.test(t)) return "GATE";
  if (/\bcoding\b|\bpython\b|\bjava\b|\bdsa\b/.test(t)) return "Coding";
  return EXAM_DISPLAY_LABELS[planExam] || "General";
}

function parseOptScore(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function fmtScore(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, "");
}

function analysisUrl(testUrl: string): string {
  if (!testUrl) return "";
  if (/[?&]view=analysis\b/.test(testUrl)) return testUrl;
  return `${testUrl}${testUrl.includes("?") ? "&" : "?"}view=analysis`;
}

const toYMD = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
function parseYMD(s?: string): Date | null {
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const fmtDate = (d: Date) =>
  `${WD[(d.getDay() + 6) % 7]}, ${MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}${[1, 21, 31].includes(d.getDate()) ? "st" : [2, 22].includes(d.getDate()) ? "nd" : [3, 23].includes(d.getDate()) ? "rd" : "th"}`;

const toTask = (r: ApiItem): Task => ({
  id: String(r.id),
  title: r.title || "Mock",
  status: r.status === "done" ? "done" : r.status === "in_progress" || r.status === "progress" ? "progress" : "todo",
  priority: r.priority === "high" || r.priority === "low" ? r.priority : "medium",
  exam: r.exam || "General",
  time: r.time || "Anytime",
  dur: r.duration || "60m",
  note: r.notes || r.note || "",
  date: (r.date || r.scheduled_date || "").slice(0, 10),
  testUrl: r.test_url || r.testUrl || "",
  mockKind: r.mock_kind || r.mockKind || "",
  source: r.source || "",
  quizId: r.quiz_id || "",
  attemptScore: parseOptScore(r.attempt_score),
  attemptAtNo: r.attempt_at_no ? Number(r.attempt_at_no) : null,
  latestScore: parseOptScore(r.latest_attempt_score),
  completionSource: r.completion_source || "",
  completedAt: r.completed_at || "",
  plannedDate: (r.date || r.scheduled_date || "").slice(0, 10),
});

/** A task finished early is shown, and counted, on the day it was done. */
const onDoneDay = (t: Task): Task => {
  const done = t.status === "done" && t.completedAt ? toYMD(new Date(t.completedAt)) : "";
  return { ...t, date: done && done < t.plannedDate ? done : t.plannedDate };
};

type Move = { id: string; from: string; to: string };

/** Compute real consecutive daily study streak ending today (or yesterday if today isn't done yet). */
function computeDailyStreak(tasks: Task[], today: Date): number {
  const doneDates = new Set<string>();
  for (const t of tasks) {
    if (t.status === "done" && t.date) doneDates.add(t.date.slice(0, 10));
  }
  if (!doneDates.size) return 0;
  const cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (!doneDates.has(toYMD(cursor))) {
    cursor.setDate(cursor.getDate() - 1);
    if (!doneDates.has(toYMD(cursor))) return 0;
  }
  let streak = 0;
  while (doneDates.has(toYMD(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

/** Build a real calendar-aligned array of days for the given year. */
function buildYearHeatmapCells(year: number, tasks: Task[]): Array<{ ymd: string; done: number; total: number; inYear: boolean }> {
  const byDay = new Map<string, { done: number; total: number }>();
  for (const t of tasks) {
    if (!t.date) continue;
    const k = t.date.slice(0, 10);
    const cur = byDay.get(k) || { done: 0, total: 0 };
    cur.total += 1;
    if (t.status === "done") cur.done += 1;
    byDay.set(k, cur);
  }
  const jan1 = new Date(year, 0, 1);
  const startOffset = (jan1.getDay() + 6) % 7; // Mon=0..Sun=6
  const dec31 = new Date(year, 11, 31);
  const endOffset = 6 - ((dec31.getDay() + 6) % 7);
  const start = new Date(year, 0, 1 - startOffset);
  const end = new Date(year, 11, 31 + endOffset);
  const cells: Array<{ ymd: string; done: number; total: number; inYear: boolean }> = [];
  for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const ymd = toYMD(d);
    const stats = byDay.get(ymd) || { done: 0, total: 0 };
    cells.push({ ymd, done: stats.done, total: stats.total, inYear: d.getFullYear() === year });
  }
  return cells;
}

/** Derive real weekly focus text from actual scheduled tasks. */
function describeWeekFocus(weekTasks: Task[]): string {
  if (!weekTasks.length) return "No tasks scheduled yet";
  const counts = new Map<string, number>();
  for (const t of weekTasks) {
    const label = t.source === "course" || t.quizId.startsWith("yt:") ? "Course Lectures" : t.exam || "General";
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  const top = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name]) => name);
  return `Focus: ${top.join(", ")}`;
}

/* ===== Icons (lucide paths matching the original markup) ===== */
type IconName =
  | "chevronLeft" | "chevronRight" | "check" | "chart" | "sparkles" | "lock" | "book"
  | "plus" | "clock" | "x" | "trash" | "list" | "table" | "grid" | "sun" | "moon";

const ICON_PATHS: Record<IconName, React.ReactNode> = {
  chevronLeft: <path d="m15 18-6-6 6-6" />,
  chevronRight: <path d="m9 18 6-6-6-6" />,
  check: <path d="M20 6 9 17l-5-5" />,
  chart: (<><path d="M3 3v16a2 2 0 0 0 2 2h16" /><path d="M18 17V9" /><path d="M13 17V5" /><path d="M8 17v-3" /></>),
  sparkles: <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />,
  lock: (<><rect width="18" height="11" x="3" y="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></>),
  book: (<><path d="M12 7v14" /><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z" /></>),
  plus: (<><path d="M5 12h14" /><path d="M12 5v14" /></>),
  clock: (<><circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" /></>),
  x: (<><path d="M18 6 6 18" /><path d="m6 6 12 12" /></>),
  trash: (<><path d="M3 6h18" /><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" /><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" /></>),
  list: (<><line x1="8" x2="21" y1="6" y2="6" /><line x1="8" x2="21" y1="12" y2="12" /><line x1="8" x2="21" y1="18" y2="18" /><line x1="3" x2="3.01" y1="6" y2="6" /><line x1="3" x2="3.01" y1="12" y2="12" /><line x1="3" x2="3.01" y1="18" y2="18" /></>),
  table: <path d="M9 3H5a2 2 0 0 0-2 2v4m6-6h10a2 2 0 0 1 2 2v4M9 3v18m0 0h10a2 2 0 0 0 2-2V9M9 21H5a2 2 0 0 1-2-2V9m0 0h18" />,
  grid: (<><rect width="7" height="7" x="3" y="3" rx="1" /><rect width="7" height="7" x="14" y="3" rx="1" /><rect width="7" height="7" x="14" y="14" rx="1" /><rect width="7" height="7" x="3" y="14" rx="1" /></>),
  sun: (<><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" /></>),
  moon: <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />,
};

function Icon({ n, c }: { n: IconName; c?: string }) {
  const filled = n === "sun" || n === "moon";
  const strokeWidth = n === "check" && !c?.includes("tt-") ? 3 : 2;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke={filled ? "none" : "currentColor"}
      strokeWidth={filled ? undefined : strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`lucide lucide-${n} ${c || ""}`}
      aria-hidden="true"
    >
      {ICON_PATHS[n]}
    </svg>
  );
}

/* ===== Badge class strings (present in the original stylesheet) ===== */
const SB: Record<Status, string> = {
  done: "inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  progress: "inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-amber-500/10 text-amber-400 border-amber-500/20",
  todo: "inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-muted text-muted-foreground border-border",
};
const PB: Record<Priority, string> = {
  high: "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border uppercase tracking-wide bg-red-500/10 text-red-400 border-red-500/20",
  medium: "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border uppercase tracking-wide bg-amber-500/10 text-amber-400 border-amber-500/20",
  low: "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border uppercase tracking-wide bg-blue-500/10 text-blue-400 border-blue-500/20",
};
const EXAM_NEUTRAL = "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-indigo-500/10 text-indigo-400 border-indigo-500/20";
const EX: Record<string, string> = {
  CGL: EXAM_NEUTRAL,
  CHSL: EXAM_NEUTRAL,
  MTS: EXAM_NEUTRAL,
  CPO: EXAM_NEUTRAL,
  Steno: EXAM_NEUTRAL,
  "SSC Phase": EXAM_NEUTRAL,
  GD: EXAM_NEUTRAL,
  "Delhi Police": EXAM_NEUTRAL,
  "DP Head Constable": EXAM_NEUTRAL,
  "Group D": "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-cyan-500/10 text-cyan-400 border-cyan-500/20",
  NTPC: "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-cyan-500/10 text-cyan-400 border-cyan-500/20",
  "NTPC UG": "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-cyan-500/10 text-cyan-400 border-cyan-500/20",
  ALP: "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-cyan-500/10 text-cyan-400 border-cyan-500/20",
  "RRB JE": "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-cyan-500/10 text-cyan-400 border-cyan-500/20",
  Technician: "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-cyan-500/10 text-cyan-400 border-cyan-500/20",
  General: "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-muted text-muted-foreground border-border",
  JEE: "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-blue-500/10 text-blue-400 border-blue-500/20",
  NEET: "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  UPSC: "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-purple-500/10 text-purple-400 border-purple-500/20",
  Coding: "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-purple-500/10 text-purple-400 border-purple-500/20",
  GATE: "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-orange-500/10 text-orange-400 border-orange-500/20",
  Course: "text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-teal-500/15 text-teal-300 border-teal-500/30",
};
const MANUAL_EXAM_CHOICES = [
  "CGL", "CHSL", "MTS", "CPO", "Group D", "NTPC", "ALP", "RRB JE", "General", "JEE", "NEET", "UPSC", "Coding", "GATE",
];
const STATUS_LABEL: Record<Status, string> = { todo: "To Do", progress: "In Progress", done: "Done" };

function StatusDot({ s }: { s: Status }) {
  return <span className={`w-1.5 h-1.5 rounded-full ${s === "done" ? "bg-emerald-400" : s === "progress" ? "bg-amber-400" : "bg-muted-foreground/50"}`} />;
}

type ModalState = { status: Status } | null;

export function PlannerClient() {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const today = useMemo(() => new Date(), []);
  const [dark, setDark] = useState(true);
  const [view, setView] = useState<View>("day");
  const [layout, setLayout] = useState<Layout>("list");
  const [calMonth, setCalMonth] = useState(today.getMonth());
  const [calYear, setCalYear] = useState(today.getFullYear());
  const [selected, setSelected] = useState<Date>(today);
  const [showCourseSchedule, setShowCourseSchedule] = useState(false);
  const [courseUrl, setCourseUrl] = useState("");
  const [courseTargetDate, setCourseTargetDate] = useState("");
  const [coursePerDay, setCoursePerDay] = useState(1);
  const [courseMsg, setCourseMsg] = useState("");
  const [courseBusy, setCourseBusy] = useState(false);
  const [courseCreatedId, setCourseCreatedId] = useState("");
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [planId, setPlanId] = useState("");
  const planIdRef = useRef("");
  const targetExamMatch = useMemo(() => {
    if (typeof window === "undefined") return null;
    return resolveTargetExamProfile(getLocalProfile()?.target_exam);
  }, []);
  const [planExam, setPlanExam] = useState(targetExamMatch?.displayLabel || "General");
  const [planExamSlug, setPlanExamSlug] = useState(targetExamMatch?.examSlug || "cgl");
  const [planBoardSlug, setPlanBoardSlug] = useState(targetExamMatch?.boardId || "ssc");
  const [loading, setLoading] = useState(true);
  const [initialLoad, setInitialLoad] = useState(true);
  const [authNeeded, setAuthNeeded] = useState(false);
  const [msg, setMsg] = useState("");
  const [modal, setModal] = useState<ModalState>(null);
  const [reschedBusy, setReschedBusy] = useState(false);
  const [reschedMsg, setReschedMsg] = useState("");

  // Add-task modal fields
  const [ntTitle, setNtTitle] = useState("");
  const [ntPriority, setNtPriority] = useState<Priority>("medium");
  const [ntExam, setNtExam] = useState("General");
  const [ntStatus, setNtStatus] = useState<Status>("todo");
  const [ntTime, setNtTime] = useState("5:00 – 6:00 PM");
  const [ntDate, setNtDate] = useState("");
  const [ntDur, setNtDur] = useState("60");
  const [ntNote, setNtNote] = useState("");
  const [ntMsg, setNtMsg] = useState("");
  const [saving, setSaving] = useState(false);
  // Demo AI Generator placeholder (shown until the first plan exists)
  const [genHours, setGenHours] = useState("");
  const [genTopics, setGenTopics] = useState("");
  const [genMsg, setGenMsg] = useState("");
  const [genOk, setGenOk] = useState(false);

  const load = useCallback(async (preferredPlanId?: string) => {
    try {
      setLoading(true);
      const allPlans = await apiJson<PlanRow[]>("/planner/plans");
      const list = Array.isArray(allPlans) ? allPlans : [];
      setPlans(list);
      const targetId = preferredPlanId || planIdRef.current;
      const plan = (targetId ? list.find((p) => p.id === targetId) : undefined) || list[0];
      setAuthNeeded(false);
      if (plan?.id) {
        planIdRef.current = plan.id;
        setPlanId(plan.id);
        const exSlug = String(plan.exam || targetExamMatch?.examSlug || "cgl").trim().toLowerCase();
        const bdSlug = String(plan.board || targetExamMatch?.boardId || "ssc").trim().toLowerCase();
        setPlanExamSlug(exSlug || "cgl");
        setPlanBoardSlug(bdSlug || "ssc");
        setPlanExam(EXAM_DISPLAY_LABELS[exSlug] || (plan.exam ? plan.exam.toUpperCase() : "General"));
        const rows = await apiJson<ApiItem[]>("/planner/items");
        setTasks((Array.isArray(rows) ? rows : []).map(toTask).map(onDoneDay));
      } else {
        planIdRef.current = "";
        setPlanId("");
        const profTarget = resolveTargetExamProfile(getLocalProfile()?.target_exam);
        if (profTarget?.examSlug && profTarget?.boardId) {
          setPlanExamSlug(profTarget.examSlug);
          setPlanBoardSlug(profTarget.boardId);
          setPlanExam(profTarget.displayLabel);
        }
        setTasks([]);
      }
      setMsg("");
    } catch (e) {
      const err = e as Error & { status?: number };
      if (err.status === 401) setAuthNeeded(true);
      setMsg(err instanceof Error ? err.message : "Could not load planner");
      setTasks([]);
    } finally {
      setLoading(false);
      setInitialLoad(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const unsubTheme = subscribeThemeChange(setDark);
    try {
      const d = new URLSearchParams(window.location.search).get("d");
      const parsed = parseYMD(d || undefined);
      if (parsed) {
        setSelected(parsed);
        setCalMonth(parsed.getMonth());
        setCalYear(parsed.getFullYear());
      }
    } catch {}
    return () => {
      unsubTheme();
    };
  }, [load]);

  /* ===== Early finish: ask before sliding the series ===== */
  const [syncTick, setSyncTick] = useState(0);
  const [offer, setOffer] = useState<{ id: string; title: string; count: number } | null>(null);
  const [undo, setUndo] = useState<Move[]>([]);
  const [slideBusy, setSlideBusy] = useState(false);

  const pullForward = (id: string, dryRun: boolean) =>
    apiJson<{ moves: Move[] }>(`/planner/items/${encodeURIComponent(id)}/pull-forward`, {
      method: "POST",
      body: JSON.stringify({ dryRun }),
    });

  useEffect(() => {
    let live = true;
    void (async () => {
      const now = toYMD(new Date());
      for (const t of tasks) {
        if (t.status !== "done" || t.date !== now || t.plannedDate <= now) continue;
        try {
          if (localStorage.getItem(`sp_keep_${t.id}`)) continue;
          const { moves } = await pullForward(t.id, true);
          if (moves.length) {
            if (live) setOffer({ id: t.id, title: t.title, count: moves.length });
            return;
          }
        } catch {}
      }
      if (live) setOffer(null);
    })();
    return () => { live = false; };
  }, [tasks, syncTick]);

  const answerOffer = async (slide: boolean) => {
    if (!offer || slideBusy) return;
    setSlideBusy(true);
    try {
      if (slide) setUndo((await pullForward(offer.id, false)).moves);
      else localStorage.setItem(`sp_keep_${offer.id}`, "1");
      setOffer(null);
      await load();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Could not move the schedule");
    } finally {
      setSlideBusy(false);
    }
  };

  const undoSlide = async () => {
    try {
      for (const m of undo) {
        // Don't ask again about the item we are restoring
        localStorage.setItem(`sp_keep_${m.id}`, "1");
        await apiFetch(`/planner/items/${encodeURIComponent(m.id)}`, {
          method: "PATCH",
          body: JSON.stringify({ scheduled_date: m.from }),
        });
      }
      setUndo([]);
    } finally {
      await load();
    }
  };

  const slideBanner = () => {
    if (!offer && !undo.length) return null;
    const btn = "rounded-xl px-3 py-1.5 text-xs font-bold border border-border";
    return (
      <div role="status" className="bg-card border border-emerald-500/40 rounded-2xl p-3 flex flex-wrap items-center gap-2 text-sm">
        {offer ? (
          <>
            <span className="flex-1 min-w-[200px]">Done early: {offer.title}. Slide {offer.count} later item{offer.count === 1 ? "" : "s"} forward?</span>
            <button disabled={slideBusy} onClick={() => void answerOffer(true)} className={`${btn} bg-emerald-500 text-white`}>Slide forward</button>
            <button disabled={slideBusy} onClick={() => void answerOffer(false)} className={btn}>Keep that day free</button>
          </>
        ) : (
          <>
            <span className="flex-1">Schedule moved.</span>
            <button onClick={() => void undoSlide()} className={btn}>Undo</button>
            <button onClick={() => setUndo([])} className={btn}>OK</button>
          </>
        )}
      </div>
    );
  };

  /* ===== Task helpers ===== */
  const tasksFor = (d: Date) =>
    [...tasks].sort((a, b) => Number(a.status === "done") - Number(b.status === "done")).filter((t) => {
      const dt = parseYMD(t.date);
      return dt ? sameDay(dt, d) : sameDay(new Date(), d);
    });

  const cycleDay = (d: Date) => {
    setSelected(d);
    setCalMonth(d.getMonth());
    setCalYear(d.getFullYear());
  };

  const patchStatus = async (id: string, next: Status) => {
    try {
      await apiFetch(`/planner/items/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status: API_STATUS[next] }),
      });
      setSyncTick((n) => n + 1);
    } catch {
      void load();
    }
  };

  const cycle = (id: string) => {
    const t = tasks.find((x) => x.id === id);
    if (!t) return;
    const next: Status = t.status === "todo" ? "progress" : t.status === "progress" ? "done" : "todo";
    setTasks((cur) => cur.map((x) => (x.id === id
      ? onDoneDay({ ...x, status: next, completedAt: next === "done" ? new Date().toISOString() : "" })
      : x)));
    void patchStatus(id, next);
  };

  const removeTask = async (id: string) => {
    setTasks((cur) => cur.filter((t) => t.id !== id));
    try {
      await apiFetch(`/planner/items/${encodeURIComponent(id)}`, { method: "DELETE" });
    } catch {
      void load();
    }
  };

  const openStart = (t: Task) => {
    if (t.testUrl) {
      if (t.status === "done" && t.attemptScore !== null) {
        window.location.href = analysisUrl(t.testUrl);
        return;
      }
      window.location.href = t.testUrl;
      return;
    }
    cycle(t.id);
  };

  const generateFirstPlan = async () => {
    const hours = Number(genHours);
    const topics = genTopics
      .split(/[,\n;]+/)
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 12);
    if (!genHours.trim() || !topics.length) {
      setGenOk(false);
      setGenMsg("Enter study hours and at least one topic.");
      return;
    }
    if (!Number.isFinite(hours) || hours < 1 || hours > 16) {
      setGenOk(false);
      setGenMsg("Study hours must be between 1 and 16.");
      return;
    }
    if (authNeeded) {
      setGenOk(false);
      setGenMsg("Sign in to generate your study plan.");
      try { window.dispatchEvent(new Event("spOpenAuth")); } catch {}
      return;
    }
    setMsg("");
    try {
      const joined = topics.join(" ");
      const profTarget = resolveTargetExamProfile(getLocalProfile()?.target_exam);
      const inferred = inferExamBoard(joined);
      const hasExplicitExamKeyword = /\b(group\s*-?\s*d|ntpc|alp|technician|je|junior engineer|rrb|railway|chsl|mts|steno|stenographer|cgl)\b/i.test(joined);
      const exam = hasExplicitExamKeyword || !profTarget?.examSlug ? inferred.exam : profTarget.examSlug;
      const board = hasExplicitExamKeyword || !profTarget?.boardId ? inferred.board : profTarget.boardId;
      const p = await createPlan(exam, board, `AI Plan · ${topics[0].slice(0, 40)}`);
      if (!p?.id) throw new Error("Could not create plan");
      setPlanId(p.id);
      const perTopic = Math.max(5, Math.round((hours * 60) / topics.length));
      const day = toYMD(selected || today);
      let made = 0;
      for (const topic of topics) {
        await apiJson("/planner/items", {
          method: "POST",
          body: JSON.stringify({
            planId: p.id,
            title: topic,
            status: "todo",
            priority: "medium",
            exam: taskExamLabel(topic, exam),
            time: "Anytime",
            durationMin: perTopic,
            date: day,
          }),
        });
        made += 1;
      }
      setGenOk(true);
      setGenMsg(`✓ Plan ready: ${made} tasks · ${hours}h/day · ${perTopic} min each.`);
      await load();
    } catch (e) {
      const err = e as Error & { status?: number };
      if (err.status === 401) setAuthNeeded(true);
      setGenOk(false);
      setGenMsg(e instanceof Error ? e.message : "Could not create plan");
    }
  };

  const todayYmd = useMemo(() => toYMD(today), [today]);
  const overdueTasks = useMemo(
    () => tasks.filter((t) => t.status !== "done" && t.date && t.date < todayYmd),
    [tasks, todayYmd]
  );
  const dailyStreak = useMemo(() => computeDailyStreak(tasks, today), [tasks, today]);

  const handleRescheduleOverdue = async () => {
    if (reschedBusy || !overdueTasks.length) return;
    setReschedBusy(true);
    setReschedMsg("");
    try {
      const res = await rescheduleOverdue({ startDate: todayYmd, perDay: 3 });
      setReschedMsg(`✓ Moved ${res.moved} overdue task${res.moved === 1 ? "" : "s"} forward from today.`);
      await load(planId);
      window.setTimeout(() => setReschedMsg(""), 4000);
    } catch (e) {
      setReschedMsg(e instanceof Error ? e.message : "Could not reschedule overdue tasks.");
    } finally {
      setReschedBusy(false);
    }
  };

  const openModal = (status: Status) => {
    setNtStatus(status);
    setNtTitle("");
    setNtPriority("medium");
    setNtExam(MANUAL_EXAM_CHOICES.includes(planExam) ? planExam : "General");
    setNtTime("5:00 – 6:00 PM");
    setNtDate(toYMD(selected));
    setNtDur("60");
    setNtNote("");
    setNtMsg("");
    setModal({ status });
  };

  const saveTask = async () => {
    const title = ntTitle.trim();
    if (!title) {
      setNtMsg("Please enter a task title.");
      return;
    }
    const parsedDur = Math.max(5, Math.min(480, parseInt(ntDur, 10) || 60));
    setSaving(true);
    setNtMsg("");
    try {
      let pid = planId;
      if (!pid) {
        const inferred = inferExamBoard(ntExam);
        const p = await createPlan(inferred.exam, inferred.board);
        pid = p.id;
        setPlanId(pid);
      }
      const row = await apiJson<ApiItem>("/planner/items", {
        method: "POST",
        body: JSON.stringify({
          planId: pid,
          title,
          status: API_STATUS[ntStatus],
          priority: ntPriority,
          exam: ntExam,
          time: ntTime.trim() || "Anytime",
          durationMin: parsedDur,
          notes: ntNote.trim(),
          date: ntDate || toYMD(selected),
        }),
      });
      if (row?.id) setTasks((cur) => [...cur, toTask(row)]);
      setModal(null);
    } catch (e) {
      const err = e as Error & { status?: number };
      if (err.status === 401) setAuthNeeded(true);
      setNtMsg(e instanceof Error ? e.message : "Could not add task");
    } finally {
      setSaving(false);
    }
  };

  /* ===== Sidebar cards ===== */
  const calendarHTML = () => {
    const offset = (new Date(calYear, calMonth, 1).getDay() + 6) % 7;
    const days = new Date(calYear, calMonth + 1, 0).getDate();
    const now = new Date();
    const cells: React.ReactNode[] = [];
    for (let i = 0; i < offset; i++) {
      cells.push(<button key={`p${i}`} disabled aria-hidden="true" className="relative aspect-square flex flex-col items-center justify-center rounded-xl text-xs font-medium transition-all pointer-events-none" />);
    }
    for (let d = 1; d <= days; d++) {
      const dt = new Date(calYear, calMonth, d);
      const sel = sameDay(dt, selected);
      const isToday = sameDay(dt, now);
      const base = "relative aspect-square flex flex-col items-center justify-center rounded-xl text-xs font-medium transition-all cursor-pointer";
      const cls = sel
        ? `${base} bg-gradient-to-br from-emerald-500 to-emerald-600 text-white shadow-md shadow-emerald-500/30 font-bold scale-105`
        : isToday
          ? `${base} text-emerald-400 hover:bg-muted`
          : `${base} text-muted-foreground/40 hover:bg-muted`;
      cells.push(
        <button key={d} onClick={() => cycleDay(dt)} className={cls}>
          {d}
          {tasksFor(dt).length > 0 && !sel && <span className="absolute bottom-0.5 w-1 h-1 rounded-full bg-emerald-400" />}
        </button>,
      );
    }
    return (
      <div className="bg-card border border-border rounded-2xl p-4 sm:p-5 shadow-xl">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-bold text-foreground">{MONTHS[calMonth]} {calYear}</h3>
          <div className="flex gap-0.5">
            <button onClick={() => { let m = calMonth - 1, y = calYear; if (m < 0) { m = 11; y--; } setCalMonth(m); setCalYear(y); }} aria-label="Previous month" className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground transition-colors"><Icon n="chevronLeft" c="w-3.5 h-3.5" /></button>
            <button onClick={() => { let m = calMonth + 1, y = calYear; if (m > 11) { m = 0; y++; } setCalMonth(m); setCalYear(y); }} aria-label="Next month" className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground transition-colors"><Icon n="chevronRight" c="w-3.5 h-3.5" /></button>
          </div>
        </div>
        <div className="grid grid-cols-7 mb-1">
          {["M", "T", "W", "T", "F", "S", "S"].map((w, i) => (
            <div key={i} className="text-[9px] text-center text-muted-foreground/60 font-semibold uppercase py-1">{w}</div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-y-1">{cells}</div>
      </div>
    );
  };

  const progressHTML = () => {
    const t = tasksFor(selected);
    const total = t.length;
    const done = t.filter((x) => x.status === "done").length;
    const rate = total ? Math.round((done / total) * 100) : 0;
    return (
      <div className="bg-card border border-border rounded-2xl p-4 sm:p-5 shadow-xl">
        <div className="flex items-center gap-2 mb-4 text-foreground">
          <Icon n="chart" c="w-4 h-4 text-emerald-400" />
          <h3 className="text-xs font-bold uppercase tracking-wider">Today&apos;s Progress</h3>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div className="bg-muted/50 rounded-xl p-3 text-center"><div className="text-xl font-extrabold text-foreground">{total}</div><div className="text-[10px] text-muted-foreground mt-0.5">Total</div></div>
          <div className="bg-muted/50 rounded-xl p-3 text-center"><div className="text-xl font-extrabold text-emerald-400">{done}</div><div className="text-[10px] text-muted-foreground mt-0.5">Done</div></div>
          <div className="bg-muted/50 rounded-xl p-3 text-center"><div className="text-xl font-extrabold text-blue-400">{rate}%</div><div className="text-[10px] text-muted-foreground mt-0.5">Rate</div></div>
        </div>
        <div className="mt-3 h-1.5 bg-muted rounded-full overflow-hidden">
          <div className="h-full bg-gradient-to-r from-emerald-500 to-emerald-400 rounded-full transition-all duration-500" style={{ width: `${rate}%` }} />
        </div>
        <p className="text-[11px] text-muted-foreground mt-2">{done} of {total} tasks done today</p>
      </div>
    );
  };

  const courseHTML = () => (
    <>
      {showCourseSchedule && (
        <div className="bg-card border border-border rounded-2xl p-4 shadow-xl space-y-2">
          <p className="text-[11px] text-muted-foreground">Paste a YouTube playlist link to auto-schedule its lectures.</p>
          <input
            type="url"
            value={courseUrl}
            onChange={(e) => setCourseUrl(e.target.value)}
            placeholder="https://youtube.com/playlist?list=..."
            className="w-full bg-muted border border-border rounded-xl px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground/40 focus:outline-none focus:border-emerald-500/50"
          />
          <label className="text-[11px] text-muted-foreground block">Lectures per day (used when no finish date is set)</label>
          <input
            type="number"
            min={1}
            max={20}
            value={coursePerDay}
            onChange={(e) => setCoursePerDay(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
            className="w-full bg-muted border border-border rounded-xl px-3 py-1.5 text-xs text-foreground focus:outline-none focus:border-emerald-500/50"
          />
          <label className="text-[11px] text-muted-foreground block">Target finish date (optional — balances lecture length)</label>
          <input
            type="date"
            value={courseTargetDate}
            min={todayYmd}
            onChange={(e) => setCourseTargetDate(e.target.value)}
            className="w-full bg-muted border border-border rounded-xl px-3 py-1.5 text-xs text-foreground focus:outline-none focus:border-emerald-500/50"
          />
          <button
            disabled={courseBusy}
            onClick={async () => {
              const raw = courseUrl.trim();
              if (!raw) {
                setCourseMsg("Please paste a YouTube playlist URL first.");
                return;
              }
              setCourseBusy(true);
              setCourseMsg("Importing playlist...");
              try {
                const res = await importCourse({
                  url: raw,
                  targetDate: courseTargetDate || undefined,
                  scheduleInPlanner: true,
                  videosPerDay: coursePerDay,
                });
                setCourseCreatedId(res.enrollment?.id || "");
                setCourseMsg(`✓ Synced ${res.videos?.length || 0} lectures (${res.scheduledInPlanner || 0} scheduled).`);
                await load();
              } catch (e) {
                setCourseMsg(e instanceof Error ? e.message : "Could not import playlist.");
              } finally {
                setCourseBusy(false);
              }
            }}
            className="w-full bg-muted hover:bg-muted/70 text-foreground text-xs font-bold rounded-xl py-2.5 transition-colors disabled:opacity-50"
          >
            {courseBusy ? "Importing…" : "Add Course Schedule"}
          </button>
          {courseMsg && <p className="text-[11px] text-center text-muted-foreground">{courseMsg}</p>}
          {courseCreatedId && (
            <Link
              href={`/courses/${encodeURIComponent(courseCreatedId)}`}
              className="block text-center text-[11px] font-bold text-emerald-400 hover:underline"
            >
              Open Course Workspace →
            </Link>
          )}
        </div>
      )}
      <div className="bg-card border border-border rounded-2xl p-4 shadow-xl flex items-center gap-3">
        <div className="w-9 h-9 rounded-xl bg-muted flex items-center justify-center text-muted-foreground shrink-0"><Icon n="book" c="w-4 h-4" /></div>
        <div className="flex-1 min-w-0">
          <h3 className="text-sm font-bold text-foreground">Course Schedule</h3>
          <p className="text-[11px] text-muted-foreground truncate">Sync videos from enrolled courses</p>
        </div>
        <button
          role="switch"
          aria-checked={showCourseSchedule}
          onClick={() => setShowCourseSchedule((s) => !s)}
          className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${showCourseSchedule ? "bg-emerald-500" : "bg-muted border border-border"}`}
        >
          <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${showCourseSchedule ? "translate-x-6" : "translate-x-1"}`} />
        </button>
      </div>
    </>
  );

  const schedulerSlot = () => {
    if (planId) {
      return (
        <MockAutoScheduler
          planId={planId}
          defaultExam={planExamSlug}
          defaultBoard={planBoardSlug}
          selectedDate={toYMD(selected)}
          existingTasks={tasks.map((t) => ({
            quizId: t.quizId,
            section: t.testUrl
              ? new URLSearchParams(t.testUrl.split("?")[1] || "").get("section") || ""
              : "",
            title: t.title,
          }))}
          onGenerated={() => void load()}
        />
      );
    }
    return (
      <div className="bg-card border border-border rounded-2xl p-4 sm:p-5 shadow-xl">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2 text-foreground">
            <Icon n="sparkles" c="w-4 h-4 text-emerald-500" />
            <h3 className="text-sm font-bold">AI Generator</h3>
          </div>
          <span className="text-[9px] font-bold px-2 py-0.5 rounded-full bg-purple-500/10 text-purple-400 border border-purple-500/20">Ultra</span>
        </div>
        <label className="text-xs font-medium text-muted-foreground block mb-1.5">Study hours available</label>
        <input
          type="number"
          min={1}
          max={16}
          placeholder="e.g. 6"
          value={genHours}
          onChange={(e) => setGenHours(e.target.value)}
          className="w-full bg-muted border border-border rounded-xl px-3 py-2 text-sm text-foreground cursor-text focus:outline-none focus:border-emerald-500/50 transition-colors"
        />
        <label className="text-xs font-medium text-muted-foreground block mb-1.5 mt-3">Topics to cover</label>
        <textarea
          rows={3}
          placeholder={`e.g. ${targetExamMatch?.displayLabel || "SSC CGL"} Quant, Reasoning PYQs, English Vocab...`}
          value={genTopics}
          onChange={(e) => setGenTopics(e.target.value)}
          className="w-full bg-muted border border-border rounded-xl px-3 py-2 text-sm text-foreground min-h-[72px] focus:outline-none focus:border-emerald-500/50 transition-colors resize-none"
        />
        <button
          onClick={() => void generateFirstPlan()}
          disabled={loading}
          className="cp-button cp-primary w-full mt-3"
        >
          <Icon n="lock" c="w-4 h-4" /> Generate My Plan
        </button>
        {(genMsg || msg) && (
          <p className={`mt-2 text-[11px] text-center ${genOk ? "text-emerald-400" : "text-amber-400"}`}>{genMsg || msg}</p>
        )}
      </div>
    );
  };

  /* ===== Views ===== */
  const badge = (t: Task, showDur: boolean) => {
    const displayScore = t.attemptScore ?? t.latestScore;
    const scoreLabel = t.attemptScore !== null ? "Score" : "Last";
    const linkTarget = t.testUrl && displayScore !== null ? analysisUrl(t.testUrl) : "";
    return (
      <>
        <span className={SB[t.status]}><StatusDot s={t.status} />{STATUS_LABEL[t.status]}</span>
        <span className={PB[t.priority]}>{t.priority}</span>
        <span className={EX[t.exam] || EXAM_NEUTRAL}>{t.exam}</span>
        {t.date !== t.plannedDate && (
          <span className="text-[10px] text-muted-foreground">planned for {t.plannedDate}</span>
        )}
        {displayScore !== null && (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-full border bg-emerald-500/15 text-emerald-400 border-emerald-500/30">
            {scoreLabel}: {fmtScore(displayScore)}
          </span>
        )}
        {linkTarget && (
          <a
            href={linkTarget}
            onClick={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full border bg-blue-500/10 text-blue-400 border-blue-500/20 hover:bg-blue-500/20 transition-colors"
          >
            Analysis ↗
          </a>
        )}
        {showDur && (
          <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground ml-auto">
            <Icon n="clock" c="w-3 h-3" />{t.dur || "60m"}
          </span>
        )}
      </>
    );
  };

  const ring = (t: Task, cls = "w-6 h-6") =>
    t.status === "done" ? (
      <button onClick={() => cycle(t.id)} title="Done — click to change" className={`${cls} rounded-full bg-emerald-500 flex items-center justify-center text-white shadow-md shadow-emerald-500/30 transition-transform hover:scale-110 shrink-0`}><Icon n="check" c="w-3.5 h-3.5" /></button>
    ) : t.status === "progress" ? (
      <button onClick={() => cycle(t.id)} title="In Progress — click to complete" className={`${cls} rounded-full border-2 border-dashed border-amber-400 flex items-center justify-center text-amber-400 transition-transform hover:scale-110 shrink-0`}><span className="w-2 h-2 rounded-full bg-amber-400" /></button>
    ) : (
      <button onClick={() => cycle(t.id)} title="To Do — click to start" className={`${cls} rounded-full border-2 border-dashed border-border flex items-center justify-center transition-transform hover:scale-110 shrink-0`}><span className="w-2 h-2 rounded-full bg-muted-foreground/40" /></button>
    );

  const dayHeader = () => {
    const t = tasksFor(selected);
    const done = t.filter((x) => x.status === "done").length;
    return (
      <div className="flex items-start justify-between gap-4 mb-5">
        <div className="flex items-center gap-3">
          <div className="flex gap-1 bg-muted rounded-xl p-1">
            <button
              aria-label="Previous day"
              onClick={() => { const d = new Date(selected); d.setDate(d.getDate() - 1); cycleDay(d); }}
              className="p-1.5 rounded-lg hover:bg-background text-muted-foreground transition-colors"
            ><Icon n="chevronLeft" c="w-4 h-4" /></button>
            <button
              aria-label="Next day"
              onClick={() => { const d = new Date(selected); d.setDate(d.getDate() + 1); cycleDay(d); }}
              className="p-1.5 rounded-lg hover:bg-background text-muted-foreground transition-colors"
            ><Icon n="chevronRight" c="w-4 h-4" /></button>
          </div>
          <div>
            <div className="flex items-center gap-2"><h2 className="text-lg sm:text-xl font-extrabold text-foreground">{fmtDate(selected)}</h2></div>
            <p className="text-[11px] text-muted-foreground mt-0.5">{t.length} tasks · {done} completed</p>
          </div>
        </div>
      </div>
    );
  };

  const listLayout = () => {
    const t = tasksFor(selected);
    return (
      <>
        {dayHeader()}
        {t.length ? (
          <div className="space-y-2.5">
            {t.map((x) => (
              <div key={x.id} className="group flex items-start gap-2.5 sm:gap-3 p-3.5 sm:p-4 rounded-2xl border transition-all duration-200 bg-card border-border hover:border-emerald-500/30 hover:shadow-md hover:shadow-emerald-500/5">
                {ring(x)}
                <div className="flex-1 min-w-0 cursor-pointer" onClick={() => openStart(x)}>
                  <h3 className={`font-medium text-xs sm:text-sm leading-snug mb-1.5 ${x.status === "done" ? "line-through dark:text-neutral-500 decoration-neutral-400/80 dark:decoration-neutral-500/80 text-muted-foreground font-normal" : "text-foreground"}`}>{x.title}</h3>
                  <div className="flex flex-wrap items-center gap-1.5">{badge(x, false)}</div>
                  {x.note && <p className="text-[11px] text-muted-foreground mt-1.5">{x.note}</p>}
                </div>
                <div className="flex flex-col items-end gap-2 shrink-0">
                  <button onClick={() => void removeTask(x.id)} title="Delete task" className="opacity-60 sm:opacity-0 sm:group-hover:opacity-100 text-muted-foreground hover:text-red-400 transition-all"><Icon n="trash" c="w-3.5 h-3.5" /></button>
                  <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground whitespace-nowrap"><Icon n="clock" c="w-3 h-3" />{x.time}</span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="bg-card border border-dashed border-border rounded-2xl p-8 text-center text-sm text-muted-foreground">No tasks scheduled for this day.</div>
        )}
      </>
    );
  };

  const tableLayout = () => {
    const t = tasksFor(selected);
    return (
      <>
        {dayHeader()}
        <div className="bg-card border border-border rounded-2xl overflow-hidden">
          <div className="flex items-center gap-3 px-4 py-3 border-b border-border bg-muted/30 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            <span className="flex-1">Task</span>
            <span className="w-32 hidden sm:block">Time</span>
            <span className="w-24 text-center">Priority</span>
            <span className="w-28 text-center">Status</span>
          </div>
          {t.map((x) => (
            <div key={x.id} className="flex items-center gap-3 px-4 py-3.5 border-b border-border last:border-0 hover:bg-muted/30 transition-colors">
              <div className="flex items-center gap-2.5 flex-1 min-w-0">
                {ring(x, "w-5 h-5")}
                <span onClick={() => openStart(x)} className={`text-xs sm:text-sm leading-snug cursor-pointer truncate ${x.status === "done" ? "line-through dark:text-neutral-500 text-muted-foreground" : "text-foreground"}`}>{x.title}</span>
              </div>
              <span className="w-32 hidden sm:block text-[11px] text-muted-foreground whitespace-nowrap">{x.time}</span>
              <span className="w-24 flex justify-center"><span className={PB[x.priority]}>{x.priority}</span></span>
              <span className="w-28 flex justify-center"><span className={SB[x.status]}><StatusDot s={x.status} />{STATUS_LABEL[x.status]}</span></span>
            </div>
          ))}
        </div>
      </>
    );
  };

  const boardLayout = () => {
    const t = tasksFor(selected);
    return (
      <>
        {dayHeader()}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {(["todo", "progress", "done"] as Status[]).map((s) => {
            const items = t.filter((x) => x.status === s);
            return (
              <div key={s} className="bg-card border border-border rounded-2xl p-4">
                <div className="flex items-center gap-2 mb-3">
                  <span className={`w-2 h-2 rounded-full ${s === "done" ? "bg-emerald-400" : s === "progress" ? "bg-amber-400" : "bg-muted-foreground/50"}`} />
                  <h3 className="text-sm font-bold text-foreground">{STATUS_LABEL[s]}</h3>
                  <span className="ml-auto text-[11px] font-semibold text-muted-foreground bg-muted px-2 py-0.5 rounded-full">{items.length}</span>
                </div>
                <div className="space-y-2.5 min-h-[80px]">
                  {items.length ? items.map((x) => (
                    <div key={x.id} className="bg-card border border-border rounded-xl p-3 group">
                      <div className="flex items-start gap-2">
                        {ring(x, "w-5 h-5")}
                        <h4 onClick={() => openStart(x)} className={`flex-1 min-w-0 text-xs sm:text-sm font-medium leading-snug cursor-pointer ${x.status === "done" ? "line-through dark:text-neutral-500 text-muted-foreground" : "text-foreground"}`}>{x.title}</h4>
                        <button onClick={() => void removeTask(x.id)} className="opacity-60 sm:opacity-0 sm:group-hover:opacity-100 text-muted-foreground hover:text-red-400 transition-all"><Icon n="trash" c="w-3.5 h-3.5" /></button>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-2 pl-7">{badge(x, true)}</div>
                    </div>
                  )) : <p className="text-[11px] text-muted-foreground/60 text-center py-4">No tasks here yet</p>}
                </div>
                <button onClick={() => openModal(s)} className="mt-3 w-full py-2 rounded-xl border border-dashed border-border text-[11px] font-semibold text-muted-foreground hover:text-foreground hover:border-emerald-500/40 transition-all">+ Add task</button>
              </div>
            );
          })}
        </div>
      </>
    );
  };

  const statCard = (label: string, value: string, color = "text-foreground", sub: React.ReactNode = "", bar = 0) => (
    <div className="bg-card border border-border rounded-2xl p-4 sm:p-5">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className={`text-2xl font-extrabold ${color} mt-1`}>{value}</div>
      {sub ? <div className="text-[11px] text-muted-foreground mt-1">{sub}</div> : null}
      {bar ? (
        <div className="mt-2 h-1.5 bg-muted rounded-full overflow-hidden">
          <div className="h-full bg-gradient-to-r from-emerald-500 to-emerald-400 rounded-full" style={{ width: `${bar}%` }} />
        </div>
      ) : null}
    </div>
  );

  const stats = (items: Array<[string, string, string?, React.ReactNode?, number?]>) => (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
      {items.map((x, i) => <React.Fragment key={i}>{statCard(x[0], x[1], x[2], x[3], x[4])}</React.Fragment>)}
    </div>
  );

  const pageHeader = (title: string, subtitle: string, right: React.ReactNode = null) => (
    <div className="flex items-start justify-between gap-4 flex-wrap mb-5">
      <div>
        <div className="flex items-center gap-2"><h2 className="text-xl sm:text-2xl font-extrabold text-foreground">{title}</h2></div>
        <p className="text-xs text-muted-foreground mt-1">{subtitle}</p>
      </div>
      {right}
    </div>
  );

  const weekView = () => {
    const start = new Date(selected);
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    const weekTasks = tasks.filter((t) => {
      const d = parseYMD(t.date);
      return d ? d >= start && d <= new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1) : false;
    });
    const total = weekTasks.length;
    const done = weekTasks.filter((x) => x.status === "done").length;
    const rate = total ? Math.round((done / total) * 100) : 0;
    const productivity = rate >= 90 ? "High" : rate >= 60 ? "Good" : rate >= 30 ? "Fair" : "Low";
    const range = `Current Week (${MONTHS[start.getMonth()].slice(0, 3)} ${start.getDate()} – ${MONTHS[end.getMonth()].slice(0, 3)} ${end.getDate()}, ${end.getFullYear()})`;
    return (
      <>
        {pageHeader("Weekly Overview", range)}
        {stats([
          ["Total Tasks", String(total), "text-foreground"],
          ["Completed", String(done), "text-emerald-400"],
          ["Completion Rate", `${rate}%`, "text-blue-400"],
          ["Productivity", productivity, "text-purple-400"],
        ])}
        <div className="space-y-3">
          {[...Array(7)].map((_, i) => {
            const d = new Date(start);
            d.setDate(start.getDate() + i);
            const t = tasksFor(d);
            const dn = t.filter((x) => x.status === "done").length;
            const pct = t.length ? Math.round((dn / t.length) * 100) : 0;
            return (
              <div key={i} className="bg-card border border-border rounded-2xl overflow-hidden">
                <div className="flex items-center gap-2 px-4 py-3 border-b border-border flex-wrap">
                  <h3 className="text-sm font-bold text-foreground">{WD[i]}</h3>
                  <span className="text-xs text-muted-foreground">({MONTHS[d.getMonth()].slice(0, 3)} {d.getDate()})</span>
                  <span className="ml-auto text-[11px] font-semibold text-emerald-400">{dn}/{t.length} done ({pct}%)</span>
                  <div className="w-16 sm:w-24 h-1.5 bg-muted rounded-full overflow-hidden">
                    <div className="h-full bg-emerald-400 rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                </div>
                <div>
                  {t.length ? t.map((x) => (
                    <div key={x.id} className="flex items-center gap-3 px-4 py-2.5 border-b border-border last:border-0 hover:bg-muted/30 transition-colors">
                      <button onClick={() => cycle(x.id)} title="Change status" className="shrink-0">
                        {x.status === "done" ? (
                          <span className="w-4 h-4 rounded-full bg-emerald-500 text-white flex items-center justify-center"><Icon n="check" c="w-3 h-3" /></span>
                        ) : (
                          <span className={`w-4 h-4 rounded-full border-2 border-dashed block ${x.status === "progress" ? "border-amber-400" : "border-border"}`} />
                        )}
                      </button>
                      <span onClick={() => openStart(x)} className={`text-xs cursor-pointer ${x.status === "done" ? "line-through dark:text-neutral-500 text-muted-foreground" : "text-foreground"}`}>{x.title}</span>
                    </div>
                  )) : <p className="px-4 py-3 text-[11px] text-muted-foreground/60">No tasks scheduled.</p>}
                </div>
              </div>
            );
          })}
        </div>
      </>
    );
  };

  const monthView = () => {
    const days = new Date(calYear, calMonth + 1, 0).getDate();
    const monthTasks = tasks.filter((t) => {
      const d = parseYMD(t.date);
      return d ? d.getFullYear() === calYear && d.getMonth() === calMonth : false;
    });
    const total = monthTasks.length;
    const done = monthTasks.filter((x) => x.status === "done").length;
    const rate = total ? Math.round((done / total) * 100) : 0;
    const weeks: Array<[number, number]> = [];
    for (let s = 1; s <= days; s += 7) weeks.push([s, Math.min(s + 6, days)]);
    return (
      <>
        {pageHeader(`${MONTHS[calMonth]} ${calYear} Breakdown`, "Month progress and week-by-week analysis")}
        {stats([
          ["Monthly Tasks", String(total), "text-foreground"],
          ["Completed", String(done), "text-emerald-400"],
          ["Completion Rate", `${rate}%`, "text-blue-400"],
          ["Status", total === 0 ? "Empty" : rate >= 70 ? "On Track" : "Needs Focus", "text-purple-400"],
        ])}
        <div className="space-y-3">
          {weeks.map(([a, b], i) => {
            const wt = monthTasks.filter((t) => {
              const d = parseYMD(t.date);
              return d ? d.getDate() >= a && d.getDate() <= b : false;
            });
            const wd = wt.filter((x) => x.status === "done").length;
            const wp = wt.length ? Math.round((wd / wt.length) * 100) : 0;
            return (
              <div key={i} className="bg-card border border-border rounded-2xl p-4">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <h3 className="text-sm font-bold text-foreground">Week {i + 1} ({MONTHS[calMonth].slice(0, 3)} {a} – {MONTHS[calMonth].slice(0, 3)} {b})</h3>
                  <span className="text-xs font-semibold text-foreground">{wd} / {wt.length} tasks <span className="text-emerald-400">({wp}%)</span></span>
                </div>
                <p className="text-[11px] text-muted-foreground mt-1">{describeWeekFocus(wt)}</p>
                <div className="mt-3 h-1.5 bg-muted rounded-full overflow-hidden">
                  <div className="h-full bg-gradient-to-r from-emerald-500 to-emerald-400 rounded-full" style={{ width: `${wp}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      </>
    );
  };

  const yearView = () => {
    const y = calYear;
    const yearTasks = tasks.filter((t) => {
      const d = parseYMD(t.date);
      return d ? d.getFullYear() === y : false;
    });
    const total = yearTasks.length;
    const done = yearTasks.filter((x) => x.status === "done").length;
    const rate = total ? Math.round((done / total) * 100) : 0;
    const doneMinutes = yearTasks.filter((t) => t.status === "done").reduce((a, t) => a + (parseInt(t.dur || "60", 10) || 60), 0);
    const totalMinutes = yearTasks.reduce((a, t) => a + (parseInt(t.dur || "60", 10) || 60), 0);
    const hours = (totalMinutes / 60).toFixed(1);
    const activeDays = new Set(yearTasks.filter((t) => t.status === "done" && t.date).map((t) => t.date.slice(0, 10))).size;
    const avgHrs = activeDays ? (doneMinutes / 60 / activeDays).toFixed(1) : "0.0";
    const yearOverdue = overdueTasks.length;
    const ms = MONTHS.map((name, m) => {
      const mt = yearTasks.filter((t) => {
        const d = parseYMD(t.date);
        return d ? d.getMonth() === m : false;
      });
      const md = mt.filter((x) => x.status === "done").length;
      return { name, mt, md, pct: mt.length ? Math.round((md / mt.length) * 100) : 0 };
    });
    const heatCells = buildYearHeatmapCells(y, yearTasks);
    return (
      <>
        {pageHeader(
          `${y} Academic Performance`,
          "12-month study tracker, milestone roadmap & real daily activity heatmap",
          <div className="flex gap-2">
            <span className="inline-flex items-center gap-1 text-[11px] font-bold px-3 py-1.5 rounded-full bg-amber-500/10 border border-amber-500/20 text-amber-400">🔥 {dailyStreak} Day Streak</span>
            <span className="inline-flex items-center gap-1 text-[11px] font-bold px-3 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">⚡ {rate}% Done</span>
          </div>,
        )}
        {stats([
          ["Scheduled Tasks", String(total), "text-foreground", <span className="text-emerald-400 font-semibold">{done} Completed</span>],
          ["Completion Rate", `${rate}%`, "text-emerald-400", "", rate],
          ["Focus Hours", `${hours} hrs`, "text-blue-400", `${avgHrs} hrs/active day`],
          ["Schedule Health", yearOverdue === 0 ? "On Track" : `${yearOverdue} Overdue`, yearOverdue === 0 ? "text-emerald-400" : "text-amber-400", `${activeDays} active day${activeDays === 1 ? "" : "s"}`],
        ])}
        <div className="bg-card border border-border rounded-2xl p-4 mb-4">
          <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
            <h3 className="text-[11px] font-black uppercase tracking-widest text-muted-foreground">Annual Activity Heatmap ({y})</h3>
            <div className="flex items-center gap-1 text-[10px] text-muted-foreground">
              <span>Less</span>
              <span className="w-2.5 h-2.5 rounded-sm bg-muted" />
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500/25" />
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500/55" />
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
              <span>More</span>
            </div>
          </div>
          <div className="overflow-x-auto pb-1">
            <div className="grid grid-rows-7 grid-flow-col gap-1 w-max">
              {heatCells.map((cell) => (
                <div
                  key={cell.ymd}
                  title={cell.inYear ? `${cell.ymd}: ${cell.done}/${cell.total} completed` : ""}
                  className={`w-2.5 h-2.5 rounded-[2px] ${
                    !cell.inYear
                      ? "bg-transparent"
                      : cell.done === 0
                        ? cell.total > 0
                          ? "bg-amber-500/25"
                          : "bg-muted"
                        : cell.done === 1
                          ? "bg-emerald-500/35"
                          : cell.done < 4
                            ? "bg-emerald-500/65"
                            : "bg-emerald-500"
                  }`}
                />
              ))}
            </div>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {ms.map((x) => (
            <div key={x.name} className="bg-card border border-border rounded-2xl p-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-foreground">{x.name}</h3>
                <span className="text-xs font-semibold text-foreground">{x.md}/{x.mt.length} ({x.pct}%)</span>
              </div>
              <div className="mt-2 h-1.5 bg-muted rounded-full overflow-hidden">
                <div className="h-full bg-emerald-400 rounded-full" style={{ width: `${x.pct}%` }} />
              </div>
              <p className="text-[11px] text-muted-foreground mt-2">◎ {x.mt.length ? x.mt[0].title.slice(0, 38) : "Plan your study milestones"}</p>
            </div>
          ))}
        </div>
      </>
    );
  };

  const modalHTML = () => {
    if (!modal) return null;
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
        data-close="1"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) setModal(null);
        }}
      >
        <div className="w-full max-w-md bg-card border border-border rounded-2xl shadow-2xl p-5" onMouseDown={(e) => e.stopPropagation()}>
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-bold text-foreground">Add Task — {fmtDate(selected)}</h3>
            <button onClick={() => setModal(null)} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground"><Icon n="x" c="w-4 h-4" /></button>
          </div>
          <label className="text-xs font-medium text-muted-foreground block mb-1.5">Task title</label>
          <input
            autoFocus
            value={ntTitle}
            onChange={(e) => setNtTitle(e.target.value)}
            placeholder="e.g. Physics — Waves (Lec 5)"
            className="w-full bg-muted border border-border rounded-xl px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground/40 focus:outline-none focus:border-emerald-500/50"
          />
          <div className="grid grid-cols-2 gap-3 mt-3">
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1.5">Priority</label>
              <select
                value={ntPriority}
                onChange={(e) => setNtPriority(e.target.value as Priority)}
                className="w-full bg-muted border border-border rounded-xl px-2 py-2 text-xs text-foreground focus:outline-none"
              >
                {(["high", "medium", "low"] as Priority[]).map((p) => (
                  <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1.5">Exam</label>
              <select
                value={ntExam}
                onChange={(e) => setNtExam(e.target.value)}
                className="w-full bg-muted border border-border rounded-xl px-2 py-2 text-xs text-foreground focus:outline-none"
              >
                {MANUAL_EXAM_CHOICES.map((e) => (
                  <option key={e} value={e}>{e}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1.5">Status</label>
              <select
                value={ntStatus}
                onChange={(e) => setNtStatus(e.target.value as Status)}
                className="w-full bg-muted border border-border rounded-xl px-2 py-2 text-xs text-foreground focus:outline-none"
              >
                {(["todo", "progress", "done"] as Status[]).map((s) => (
                  <option key={s} value={s}>{STATUS_LABEL[s]}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1.5">Time</label>
              <input
                value={ntTime}
                onChange={(e) => setNtTime(e.target.value)}
                className="w-full bg-muted border border-border rounded-xl px-2 py-2 text-xs text-foreground focus:outline-none"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1.5">Date</label>
              <input
                type="date"
                value={ntDate || toYMD(selected)}
                onChange={(e) => setNtDate(e.target.value)}
                className="w-full bg-muted border border-border rounded-xl px-2 py-2 text-xs text-foreground focus:outline-none"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1.5">Duration (min)</label>
              <input
                type="number"
                min={5}
                max={480}
                value={ntDur}
                onChange={(e) => setNtDur(e.target.value)}
                className="w-full bg-muted border border-border rounded-xl px-2 py-2 text-xs text-foreground focus:outline-none"
              />
            </div>
          </div>
          <label className="text-xs font-medium text-muted-foreground block mb-1.5 mt-3">Note (optional)</label>
          <input
            value={ntNote}
            onChange={(e) => setNtNote(e.target.value)}
            placeholder="Reference, chapter, source…"
            className="w-full bg-muted border border-border rounded-xl px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground/40 focus:outline-none focus:border-emerald-500/50"
          />
          {ntMsg && <p className="mt-2 text-[11px] text-amber-400 text-center">{ntMsg}</p>}
          <button onClick={() => void saveTask()} disabled={saving} className="cp-button cp-primary w-full mt-4">
            {saving ? "Adding…" : "Add Task"}
          </button>
        </div>
      </div>
    );
  };

  if (initialLoad) return <PageSkeleton title="Planner" />;

  const content = view === "day" ? (layout === "list" ? listLayout() : layout === "table" ? tableLayout() : boardLayout()) : view === "week" ? weekView() : view === "month" ? monthView() : yearView();

  return (
    <div ref={rootRef} className={`planner-root ${dark ? "dark" : ""} min-h-screen bg-background text-foreground`}>
      <div className="w-full max-w-7xl mx-auto px-4 md:px-6 pb-10 pt-6 grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-6 items-start">
        <aside className="space-y-4 order-2 lg:order-1 lg:sticky lg:top-4">
          {calendarHTML()}
          {progressHTML()}
          {schedulerSlot()}
          {courseHTML()}
        </aside>
        <section className="space-y-4 order-1 lg:order-2 min-w-0">
          {slideBanner()}
          <div className="bg-card border border-border rounded-2xl p-2.5 shadow-xl flex flex-wrap items-center gap-2">
            <div className="flex bg-muted rounded-xl p-1">
              {(["day", "week", "month", "year"] as View[]).map((v) => (
                <button
                  key={v}
                  onClick={() => setView(v)}
                  className={`relative flex items-center justify-center px-4 sm:px-6 py-1.5 text-xs sm:text-sm font-medium rounded-lg transition-all ${view === v ? "bg-emerald-500 text-white shadow-md shadow-emerald-500/25 font-bold" : "text-muted-foreground hover:text-foreground"}`}
                >
                  {v[0].toUpperCase() + v.slice(1)}
                </button>
              ))}
            </div>
            {view === "day" && (
              <div className="flex bg-muted rounded-xl p-1 ml-auto sm:ml-0">
                {([["list", "list"], ["table", "table"], ["board", "grid"]] as Array<[Layout, IconName]>).map(([k, ic]) => (
                  <button
                    key={k}
                    onClick={() => setLayout(k)}
                    title={`${k} view`}
                    className={`p-1.5 rounded-lg transition-all ${layout === k ? "bg-background shadow text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                  >
                    <Icon n={ic} c="w-4 h-4" />
                  </button>
                ))}
              </div>
            )}
            <button
              onClick={() => openModal("todo")}
              className="cp-button cp-primary text-xs sm:text-sm px-3.5 sm:px-4 py-1.5 sm:py-2 gap-1.5 ml-auto"
            >
              <Icon n="plus" c="w-4 h-4" /> Add Task
            </button>
          </div>
          {plans.length > 1 && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground px-1">
              <span className="font-semibold">Plan:</span>
              <select
                value={planId}
                onChange={(e) => void load(e.target.value)}
                className="bg-card border border-border rounded-xl px-3 py-1.5 text-xs text-foreground focus:outline-none"
              >
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title || EXAM_DISPLAY_LABELS[String(p.exam || "").toLowerCase()] || "Study Plan"}
                  </option>
                ))}
              </select>
            </div>
          )}
          {(overdueTasks.length > 0 || reschedMsg) && (
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-amber-300 font-semibold">
                {reschedMsg || `⚠ ${overdueTasks.length} overdue task${overdueTasks.length === 1 ? "" : "s"} scheduled before today.`}
              </div>
              {overdueTasks.length > 0 && (
                <button
                  onClick={() => void handleRescheduleOverdue()}
                  disabled={reschedBusy}
                  className="text-xs font-bold px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors disabled:opacity-50"
                >
                  {reschedBusy ? "Rescheduling…" : "Reschedule from Today"}
                </button>
              )}
            </div>
          )}
          <div id="viewRoot" className="bg-card/40 border border-border rounded-2xl p-4 sm:p-5 shadow-xl">
            {content}
          </div>
        </section>
      </div>
      {modalHTML()}
    </div>
  );
}
