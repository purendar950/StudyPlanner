"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  BarChart3,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  EyeOff,
  Flame,
  ListChecks,
  PauseCircle,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Target,
  Trash2,
  TrendingUp,
  Undo2,
  X,
} from "lucide-react";
import { apiFetch, apiJson } from "@/lib/api";
import { prefetchQuizFromUrl } from "@/lib/quiz-prefetch";
import type { QuizIndexEntry } from "@/lib/catalog-server";
import { spStore } from "@/lib/sp-store";
import { getLocalProfile } from "@/lib/supabase";
import { InterfacePickerModal } from "./InterfacePickerModal";

interface ResumeStateApi {
  iface?: string;
  runMode?: string;
  activeSection?: string;
  qIdx?: number;
  answeredCount?: number;
  totalQuestions?: number;
  elapsed?: number;
  secondsLeft?: number;
}

interface AttemptRowApi {
  quizId: string;
  quizTitle?: string;
  attemptsKey: string;
  atNo: number;
  attemptCount: number;
  status?: "completed" | "in_progress";
  score: number;
  prevScore: number | null;
  totalMarks: number;
  correct: number;
  wrong: number;
  timeTaken: number;
  sections: Record<string, unknown>;
  resumeState?: ResumeStateApi;
  createdAt: string;
  rank?: number;
  totalAttempts?: number;
  percentile?: string;
  topScore?: number | null;
}

interface AttLocalMeta {
  v: 1;
  done: Record<string, { at: number; c: string; s: number }>;
  hide: Record<string, number>;
}

interface DerivedRow {
  rowKey: string;
  id: string;
  raw: AttemptRowApi;
  isPaused: boolean;
  answeredCount: number;
  totalQuestions: number;
  title: string;
  exam: string;
  examName: string;
  kind: "full" | "sec" | "sub";
  qs: number;
  time: string;
  marks: number;
  cutoff: number;
  pct: number | null;
  below: boolean;
  ms: number;
  done: { at: number; c: string; s: number } | null;
  re: { at: number; c: string; s: number } | null;
  isPaid: boolean;
  testUrl: string;
  resumeUrl: string;
}

type AttTab = "pending" | "done" | "revision" | "progress";
type SortMode = "new" | "old" | "low" | "high";

