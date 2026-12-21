"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Check, Loader2, Lock, Search, X } from "lucide-react";
import type { MockKind } from "@/lib/mock-scheduler";
import {
  PLANNER_EXAM_CHOICES,
  addSelectedMocks,
  getMockOptions,
  type MockOptions,
} from "@/lib/planner-client";

const KINDS: MockKind[] = ["full", "sectional", "chapter", "topic"];
const KIND_LABEL: Record<MockKind, string> = {
  full: "Full",
  sectional: "Sectional",
  chapter: "Chapter-wise",
  topic: "Topic-wise",
};

type ExistingKeyItem = { quizId?: string; section?: string; title?: string };

export type MockBrowserModalProps = {
  open: boolean;
  onClose: () => void;
  planId: string;
  initialExam: string;
  initialBoard: string;
  initialKind?: MockKind;
  initialStartDate?: string;
  cachedOptions?: MockOptions | null;
  existingTasks?: ExistingKeyItem[];
  onAdded: (count: number) => void;
};

type CatalogItem = MockOptions[MockKind][number];

function itemKey(kind: MockKind, id: string, section: string): string {
  return `${kind}|${id}|${(section || "").trim().toLowerCase()}`;
}

export function MockBrowserModal({
  open,
  onClose,
  planId,
  initialExam,
  initialBoard,
  initialKind = "full",
  initialStartDate,
  cachedOptions,
  existingTasks = [],
  onAdded,
}: MockBrowserModalProps) {
  const [exam, setExam] = useState(initialExam || "cgl");
  const [board, setBoard] = useState(initialBoard || "ssc");
  const [kind, setKind] = useState<MockKind>(initialKind);
  const [options, setOptions] = useState<MockOptions | null>(cachedOptions || null);
  const [loading, setLoading] = useState(false);
  const [loadErr, setLoadErr] = useState("");
  const [search, setSearch] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "available" | "free">("all");
  const [sectionFilter, setSectionFilter] = useState("all");
  const [selectedMap, setSelectedMap] = useState<Record<string, CatalogItem>>({});

  // Scheduling controls
  const todayStr = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [startDate, setStartDate] = useState(initialStartDate || todayStr);
  const [sameDay, setSameDay] = useState(false);
  const [perDay, setPerDay] = useState(1);
  const [days, setDays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState("");
  const [msgOk, setMsgOk] = useState(false);

  // Sync props when opened
  useEffect(() => {
    if (!open) return;
    setExam(initialExam || "cgl");
    setBoard(initialBoard || "ssc");
    setKind(initialKind || "full");
    setStartDate(initialStartDate && initialStartDate >= todayStr ? initialStartDate : todayStr);
    setSearch("");
    setSectionFilter("all");
    setMsg("");
    setLoadErr("");
    setSelectedMap({});
    if (cachedOptions && exam === initialExam && board === initialBoard) {
      setOptions(cachedOptions);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialExam, initialBoard, initialKind, initialStartDate]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // Load mock catalog whenever modal opens or exam/board changes
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    setLoadErr("");
    void getMockOptions(exam, board)
      .then((res) => {
        if (!alive) return;
        setOptions(res);
      })
      .catch((e) => {
        if (!alive) return;
        setLoadErr(e instanceof Error ? e.message : "Failed to load mocks.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, exam, board]);

  const scheduledKeys = useMemo(() => {
    const s = new Set<string>();
    for (const t of existingTasks) {
      if (t.quizId) s.add(`${t.quizId}|${(t.section || "").trim().toLowerCase()}`);
    }
    return s;
  }, [existingTasks]);

  const isScheduled = (it: CatalogItem): boolean =>
    scheduledKeys.has(`${it.id}|${(it.section || "").trim().toLowerCase()}`);

  const activeList = useMemo(() => options?.[kind] || [], [options, kind]);

  const sectionChoices = useMemo(() => {
    const secs = new Set<string>();
    for (const it of activeList) {
      if (it.section) secs.add(it.section);
    }
    return Array.from(secs).sort();
  }, [activeList]);

  useEffect(() => {
    setSectionFilter("all");
  }, [kind, exam]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeList.filter((it) => {
      if (filterMode === "available" && isScheduled(it)) return false;
      if (filterMode === "free" && it.isPaid) return false;
      if (sectionFilter !== "all" && (it.section || "") !== sectionFilter) return false;
      if (!q) return true;
      return (
        it.title.toLowerCase().includes(q) ||
        (it.section || "").toLowerCase().includes(q) ||
        it.id.toLowerCase().includes(q)
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeList, search, filterMode, sectionFilter, scheduledKeys]);

  if (!open) return null;

  const selectedList = Object.values(selectedMap);
  const selectedCount = selectedList.length;

  const toggleItem = (it: CatalogItem) => {
    if (isScheduled(it)) return;
    const k = itemKey(it.kind, it.id, it.section);
    setSelectedMap((cur) => {
      const next = { ...cur };
      if (next[k]) delete next[k];
      else next[k] = it;
      return next;
    });
  };

  const selectVisible = () => {
    setSelectedMap((cur) => {
      const next = { ...cur };
      for (const it of filtered) {
        if (!isScheduled(it)) {
          next[itemKey(it.kind, it.id, it.section)] = it;
        }
      }
      return next;
    });
  };

  const handleExamSelect = (val: string) => {
    const [ex, bd] = val.split(":");
    if (ex && bd) {
      setExam(ex);
      setBoard(bd);
      setSelectedMap({});
      setMsg("");
    }
  };

  const handleAdd = async () => {
    if (!selectedCount || submitting) return;
    setSubmitting(true);
    setMsg("");
    try {
      const res = await addSelectedMocks({
        planId,
        exam,
        board,
        startDate: startDate || todayStr,
        perDay,
        sameDay,
        daysOfWeek: days,
        runMode: "cbt",
        items: selectedList.map((it) => ({
          id: it.id,
          kind: it.kind,
          section: it.section || "",
          exam,
          board,
        })),
      });
      setMsgOk(true);
      setMsg(
        `✓ Added ${res.scheduled} mock${res.scheduled === 1 ? "" : "s"} to planner${
          res.skipped.length ? ` (${res.skipped.length} skipped)` : ""
        }.`
      );
      setSelectedMap({});
      onAdded(res.scheduled);
    } catch (e) {
      setMsgOk(false);
      setMsg(e instanceof Error ? e.message : "Could not add selected mocks.");
    } finally {
      setSubmitting(false);
    }
  };

  const examValue = `${exam}:${board}`;
  const hasKnownExam = PLANNER_EXAM_CHOICES.some((c) => `${c.exam}:${c.board}` === examValue);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/65 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="w-full max-w-3xl max-h-[88dvh] flex flex-col bg-card border border-border rounded-2xl shadow-2xl overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-border shrink-0">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-extrabold text-foreground truncate">
              Browse &amp; Pick Mocks
            </h3>
            <p className="text-[11px] text-muted-foreground">
              Select exact tests to schedule in your planner with live score tracking
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <select
              value={examValue}
              onChange={(e) => handleExamSelect(e.target.value)}
              className="bg-muted border border-border rounded-xl px-2.5 py-1.5 text-xs font-semibold text-foreground focus:outline-none focus:border-emerald-500/50"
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
            <button
              type="button"
              onClick={onClose}
              aria-label="Close mock browser"
              className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Kind tabs + filters */}
        <div className="px-4 sm:px-5 py-3 border-b border-border space-y-2.5 shrink-0 bg-muted/20">
          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            {KINDS.map((k) => {
              const cnt = options?.[k]?.length ?? 0;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => setKind(k)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap border transition-colors ${
                    kind === k
                      ? "bg-emerald-500 text-white border-emerald-500"
                      : "bg-card text-muted-foreground border-border hover:text-foreground"
                  }`}
                >
                  {KIND_LABEL[k]} ({cnt})
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search mock title, topic, or section..."
                className="w-full bg-card border border-border rounded-xl pl-8 pr-3 py-1.5 text-xs text-foreground placeholder:text-muted-foreground/50 focus:outline-none focus:border-emerald-500/50"
              />
            </div>

            {([
              ["all", "All"],
              ["available", "Unscheduled"],
              ["free", "Free"],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilterMode(key)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                  filterMode === key
                    ? "bg-blue-500/15 text-blue-400 border-blue-500/35"
                    : "bg-card text-muted-foreground border-border hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}

            {sectionChoices.length > 1 && (
              <select
                value={sectionFilter}
                onChange={(e) => setSectionFilter(e.target.value)}
                className="bg-card border border-border rounded-lg px-2 py-1.5 text-[11px] font-semibold text-foreground focus:outline-none"
              >
                <option value="all">All sections</option>
                {sectionChoices.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            )}

            <div className="flex items-center gap-1.5 ml-auto">
              <button
                type="button"
                onClick={selectVisible}
                disabled={filtered.length === 0}
                className="text-[11px] font-bold text-emerald-400 hover:underline disabled:opacity-40"
              >
                Select visible
              </button>
              {selectedCount > 0 && (
                <>
                  <span className="text-muted-foreground/40">·</span>
                  <button
                    type="button"
                    onClick={() => setSelectedMap({})}
                    className="text-[11px] font-bold text-muted-foreground hover:text-foreground"
                  >
                    Clear ({selectedCount})
                  </button>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Mock List */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-3 space-y-2">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading {exam.toUpperCase()} catalog...
            </div>
          ) : loadErr ? (
            <div className="py-8 text-center text-xs text-amber-400">{loadErr}</div>
          ) : filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              No mocks match this filter.
            </div>
          ) : (
            filtered.slice(0, 250).map((it) => {
              const k = itemKey(it.kind, it.id, it.section);
              const checked = Boolean(selectedMap[k]);
              const scheduled = isScheduled(it);
              const meta = [
                it.qs > 0 ? `${it.qs} Qs` : "",
                it.time || "",
                it.marks > 0 ? `${it.marks} Marks` : "",
              ]
                .filter(Boolean)
                .join(" · ");

              return (
                <button
                  key={k}
                  type="button"
                  disabled={scheduled}
                  onClick={() => toggleItem(it)}
                  className={`w-full text-left flex items-start gap-3 px-3 py-2.5 rounded-xl border transition-all ${
                    scheduled
                      ? "bg-muted/30 border-border opacity-60 cursor-not-allowed"
                      : checked
                        ? "bg-emerald-500/10 border-emerald-500/45"
                        : "bg-card border-border hover:border-emerald-500/30"
                  }`}
                >
                  <span
                    className={`mt-0.5 w-4 h-4 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                      scheduled
                        ? "bg-muted border-border text-muted-foreground"
                        : checked
                          ? "bg-emerald-500 border-emerald-500 text-white"
                          : "border-border bg-muted/40"
                    }`}
                  >
                    {(checked || scheduled) && <Check className="w-3 h-3" strokeWidth={3} />}
                  </span>

                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-semibold text-foreground leading-snug">
                      {it.title}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 mt-1">
                      {meta && (
                        <span className="text-[10.5px] text-muted-foreground">{meta}</span>
                      )}
                      {it.section && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-blue-500/10 text-blue-400 border border-blue-500/20">
                          {it.section}
                        </span>
                      )}
                      {it.isPaid ? (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/20">
                          {it.locked && <Lock className="w-2.5 h-2.5" />} Paid
                        </span>
                      ) : (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                          Free
                        </span>
                      )}
                      {scheduled && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground border border-border">
                          In Planner
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
          {filtered.length > 250 && (
            <p className="text-center text-[11px] text-muted-foreground py-2">
              Showing first 250 of {filtered.length} — use search or section filter to narrow down.
            </p>
          )}
        </div>

        {/* Footer scheduling controls */}
        <div className="px-4 sm:px-5 py-3 border-t border-border bg-muted/20 space-y-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <label className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
              Start:
              <input
                type="date"
                min={todayStr}
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="bg-card border border-border rounded-lg px-2 py-1 text-xs text-foreground focus:outline-none"
              />
            </label>

            <div className="flex bg-card border border-border rounded-lg p-0.5 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setSameDay(false)}
                className={`px-2 py-1 rounded-md transition-colors ${!sameDay ? "bg-emerald-500 text-white" : "text-muted-foreground"}`}
              >
                Spread
              </button>
              <button
                type="button"
                onClick={() => setSameDay(true)}
                className={`px-2 py-1 rounded-md transition-colors ${sameDay ? "bg-emerald-500 text-white" : "text-muted-foreground"}`}
              >
                Same Day
              </button>
            </div>

            {!sameDay && (
              <>
                <label className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
                  Per day:
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={perDay}
                    onChange={(e) => setPerDay(Math.max(1, Math.min(10, parseInt(e.target.value, 10) || 1)))}
                    className="w-12 bg-card border border-border rounded-lg px-2 py-1 text-xs text-foreground text-center focus:outline-none"
                  />
                </label>

                <div className="flex gap-1">
                  {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setDays((cur) => (cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i]))}
                      className={`w-6 h-6 rounded-full text-[10px] font-bold border transition-colors ${
                        days.includes(i)
                          ? "bg-emerald-500 text-white border-emerald-500"
                          : "bg-card text-muted-foreground border-border"
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </>
            )}

            <button
              type="button"
              disabled={!selectedCount || submitting}
              onClick={() => void handleAdd()}
              className="cp-button cp-primary text-xs px-4 py-2 ml-auto disabled:opacity-45"
            >
              {submitting ? "Adding…" : `Add ${selectedCount || ""} Selected`.trim()}
            </button>
          </div>
          {msg && (
            <p className={`text-[11px] font-semibold text-center ${msgOk ? "text-emerald-400" : "text-amber-400"}`}>
              {msg}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