const DAY_MS = 86400000;
const REV_DAYS = 7;
const KIND_LABEL: Record<"full" | "sec" | "sub", string> = {
  full: "Full Mock",
  sec: "Sectional",
  sub: "Chapter Wise",
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function dayStart(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function fmtDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

function fmtDateTime(ms: number): string {
  const d = new Date(ms);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

function groupLabel(ms: number): string {
  const diff = Math.floor((dayStart(Date.now()) - dayStart(ms)) / DAY_MS);
  if (diff <= 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff < 7) return "This week";
  if (diff < 14) return "Last week";
  const d = new Date(ms);
  return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

function agoText(ms: number): string {
  const diff = Math.floor((dayStart(Date.now()) - dayStart(ms)) / DAY_MS);
  if (diff <= 0) return "today";
  if (diff === 1) return "yesterday";
  return `${diff} days ago`;
}

function numStr(n: number): string {
  return Number.isInteger(n) ? String(n) : String(parseFloat(n.toFixed(2)));
}

function fmtDurationShort(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function inferMeta(raw: AttemptRowApi, idxEntry?: QuizIndexEntry): Omit<DerivedRow, "rowKey" | "raw" | "isPaused" | "answeredCount" | "totalQuestions" | "pct" | "below" | "ms" | "done" | "re" | "resumeUrl"> {
  if (idxEntry) {
    const marks = idxEntry.marks || raw.totalMarks || 0;
    const cutoff = typeof idxEntry.cutoff === "number" ? idxEntry.cutoff : marks * 0.7;
    return {
      id: raw.quizId,
      title: idxEntry.title,
      exam: idxEntry.exam,
      examName: idxEntry.examName,
      kind: idxEntry.kind,
      qs: idxEntry.qs,
      time: idxEntry.time,
      marks,
      cutoff,
      isPaid: idxEntry.isPaid,
      testUrl: idxEntry.testUrl,
    };
  }
  const ak = (raw.attemptsKey || "default").toLowerCase();
  const marks = raw.totalMarks || 0;
  const partMatch = raw.quizId.match(/^(.*)-part-(\d+)$/i);
  const testUrl = partMatch
    ? `/test?id=${encodeURIComponent(partMatch[1])}&section=${encodeURIComponent(`PART-${partMatch[2]}`)}&run=practice`
    : `/test?id=${encodeURIComponent(raw.quizId)}&run=cbt`;
  return {
    id: raw.quizId,
    title: raw.quizTitle || raw.quizId.replace(/-/g, " "),
    exam: ak === "default" ? "other" : ak,
    examName: ak === "default" ? "Other" : ak === "ai-builder" ? "AI Builder" : ak.toUpperCase(),
    kind: partMatch ? "sub" : "full",
    qs: raw.correct + raw.wrong,
    time: `${Math.max(1, Math.round((raw.timeTaken || 60) / 60))} Min`,
    marks,
    cutoff: marks * 0.7,
    isPaid: false,
    testUrl,
  };
}

export function AttemptsClient({ quizIndex }: { quizIndex: Record<string, QuizIndexEntry> }) {
  const router = useRouter();
  const [username, setUsername] = useState("Guest");
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [authNeeded, setAuthNeeded] = useState(false);
  const [attempts, setAttempts] = useState<AttemptRowApi[]>([]);
  const [tab, setTab] = useState<AttTab>("pending");
  const [search, setSearch] = useState("");
  const [examFilter, setExamFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState<"all" | "full" | "sec" | "sub">("all");
  const [sort, setSort] = useState<SortMode>("new");
  const [trendExam, setTrendExam] = useState("");
  const [showAllBelowCutoffRev, setShowAllBelowCutoffRev] = useState(false);

  const [store, setStore] = useState<AttLocalMeta>({ v: 1, done: {}, hide: {} });
  const [undoInfo, setUndoInfo] = useState<{ msg: string; fn: () => void } | null>(null);
  const [pickerRow, setPickerRow] = useState<DerivedRow | null>(null);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    body: string;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => void;
  } | null>(null);

  const storeKey = `MMH_ATT_${username}`;

  const saveStore = useCallback(
    (next: AttLocalMeta) => {
      setStore(next);
      spStore.set(storeKey, JSON.stringify(next));
    },
    [storeKey]
  );

  const loadAttempts = useCallback(async (isRefetch = false) => {
    const prof = getLocalProfile();
    if (!prof?.id) {
      setAuthNeeded(true);
      setLoading(false);
      return;
    }
    const uname = prof.username || "User";
    setUsername(uname);
    setAuthNeeded(false);

    try {
      const rawMeta = spStore.get(`MMH_ATT_${uname}`);
      if (rawMeta) {
        const parsed = JSON.parse(rawMeta) as AttLocalMeta;
        if (parsed?.v === 1) setStore({ v: 1, done: parsed.done || {}, hide: parsed.hide || {} });
      }
    } catch {}

    if (isRefetch) setSyncing(true);
    try {
      const res = await apiJson<{ attempts?: AttemptRowApi[] }>("/attempts/all");
      setAttempts(res.attempts || []);
    } catch (e: unknown) {
      const status = (e as { status?: number })?.status;
      if (status === 401) setAuthNeeded(true);
    } finally {
      setLoading(false);
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    try {
      const savedTab = sessionStorage.getItem("sp_att_tab") as AttTab | null;
      if (savedTab && ["pending", "done", "revision", "progress"].includes(savedTab)) {
        setTab(savedTab);
      }
    } catch {}
    loadAttempts(false);
    const onProf = () => loadAttempts(false);
    window.addEventListener("spProfileUpdated", onProf);
    return () => window.removeEventListener("spProfileUpdated", onProf);
  }, [loadAttempts]);

  const switchTab = (next: AttTab) => {
    setTab(next);
    try {
      sessionStorage.setItem("sp_att_tab", next);
    } catch {}
  };

  const rows: DerivedRow[] = useMemo(() => {
    return attempts.map((raw) => {
      const isPaused = raw.status === "in_progress";
      const meta = inferMeta(raw, quizIndex[raw.quizId]);
      const ms = raw.createdAt ? new Date(raw.createdAt).getTime() : Date.now();
      const totalQuestions = raw.resumeState?.totalQuestions || meta.qs || raw.correct + raw.wrong;
      const answeredCount = raw.resumeState?.answeredCount ?? (raw.correct + raw.wrong);
      const pct = isPaused
        ? totalQuestions > 0
          ? Math.max(0, Math.min(100, (answeredCount / totalQuestions) * 100))
          : null
        : meta.marks > 0
          ? Math.max(0, Math.min(100, (raw.score / meta.marks) * 100))
          : null;
      const below = !isPaused && meta.marks > 0 ? raw.score < meta.cutoff : false;
      const doneEntry = !isPaused ? store.done[raw.quizId] : undefined;
      const isSameAttempt = doneEntry && doneEntry.c === raw.createdAt;
      const reEntry = doneEntry && doneEntry.c !== raw.createdAt ? doneEntry : null;

      const rRun = raw.resumeState?.runMode || "cbt";
      const rIface = raw.resumeState?.iface === "tcs" ? "tcs" : "ediquity";
      const resumeUrl = meta.testUrl
        .replace(/&run=[^&]*/i, "")
        .concat(`&run=${encodeURIComponent(rRun)}&interface=${encodeURIComponent(rIface)}&resume=1`);

      return {
        ...meta,
        rowKey: `${isPaused ? "paused" : "done"}:${raw.quizId}`,
        raw,
        isPaused,
        answeredCount,
        totalQuestions,
        pct,
        below,
        ms,
        done: isSameAttempt ? doneEntry : null,
        re: reEntry,
        resumeUrl,
      };
    });
  }, [attempts, quizIndex, store]);

  const completedRows = useMemo(() => rows.filter((r) => !r.isPaused), [rows]);
  const pausedCount = useMemo(() => rows.filter((r) => r.isPaused).length, [rows]);

  const inTab = useCallback(
    (r: DerivedRow, t: AttTab) => {
      if (t === "pending") return r.isPaused || !r.done;
      if (r.isPaused) return false;
      if (t === "done") return !!r.done;
      if (t === "revision") {
        if (store.hide[r.id]) return false;
        const ageDays = Math.floor((dayStart(Date.now()) - dayStart(r.ms)) / DAY_MS);
        if (showAllBelowCutoffRev) return !!r.done && r.below;
        return !!r.done && r.below && ageDays >= REV_DAYS;
      }
      return true;
    },
    [store.hide, showAllBelowCutoffRev]
  );

  const tabCounts = useMemo(
    () => ({
      pending: rows.filter((r) => inTab(r, "pending")).length,
      done: rows.filter((r) => inTab(r, "done")).length,
      revision: rows.filter((r) => inTab(r, "revision")).length,
    }),
    [rows, inTab]
  );

  const tabRows = useMemo(() => {
    if (tab === "progress") return completedRows;
    return rows.filter((r) => inTab(r, tab));
  }, [rows, completedRows, tab, inTab]);

  const examOptions = useMemo(() => {
    const counts = new Map<string, { id: string; label: string; n: number }>();
    for (const r of tabRows) {
      const cur = counts.get(r.exam) || { id: r.exam, label: r.examName, n: 0 };
      cur.n += 1;
      counts.set(r.exam, cur);
    }
    return Array.from(counts.values()).sort((a, b) => b.n - a.n);
  }, [tabRows]);

  const typeCounts = useMemo(() => {
    const base = examFilter === "all" ? tabRows : tabRows.filter((r) => r.exam === examFilter);
    const out: Record<"full" | "sec" | "sub", number> = { full: 0, sec: 0, sub: 0 };
    base.forEach((r) => {
      out[r.kind] += 1;
    });
    return out;
  }, [tabRows, examFilter]);

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = tabRows.filter((r) => {
      if (examFilter !== "all" && r.exam !== examFilter) return false;
      if (typeFilter !== "all" && r.kind !== typeFilter) return false;
      if (q && !r.title.toLowerCase().includes(q) && !r.examName.toLowerCase().includes(q)) return false;
      return true;
    });
    return filtered.slice().sort((a, b) => {
      if (sort === "low" || sort === "high") {
        const pa = a.pct ?? -1;
        const pb = b.pct ?? -1;
        if (pa !== pb) return sort === "low" ? pa - pb : pb - pa;
      }
      return sort === "old" ? a.ms - b.ms : b.ms - a.ms;
    });
  }, [tabRows, examFilter, typeFilter, search, sort]);

  const visiblePausedRows = useMemo(() => visibleRows.filter((r) => r.isPaused), [visibleRows]);
  const visibleCompletedRows = useMemo(() => visibleRows.filter((r) => !r.isPaused), [visibleRows]);

  const groupedRows = useMemo(() => {
    if (sort === "low" || sort === "high") {
      return [{ label: sort === "low" ? "Lowest score first" : "Highest score first", items: visibleCompletedRows, avgPct: null as number | null }];
    }
    const groups: Array<{ label: string; items: DerivedRow[]; avgPct: number | null }> = [];
    for (const r of visibleCompletedRows) {
      const gl = groupLabel(r.ms);
      let g = groups.find((x) => x.label === gl);
      if (!g) {
        g = { label: gl, items: [], avgPct: null };
        groups.push(g);
      }
      g.items.push(r);
    }
    groups.forEach((g) => {
      const pcts = g.items.map((x) => x.pct).filter((p): p is number => p !== null);
      g.avgPct = pcts.length ? Math.round(pcts.reduce((s, v) => s + v, 0) / pcts.length) : null;
    });
    return groups;
  }, [visibleCompletedRows, sort]);

  const triggerUndo = (msg: string, fn: () => void) => {
    setUndoInfo({ msg, fn });
    setTimeout(() => {
      setUndoInfo((cur) => (cur?.msg === msg ? null : cur));
    }, 5000);
  };

  const handleMarkDone = (r: DerivedRow) => {
    const prev = store;
    const next: AttLocalMeta = {
      ...store,
      done: { ...store.done, [r.id]: { at: Date.now(), c: r.raw.createdAt, s: r.raw.score } },
    };
    saveStore(next);
    triggerUndo(`Moved "${r.title}" to Analysis Done`, () => saveStore(prev));
  };

  const handleUndoDone = (r: DerivedRow) => {
    const prev = store;
    const nextDone = { ...store.done };
    delete nextDone[r.id];
    saveStore({ ...store, done: nextDone });
    triggerUndo(`Moved "${r.title}" back to Attempted`, () => saveStore(prev));
  };

  const handleHideRevision = (r: DerivedRow) => {
    const prev = store;
    saveStore({ ...store, hide: { ...store.hide, [r.id]: 1 } });
    triggerUndo(`Hidden "${r.title}" from Revision`, () => saveStore(prev));
  };

  const handleReattemptClick = (r: DerivedRow) => {
    prefetchQuizFromUrl(r.testUrl);
    const body = r.isPaused
      ? `Start "${r.title}" fresh? Your paused progress will be reset.`
      : `Reattempt "${r.title}"? Your previous cached attempt on this device will be reset while history stays saved.`;
    setConfirmState({
      title: "Reattempt Mock?",
      body,
      confirmLabel: "Continue",
      onConfirm: () => {
        spStore.remove(`result_${username}_${r.id}`);
        spStore.remove(`qsum_${username}_${r.id}`);
        spStore.remove(`state_${username}_${r.id}`);
        spStore.remove(`stream_${username}_${r.id}`);
        setConfirmState(null);
        setPickerRow(r);
      },
    });
  };

  const handleDiscardPaused = (r: DerivedRow) => {
    setConfirmState({
      title: "Discard Paused Test?",
      body: `Discard paused progress for "${r.title}"? This cannot be undone.`,
      confirmLabel: "Discard",
      danger: true,
      onConfirm: async () => {
        setConfirmState(null);
        try {
          await apiFetch(`/attempts/progress?quiz_id=${encodeURIComponent(r.id)}`, { method: "DELETE" });
          spStore.remove(`state_${username}_${r.id}`);
          setAttempts((prev) => prev.filter((x) => !(x.quizId === r.id && x.status === "in_progress")));
        } catch {}
      },
    });
  };

  // Progress Analytics calculations
  const progressStats = useMemo(() => {
    const today = dayStart(Date.now());
    const weekCount = visibleRows.filter((r) => r.ms >= today - 6 * DAY_MS).length;
    const nowD = new Date();
    const monthCount = visibleRows.filter((r) => {
      const d = new Date(r.ms);
      return d.getMonth() === nowD.getMonth() && d.getFullYear() === nowD.getFullYear();
    }).length;
    const doneCount = visibleRows.filter((r) => !!r.done).length;
    const scored = visibleRows.filter((r) => r.pct !== null);
    const avgPct = scored.length ? Math.round(scored.reduce((s, r) => s + (r.pct || 0), 0) / scored.length) : 0;
    const cleared = scored.filter((r) => !r.below).length;

    const daysMap: Record<number, number> = {};
    visibleRows.forEach((r) => {
      const k = dayStart(r.ms);
      daysMap[k] = (daysMap[k] || 0) + 1;
    });
    let streak = 0;
    let d0 = daysMap[today] ? today : today - DAY_MS;
    while (daysMap[d0]) {
      streak++;
      d0 -= DAY_MS;
    }

    // Group scored by exam for Trend SVG (2+ tests needed)
    const byExam = new Map<string, DerivedRow[]>();
    scored.forEach((r) => {
      const list = byExam.get(r.exam) || [];
      list.push(r);
      byExam.set(r.exam, list);
    });
    const trendExams = Array.from(byExam.entries())
      .filter(([, arr]) => arr.length >= 2)
      .sort((a, b) => b[1].length - a[1].length)
      .map(([ex]) => ex);

    const activeTrendExam = trendExams.includes(trendExam) ? trendExam : trendExams[0] || "";
    const trendSeries = activeTrendExam
      ? (byExam.get(activeTrendExam) || []).slice().sort((a, b) => a.ms - b.ms).slice(-15)
      : [];

    // 12-Week Activity Heatmap
    const rawStart = today - (12 * 7 - 1) * DAY_MS;
    const startMs = rawStart - (((new Date(rawStart).getDay() + 6) % 7) * DAY_MS);
    const heatCells: Array<{ ts: number; n: number; level: number }> = [];
    let heatTotal = 0;
    for (let ts = startMs; ts <= today; ts += DAY_MS) {
      const n = daysMap[ts] || 0;
      heatTotal += n;
      heatCells.push({ ts, n, level: Math.min(n, 4) });
    }

    const sortedBest = scored.slice().sort((a, b) => (b.pct || 0) - (a.pct || 0));

    return {
      total: visibleRows.length,
      weekCount,
      monthCount,
      avgPct,
      streak,
      donePct: visibleRows.length ? Math.round((doneCount / visibleRows.length) * 100) : 0,
      cleared,
      scoredCount: scored.length,
      cutPct: scored.length ? Math.round((cleared / scored.length) * 100) : 0,
      byExam,
      trendExams,
      activeTrendExam,
      trendSeries,
      heatCells,
      heatTotal,
      best: sortedBest.slice(0, 3),
      needsWork: sortedBest.slice(-3).reverse(),
    };
  }, [visibleRows, trendExam]);

  if (loading) {
    return (
      <div className="sp-container">
        <div className="sp-card" style={{ padding: 28, textAlign: "center" }}>
          Loading your attempted tests...
        </div>
      </div>
    );
  }

  if (authNeeded) {
    return (
      <div className="sp-container">
        <div className="sp-card" style={{ maxWidth: 460, margin: "40px auto", textAlign: "center", display: "grid", gap: 12 }}>
          <ClipboardCheck size={36} style={{ margin: "0 auto", color: "var(--primary)" }} />
          <h2 style={{ margin: 0 }}>Login Required</h2>
          <p style={{ margin: 0, color: "var(--muted)", fontSize: 13.5 }}>
            Sign in to view your Attempted tests, Analysis status, Revision queue, and Progress analytics across devices.
          </p>
          <button
            type="button"
            className="sp-btn sp-btn-primary"
            onClick={() => window.dispatchEvent(new Event("spOpenAuth"))}
          >
            Login / Sign Up
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="sp-container att-wrap">
      {/* Header */}
      <div className="att-hdr">
        <div className="att-hdr-l">
          <Link href="/" className="att-back" aria-label="Back to Home">
            <ArrowLeft size={18} />
          </Link>
          <div>
            <h1 className="att-title">My Attempts</h1>
            <div className="att-sub">
              {rows.length
                ? [
                    completedRows.length ? `${completedRows.length} completed` : "",
                    pausedCount ? `${pausedCount} paused` : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : "All your attempted tests"}
            </div>
          </div>
        </div>
        <button
          type="button"
          className="sp-btn"
          disabled={syncing}
          onClick={() => loadAttempts(true)}
        >
          <RefreshCw size={14} className={syncing ? "animate-spin" : ""} />
          {syncing ? "Refreshing..." : "Refetch Attempts"}
        </button>
      </div>

      {/* Tools + Filters */}
      {rows.length > 0 && (
        <div className="att-tools">
          {tab !== "progress" && (
            <div className="mmh-search-box" style={{ marginBottom: 0 }}>
              <Search size={15} className="mmh-search-ico" />
              <input
                type="text"
                className="mmh-search-input"
                placeholder="Search attempted tests..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && (
                <button type="button" className="mmh-search-clr" onClick={() => setSearch("")}>
                  <X size={14} />
                </button>
              )}
            </div>
          )}

          <div className="att-chips-row">
            <button
              type="button"
              className={`att-chip ${examFilter === "all" ? "is-on" : ""}`}
              onClick={() => setExamFilter("all")}
            >
              All exams <span>{tabRows.length}</span>
            </button>
            {examOptions.map((ex) => (
              <button
                key={ex.id}
                type="button"
                className={`att-chip ${examFilter === ex.id ? "is-on" : ""}`}
                onClick={() => setExamFilter(ex.id)}
              >
                {ex.label} <span>{ex.n}</span>
              </button>
            ))}
          </div>

          <div className="att-chips-bar">
            <div className="att-chips-row" style={{ flex: 1 }}>
              <button
                type="button"
                className={`att-chip ${typeFilter === "all" ? "is-on" : ""}`}
                onClick={() => setTypeFilter("all")}
              >
                All types
              </button>
              {(["full", "sec", "sub"] as const)
                .filter((k) => typeCounts[k] > 0)
                .map((k) => (
                  <button
                    key={k}
                    type="button"
                    className={`att-chip ${typeFilter === k ? "is-on" : ""}`}
                    onClick={() => setTypeFilter(k)}
                  >
                    {KIND_LABEL[k]} <span>{typeCounts[k]}</span>
                  </button>
                ))}
            </div>

            {tab !== "progress" && (
              <select
                className="att-sort-sel"
                value={sort}
                onChange={(e) => setSort(e.target.value as SortMode)}
                aria-label="Sort attempts"
              >
                <option value="new">Newest</option>
                <option value="old">Oldest</option>
                <option value="low">Lowest score</option>
                <option value="high">Highest score</option>
              </select>
            )}
          </div>
        </div>
      )}

      {/* List Tabs */}
      {tab !== "progress" ? (
        <>
          {tab === "pending" && visiblePausedRows.length > 0 && (
            <div className="att-banner is-warn">
              <PauseCircle size={18} style={{ color: "var(--amber)", flexShrink: 0 }} />
              <div style={{ flex: 1 }}>
                <b>
                  {visiblePausedRows.length} {visiblePausedRows.length === 1 ? "test is" : "tests are"} paused / in progress
                </b>
                <span> · Tap <b>Continue</b> to resume right where you left off</span>
              </div>
            </div>
          )}

          {tab === "pending" && visibleCompletedRows.length > 0 && (
            <div className="att-banner">
              <Clock size={18} style={{ color: "var(--primary)", flexShrink: 0 }} />
              <div style={{ flex: 1 }}>
                <b>{visibleCompletedRows.length} {visibleCompletedRows.length === 1 ? "test is" : "tests are"} waiting for analysis</b>
                <span> · Analyse mistakes, then tap <b>Mark Done</b></span>
              </div>
              {visibleCompletedRows.length > 1 && sort !== "old" && (
                <button type="button" className="sp-btn" style={{ padding: "5px 10px", fontSize: 12 }} onClick={() => setSort("old")}>
                  Oldest first
                </button>
              )}
            </div>
          )}

          {tab === "done" && completedRows.length > 0 && (
            <div className="att-banner is-ok">
              <CheckCircle2 size={18} style={{ color: "var(--emerald)", flexShrink: 0 }} />
              <div style={{ flex: 1 }}>
                <b>{tabCounts.done} of {completedRows.length} completed attempts analysed</b>
                <span> · {Math.round((tabCounts.done / Math.max(1, completedRows.length)) * 100)}% analysis completion</span>
              </div>
            </div>
          )}

          {tab === "revision" && completedRows.length > 0 && (
            <div className="att-banner is-warn">
              <RotateCcw size={18} style={{ color: "var(--amber)", flexShrink: 0 }} />
              <div style={{ flex: 1 }}>
                <b>Spaced-Repetition Revision Queue</b>
                <span>
                  {showAllBelowCutoffRev
                    ? " · Showing all below-cutoff analysed tests"
                    : ` · Analysed tests below cutoff & ${REV_DAYS}+ days old`}
                </span>
              </div>
              <button
                type="button"
                className="sp-btn"
                style={{ padding: "5px 10px", fontSize: 12 }}
                onClick={() => setShowAllBelowCutoffRev((v) => !v)}
              >
                {showAllBelowCutoffRev ? `7+ Days Only` : "Show All Below Cutoff"}
              </button>
            </div>
          )}

          {visibleRows.length === 0 ? (
            <div className="sp-card" style={{ textAlign: "center", padding: 36, display: "grid", gap: 10 }}>
              <ClipboardCheck size={34} style={{ margin: "0 auto", color: "var(--muted)" }} />
              <h3 style={{ margin: 0 }}>
                {rows.length === 0
                  ? "No attempts recorded yet"
                  : tab === "done"
                    ? "Nothing marked done yet"
                    : tab === "revision"
                      ? "No reattempt suggestions yet"
                      : "All caught up!"}
              </h3>
              <p style={{ margin: 0, color: "var(--muted)", fontSize: 13.5 }}>
                {rows.length === 0
                  ? "Attempt a mock test and it will automatically sync here."
                  : tab === "done"
                    ? 'After reviewing a test, click "Mark Done" on its card.'
                    : tab === "revision"
                      ? 'Analysed mocks below cutoff appear here 7 days later (or click "Show All Below Cutoff").'
                      : "Try another search or filter."}
              </p>
              {rows.length === 0 && (
                <div>
                  <Link href="/exams?b=ssc" className="sp-btn sp-btn-primary">Browse Exams</Link>
                </div>
              )}
            </div>
          ) : (
            <div style={{ display: "grid", gap: 16 }}>
              {tab === "pending" && visiblePausedRows.length > 0 && (
                <div style={{ display: "grid", gap: 10 }}>
                  <div className="att-group-hd">
                    <span>Continue Paused Tests</span>
                    <em>
                      {visiblePausedRows.length} {visiblePausedRows.length === 1 ? "test" : "tests"}
                    </em>
                  </div>

                  {visiblePausedRows.map((r) => {
                    const progPct = r.totalQuestions > 0 ? Math.min(100, Math.round((r.answeredCount / r.totalQuestions) * 100)) : 0;
                    return (
                      <div key={r.rowKey} className="sp-card att-card is-paused">
                        <div className="att-card-top">
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div className="att-tag">
                              <span>{r.examName}</span>
                              <i>•</i>
                              <span>{KIND_LABEL[r.kind]}</span>
                              <i>•</i>
                              <span className="att-badge-paused">PAUSED</span>
                            </div>
                            <div className="att-card-title">
                              {r.title}{" "}
                              <span className={`sp-badge ${r.isPaid ? "sp-badge-pro" : "sp-badge-free"}`}>
                                {r.isPaid ? "PRO" : "FREE"}
                              </span>
                            </div>
                            <div className="att-card-meta">
                              <span>
                                <ListChecks size={13} /> {r.answeredCount} / {r.totalQuestions} Qs answered
                              </span>
                              <span>
                                <Clock size={13} /> {fmtDurationShort(r.raw.timeTaken)} used
                              </span>
                              <span style={{ color: "var(--emerald)", fontWeight: 700 }}>{r.raw.correct} Right</span>
                              <span style={{ color: "var(--rose)", fontWeight: 700 }}>{r.raw.wrong} Wrong</span>
                            </div>
                          </div>

                          <div className="att-card-acts">
                            <Link
                              href={r.resumeUrl}
                              className="sp-btn att-btn-continue"
                              style={{ padding: "7px 14px", fontSize: 12.5 }}
                              onClick={() => prefetchQuizFromUrl(r.testUrl)}
                            >
                              <Play size={13} fill="currentColor" /> CONTINUE
                            </Link>
                            <button
                              type="button"
                              className="sp-btn"
                              style={{ padding: "7px 12px", fontSize: 12.5 }}
                              onClick={() => handleReattemptClick(r)}
                            >
                              RESTART
                            </button>
                          </div>
                        </div>

                        <div className="att-score-row">
                          <div className="att-bar-bg">
                            <div className="att-bar-fill is-paused" style={{ width: `${progPct}%` }} />
                          </div>
                          <div className="att-score-txt">{progPct}% completed</div>
                        </div>

                        <div className="att-card-foot">
                          <span className="att-when">
                            <Calendar size={12} />
                            Paused on {fmtDateTime(r.ms)}
                          </span>
                          <button type="button" className="att-foot-btn" onClick={() => handleDiscardPaused(r)}>
                            <Trash2 size={12} /> Discard
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {groupedRows.map((grp) => (
                <div key={grp.label} style={{ display: "grid", gap: 10 }}>
                  <div className="att-group-hd">
                    <span>{grp.label}</span>
                    <em>
                      {grp.items.length} {grp.items.length === 1 ? "test" : "tests"}
                      {grp.avgPct !== null ? ` · avg ${grp.avgPct}%` : ""}
                    </em>
                  </div>

                  {grp.items.map((r) => {
                    const cutLeft = r.marks > 0 ? Math.max(0, Math.min(100, (r.cutoff / r.marks) * 100)) : 70;
                    const barPct = r.pct ?? 0;
                    const prevDelta =
                      r.raw.prevScore !== null && r.raw.prevScore !== undefined
                        ? r.raw.score - r.raw.prevScore
                        : null;

                    return (
                      <div key={r.rowKey} className="sp-card att-card">
                        <div className="att-card-top">
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div className="att-tag">
                              <span>{r.examName}</span>
                              <i>•</i>
                              <span>{KIND_LABEL[r.kind]}</span>
                              {r.raw.attemptCount > 1 && (
                                <>
                                  <i>•</i>
                                  <span>Attempt #{r.raw.attemptCount}</span>
                                </>
                              )}
                            </div>
                            <div className="att-card-title">
                              {r.title}{" "}
                              <span className={`sp-badge ${r.isPaid ? "sp-badge-pro" : "sp-badge-free"}`}>
                                {r.isPaid ? "PRO" : "FREE"}
                              </span>
                            </div>
                            <div className="att-card-meta">
                              <span><ListChecks size={13} /> {r.qs} Qs</span>
                              <span><Clock size={13} /> {r.time}</span>
                              {r.marks > 0 && <span><Target size={13} /> {numStr(r.marks)} Marks</span>}
                              {r.raw.rank && r.raw.totalAttempts ? (
                                <span style={{ color: "var(--primary)", fontWeight: 700 }}>
                                  {r.raw.attemptCount > 1 ? "1st Rank" : "Rank"} #{r.raw.rank}/{r.raw.totalAttempts} · {r.raw.percentile}%ile
                                </span>
                              ) : null}
                              {typeof r.raw.topScore === "number" && (
                                <span style={{ color: "var(--emerald)", fontWeight: 700 }}>
                                  Top: {numStr(r.raw.topScore)}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="att-card-acts">
                            <Link
                              href={`${r.testUrl}${r.testUrl.includes("?") ? "&" : "?"}view=analysis`}
                              className="sp-btn sp-btn-primary"
                              style={{ padding: "7px 12px", fontSize: 12.5 }}
                              onClick={() => prefetchQuizFromUrl(r.testUrl)}
                            >
                              ANALYSIS
                            </Link>
                            <button
                              type="button"
                              className="sp-btn"
                              style={{ padding: "7px 12px", fontSize: 12.5 }}
                              onClick={() => handleReattemptClick(r)}
                            >
                              REATTEMPT
                            </button>
                          </div>
                        </div>

                        {r.re && tab === "pending" && (
                          <div className="att-re-chip">
                            <RotateCcw size={12} /> Re-attempted · was {numStr(r.re.s)}
                            {prevDelta !== null && prevDelta !== 0 && (
                              <b style={{ color: prevDelta > 0 ? "var(--emerald)" : "var(--rose)" }}>
                                {prevDelta > 0 ? ` ▲ ${numStr(prevDelta)}` : ` ▼ ${numStr(Math.abs(prevDelta))}`}
                              </b>
                            )}
                          </div>
                        )}

                        {r.marks > 0 ? (
                          <div className="att-score-row">
                            <div className="att-bar-bg">
                              <div
                                className={`att-bar-fill ${!r.below ? "is-pass" : "is-warn"}`}
                                style={{ width: `${barPct}%` }}
                              />
                              <div className="att-cutoff-mark" style={{ left: `${cutLeft}%` }} title={`Cutoff ${numStr(r.cutoff)}`} />
                            </div>
                            <div className="att-score-txt">
                              {numStr(r.raw.score)} / {numStr(r.marks)}
                            </div>
                          </div>
                        ) : (
                          <div style={{ fontSize: 13, fontWeight: 700 }}>Score: {numStr(r.raw.score)}</div>
                        )}

                        <div className="att-card-foot">
                          <span className="att-when">
                            <Calendar size={12} />
                            {tab === "revision" ? `Below cutoff · ${agoText(r.ms)}` : `Attempted on ${fmtDateTime(r.ms)}`}
                          </span>

                          {tab === "done" ? (
                            <button type="button" className="att-foot-btn is-done" onClick={() => handleUndoDone(r)}>
                              <Check size={13} /> Done
                            </button>
                          ) : tab === "revision" ? (
                            <button type="button" className="att-foot-btn" onClick={() => handleHideRevision(r)}>
                              <EyeOff size={13} /> Hide
                            </button>
                          ) : (
                            <button type="button" className="att-foot-btn" onClick={() => handleMarkDone(r)}>
                              Mark Done
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        /* Progress Analytics Tab */
        <div style={{ display: "grid", gap: 14 }}>
          {visibleRows.length === 0 ? (
            <div className="sp-card" style={{ textAlign: "center", padding: 36 }}>
              <h3>No attempts matching current filters</h3>
              <p style={{ color: "var(--muted)", fontSize: 13.5 }}>Attempt tests to unlock score trends, cutoff tracking, and your 12-week heatmap.</p>
            </div>
          ) : (
            <>
              <div className="att-stats-grid">
                <div className="att-stat"><b>{progressStats.total}</b><span>Total attempts</span></div>
                <div className="att-stat"><b>{progressStats.weekCount}</b><span>Last 7 days</span></div>
                <div className="att-stat"><b>{progressStats.monthCount}</b><span>This month</span></div>
                <div className="att-stat"><b style={{ color: "var(--primary)" }}>{progressStats.avgPct}%</b><span>Average score</span></div>
                <div className="att-stat"><b style={{ color: "var(--amber)" }}><Flame size={15} style={{ verticalAlign: "-2px" }} /> {progressStats.streak}d</b><span>Current streak</span></div>
                <div className="att-stat"><b style={{ color: "var(--emerald)" }}>{progressStats.donePct}%</b><span>Analysis done</span></div>
              </div>

              <div className="att-pg-grid">
                {/* Trend Chart */}
                <section className="sp-card att-span2">
                  <div className="att-panel-h">
                    <span><TrendingUp size={15} style={{ verticalAlign: "-2px" }} /> Score Trend</span>
                    <small>% of total marks</small>
                  </div>
                  {progressStats.trendExams.length > 0 ? (
                    <>
                      <div className="att-chips-row" style={{ marginBottom: 10 }}>
                        {progressStats.trendExams.map((ex) => (
                          <button
                            key={ex}
                            type="button"
                            className={`att-chip ${progressStats.activeTrendExam === ex ? "is-on" : ""}`}
                            onClick={() => setTrendExam(ex)}
                          >
                            {ex.toUpperCase()} <span>{progressStats.byExam.get(ex)?.length || 0}</span>
                          </button>
                        ))}
                      </div>
                      <TrendChart series={progressStats.trendSeries} />
                    </>
                  ) : (
                    <div style={{ fontSize: 13, color: "var(--muted)", padding: "14px 0" }}>
                      Attempt 2 or more tests in the same exam to plot your score trend.
                    </div>
                  )}
                </section>

                {/* Cutoff Tracker */}
                <section className="sp-card">
                  <div className="att-panel-h">
                    <span>Cutoff Tracker</span>
                    <small>{progressStats.cleared} / {progressStats.scoredCount} cleared</small>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12 }}>
                    <div className="att-pct-pill">{progressStats.cutPct}%</div>
                    <div style={{ fontSize: 12.5, color: "var(--muted)" }}>tests scored at or above cutoff (70% default)</div>
                  </div>
                  <div style={{ display: "grid", gap: 8 }}>
                    {Array.from(progressStats.byExam.entries()).map(([ex, list]) => {
                      const c = list.filter((r) => !r.below).length;
                      const p = Math.round((c / list.length) * 100);
                      return (
                        <div key={ex} style={{ display: "grid", gridTemplateColumns: "82px 1fr 44px", alignItems: "center", gap: 8, fontSize: 12 }}>
                          <span style={{ fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ex.toUpperCase()}</span>
                          <div className="att-bar-bg" style={{ height: 6 }}>
                            <div className="att-bar-fill is-pass" style={{ width: `${p}%` }} />
                          </div>
                          <b style={{ textAlign: "right" }}>{c}/{list.length}</b>
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* 12-Week Activity Heatmap */}
                <section className="sp-card">
                  <div className="att-panel-h">
                    <span>Activity</span>
                    <small>last 12 weeks · {progressStats.heatTotal} tests</small>
                  </div>
                  <div className="att-heat">
                    {progressStats.heatCells.map((c) => (
                      <i
                        key={c.ts}
                        className={`h${c.level}`}
                        title={`${fmtDate(c.ts)}: ${c.n} test${c.n === 1 ? "" : "s"}`}
                      />
                    ))}
                  </div>
                  <div className="att-heat-legend">
                    <span>Less</span>
                    <i className="h0" /><i className="h1" /><i className="h2" /><i className="h3" /><i className="h4" />
                    <span>More</span>
                  </div>
                </section>

                {/* Best & Needs Work */}
                <section className="sp-card">
                  <div className="att-panel-h"><span>Best Scores</span></div>
                  <div style={{ display: "grid", gap: 8 }}>
                    {progressStats.best.map((r) => (
                      <Link key={r.id} href={`${r.testUrl}${r.testUrl.includes("?") ? "&" : "?"}view=analysis`} className="att-rank-li">
                        <div>
                          <b>{r.title}</b>
                          <span>{r.examName} · {fmtDate(r.ms)}</span>
                        </div>
                        <em style={{ color: r.below ? "var(--amber)" : "var(--emerald)" }}>{Math.round(r.pct || 0)}%</em>
                      </Link>
                    ))}
                  </div>
                </section>

                <section className="sp-card">
                  <div className="att-panel-h"><span>Needs Work</span></div>
                  <div style={{ display: "grid", gap: 8 }}>
                    {progressStats.needsWork.map((r) => (
                      <Link key={r.id} href={`${r.testUrl}${r.testUrl.includes("?") ? "&" : "?"}view=analysis`} className="att-rank-li">
                        <div>
                          <b>{r.title}</b>
                          <span>{r.examName} · {fmtDate(r.ms)}</span>
                        </div>
                        <em style={{ color: r.below ? "var(--rose)" : "var(--emerald)" }}>{Math.round(r.pct || 0)}%</em>
                      </Link>
                    ))}
                  </div>
                </section>
              </div>
            </>
          )}
        </div>
      )}

      {/* Bottom Dock Tabs */}
      <nav className="att-dock" aria-label="My Attempts tabs">
        <button type="button" className={`att-tab ${tab === "pending" ? "is-on" : ""}`} onClick={() => switchTab("pending")}>
          <ClipboardCheck size={17} />
          <span>Attempted</span>
          {tabCounts.pending > 0 && <b className="att-badge">{tabCounts.pending > 99 ? "99+" : tabCounts.pending}</b>}
        </button>
        <button type="button" className={`att-tab ${tab === "done" ? "is-on" : ""}`} onClick={() => switchTab("done")}>
          <CheckCircle2 size={17} />
          <span>Analysis Done</span>
          {tabCounts.done > 0 && <b className="att-badge">{tabCounts.done > 99 ? "99+" : tabCounts.done}</b>}
        </button>
        <button type="button" className={`att-tab ${tab === "revision" ? "is-on" : ""}`} onClick={() => switchTab("revision")}>
          <RotateCcw size={17} />
          <span>Revision</span>
          {tabCounts.revision > 0 && <b className="att-badge">{tabCounts.revision > 99 ? "99+" : tabCounts.revision}</b>}
        </button>
        <button type="button" className={`att-tab ${tab === "progress" ? "is-on" : ""}`} onClick={() => switchTab("progress")}>
          <BarChart3 size={17} />
          <span>Progress</span>
        </button>
      </nav>

      {/* Undo Toast */}
      {undoInfo && (
        <div className="att-undo-toast">
          <span>{undoInfo.msg}</span>
          <button
            type="button"
            onClick={() => {
              undoInfo.fn();
              setUndoInfo(null);
            }}
          >
            <Undo2 size={13} /> UNDO
          </button>
        </div>
      )}

      {/* Confirmation Modal */}
      {confirmState && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 140,
            background: "rgba(15,23,42,0.62)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
        >
          <div className="sp-card" style={{ maxWidth: 400, width: "100%", display: "grid", gap: 12 }}>
            <h3 style={{ margin: 0 }}>{confirmState.title}</h3>
            <p style={{ margin: 0, fontSize: 13.5, color: "var(--muted)", lineHeight: 1.5 }}>{confirmState.body}</p>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" className="sp-btn" onClick={() => setConfirmState(null)}>
                Cancel
              </button>
              <button
                type="button"
                className={confirmState.danger ? "sp-btn" : "sp-btn sp-btn-primary"}
                style={confirmState.danger ? { background: "var(--rose)", borderColor: "var(--rose)", color: "#fff" } : undefined}
                onClick={confirmState.onConfirm}
              >
                {confirmState.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reattempt Interface Picker */}
      {pickerRow && (
        <InterfacePickerModal
          open={true}
          title={pickerRow.title}
          onClose={() => setPickerRow(null)}
          onConfirm={({ iface, runMode, mins }) => {
            try {
              const pSp = new URLSearchParams(pickerRow.testUrl.split("?")[1] || "");
              sessionStorage.setItem(
                "sp_test_preview",
                JSON.stringify({
                  id: pSp.get("id") || pickerRow.id,
                  section: pSp.get("section") || "",
                  title: pickerRow.title,
                  qs: Number(pickerRow.qs) || 0,
                  marks: Number(pickerRow.marks) || 0,
                  mins: mins > 0 ? mins : parseInt(String(pickerRow.time || ""), 10) || 0,
                })
              );
            } catch {
              // ignore storage errors
            }
            prefetchQuizFromUrl(pickerRow.testUrl);
            const target = pickerRow.testUrl
              .replace(/&run=[^&]*/i, "")
              .concat(`&run=${runMode}&interface=${iface}&mode=reattempt`)
              .concat(mins > 0 ? `&mins=${mins}` : "");
            setPickerRow(null);
            router.push(target);
          }}
        />
      )}
    </div>
  );
}

function TrendChart({ series }: { series: DerivedRow[] }) {
  const W = 640;
  const H = 190;
  const pl = 34;
  const pr = 14;
  const pt = 14;
  const pb = 26;
  const n = series.length;
  const x = (i: number) => pl + (n === 1 ? 0 : (i * (W - pl - pr)) / (n - 1));
  const y = (p: number) => pt + ((100 - p) * (H - pt - pb)) / 100;
  const cutP = series.reduce((s, r) => s + (r.marks > 0 ? (r.cutoff / r.marks) * 100 : 70), 0) / n;
  const pts = series.map((r, i) => `${x(i).toFixed(1)},${y(r.pct || 0).toFixed(1)}`);
  const area = `M${pts[0]} L${pts.join(" L")} L${x(n - 1).toFixed(1)},${y(0)} L${x(0).toFixed(1)},${y(0)} Z`;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="att-trend-svg">
      {[0, 25, 50, 75, 100].map((p) => (
        <g key={p}>
          <line x1={pl} x2={W - pr} y1={y(p)} y2={y(p)} stroke="var(--border)" strokeDasharray="3 3" />
          <text x={pl - 6} y={y(p) + 3.5} textAnchor="end" fontSize="10" fill="var(--muted)">{p}</text>
        </g>
      ))}
      <path d={area} fill="color-mix(in srgb, var(--primary) 16%, transparent)" />
      <polyline points={pts.join(" ")} fill="none" stroke="var(--primary)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <line x1={pl} x2={W - pr} y1={y(cutP)} y2={y(cutP)} stroke="var(--amber)" strokeWidth="1.5" strokeDasharray="5 4" />
      <text x={pl + 6} y={y(cutP) - 5} fontSize="10.5" fontWeight="700" fill="var(--amber)">cutoff {Math.round(cutP)}%</text>
      {series.map((r, i) => (
        <g key={r.id + i}>
          <circle
            cx={x(i)}
            cy={y(r.pct || 0)}
            r="4.2"
            fill={r.below ? "var(--amber)" : "var(--emerald)"}
            stroke="var(--surface)"
            strokeWidth="1.5"
          >
            <title>{`${r.title}: ${Math.round(r.pct || 0)}%`}</title>
          </circle>
          {(i === 0 || i === n - 1 || n <= 7) && (
            <text x={x(i)} y={H - 7} textAnchor="middle" fontSize="10" fill="var(--muted)">
              {fmtDate(r.ms)}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}
