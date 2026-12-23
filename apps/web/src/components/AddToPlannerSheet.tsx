"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Lock,
  Minus,
  Plus,
  X,
} from "lucide-react";
import {
  addMocksToPlanner,
  createStudyPlan,
  getCatalogScope,
  listPlans,
} from "@/lib/planner-client";
import {
  MAX_PER_DAY,
  clampMockCount,
  clampPerDay,
  maxSelectableCount,
  monthCells,
  parseIsoDate,
  previewSchedule,
  scheduleDates,
  shiftMonth,
  todayIso,
} from "@/lib/planner-scope-client";
import type {
  AddMocksResult,
  CatalogScopePayload,
  CatalogScopeType,
} from "@/lib/planner-scope-client";
import { getLocalProfile } from "@/lib/supabase";
import type { UserProfile } from "@/lib/types";

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

export type AddToPlannerSheetProps = {
  open: boolean;
  onClose: () => void;
  exam: string;
  board: string;
  /** Catalog path relative to the exam root, e.g. "pyq-mock/tier1". */
  path: string;
  title?: string;
  parentTitle?: string;
  mode?: "folder" | "series" | "topic";
  profile?: UserProfile | null;
  onToast?: (msg: string) => void;
};

function formatDateLabel(iso: string): string {
  const d = parseIsoDate(iso);
  if (!d) return iso;
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

function formatDateRange(startIso: string, endIso: string): string {
  const start = formatDateLabel(startIso);
  if (!endIso || endIso === startIso) return start;
  return `${start} – ${formatDateLabel(endIso)}`;
}

function typeMeta(t: CatalogScopeType): string {
  return [
    Number(t.qs) > 0 ? `${t.qs} Qs` : "",
    t.time || "",
    Number(t.marks) > 0 ? `${t.marks} Marks` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function AddToPlannerSheet({
  open,
  onClose,
  exam,
  board,
  path,
  title,
  parentTitle,
  mode = "folder",
  profile,
  onToast,
}: AddToPlannerSheetProps) {
  const [reloadNonce, setReloadNonce] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [payload, setPayload] = useState<CatalogScopePayload | null>(null);
  const [typeKey, setTypeKey] = useState("");
  const [count, setCount] = useState(1);
  const [perDay, setPerDay] = useState(1);
  const [startDate, setStartDate] = useState(() => todayIso());
  const [cal, setCal] = useState(() => {
    const t = new Date();
    return { year: t.getFullYear(), month: t.getMonth() };
  });
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [result, setResult] = useState<AddMocksResult | null>(null);
  const [lastTypeLabel, setLastTypeLabel] = useState("");

  // Reset the wizard whenever a new sheet target is opened.
  useEffect(() => {
    if (!open) return;
    const t = new Date();
    setStartDate(todayIso(t));
    setCal({ year: t.getFullYear(), month: t.getMonth() });
    setPerDay(1);
    setCount(1);
    setTypeKey("");
    setPayload(null);
    setResult(null);
    setSubmitError("");
    setLastTypeLabel("");
  }, [open, exam, board, path]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    setLoadError("");
    getCatalogScope(exam, board, path)
      .then((data) => {
        if (!alive) return;
        const nextTypes = Array.isArray(data?.types) ? data.types : [];
        setPayload({ scope: data.scope, types: nextTypes });
        const preferred = nextTypes.find((t) => Number(t.available) > 0) || nextTypes[0];
        setTypeKey(preferred ? preferred.key : "");
        setCount(clampMockCount(1, preferred ? maxSelectableCount(preferred) : 0));
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setPayload(null);
        setLoadError(err instanceof Error ? err.message : "Could not load test types");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, exam, board, path, reloadNonce]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, submitting, onClose]);

  const types = useMemo(
    () => (payload && Array.isArray(payload.types) ? payload.types : []),
    [payload]
  );
  const selectedType = useMemo(
    () => types.find((t) => t.key === typeKey) || types[0] || null,
    [types, typeKey]
  );
  const maxCount = maxSelectableCount(selectedType);
  const selectedCount = maxCount > 0 ? Math.min(Math.max(1, count), maxCount) : 0;

  const [byTopic, setByTopic] = useState(false);
  const [topicRows, setTopicRows] = useState<Array<{ date: string; title: string }>>([]);
  const topical = selectedType?.kind === "topic" || selectedType?.kind === "chapter";
  const topicMode = byTopic && topical;

  useEffect(() => {
    let live = true;
    setTopicRows([]);
    if (!topicMode || !selectedType || selectedCount <= 0) return;
    void (async () => {
      try {
        const plans = await listPlans();
        const planId = String(plans?.[0]?.id || "");
        if (!planId) return;
        const res = await addMocksToPlanner({
          planId, exam, board, path, kind: selectedType.kind, count: selectedCount,
          startDate, perDay, byTopic: true, dryRun: true,
        });
        if (live) setTopicRows(res.items as unknown as Array<{ date: string; title: string }>);
      } catch {}
    })();
    return () => { live = false; };
  }, [topicMode, selectedType, selectedCount, startDate, perDay, exam, board, path]);

  const previewRows = useMemo(() => {
    if (!selectedType) return [];
    if (topicMode) {
      // one row per day
      const days = new Map<string, string[]>();
      for (const r of topicRows) days.set(r.date, [...(days.get(r.date) || []), r.title]);
      return [...days].map(([date, t]) => ({
        date, locked: false, title: t.length > 1 ? `${t[0]} +${t.length - 1} more` : t[0],
      }));
    }
    const next = Array.isArray(selectedType.next) ? selectedType.next : [];
    return previewSchedule(next, selectedCount, startDate, perDay);
  }, [selectedType, selectedCount, startDate, perDay, topicMode, topicRows]);
  const shownPreview = previewRows.slice(0, 8);
  const moreCount = topicMode ? 0 : Math.max(0, selectedCount - shownPreview.length);
  const endDate = useMemo(() => {
    if (selectedCount <= 0) return startDate;
    if (topicMode) return topicRows[topicRows.length - 1]?.date || startDate;
    const dates = scheduleDates(startDate, selectedCount, perDay);
    return dates[dates.length - 1] || startDate;
  }, [selectedCount, startDate, perDay, topicMode, topicRows]);

  const today = todayIso();
  const todayDate = parseIsoDate(today) || new Date();
  const currentMonthIndex = todayDate.getFullYear() * 12 + todayDate.getMonth();
  const calMonthIndex = cal.year * 12 + cal.month;
  const canPrevMonth = calMonthIndex > currentMonthIndex;
  const cells = useMemo(() => monthCells(cal.year, cal.month), [cal.year, cal.month]);
  const monthTitle = useMemo(
    () => new Date(cal.year, cal.month, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" }),
    [cal.year, cal.month]
  );

  const selectType = (t: CatalogScopeType) => {
    setTypeKey(t.key);
    setCount((prev) => clampMockCount(prev, maxSelectableCount(t)));
    setSubmitError("");
  };

  const handleSubmit = async () => {
    if (!selectedType || selectedCount <= 0 || submitting) return;
    const localProfile = getLocalProfile();
    if (!localProfile) {
      window.dispatchEvent(new Event("spOpenAuth"));
      onClose();
      return;
    }
    setSubmitting(true);
    setSubmitError("");
    try {
      let planId = "";
      const plans = await listPlans();
      const sorted = (Array.isArray(plans) ? plans : [])
        .slice()
        .sort((a, b) => String(b?.created_at || "").localeCompare(String(a?.created_at || "")));
      planId = String(sorted[0]?.id || "");
      if (!planId) {
        const created = await createStudyPlan(exam, board);
        planId = String(created?.id || "");
      }
      if (!planId) throw new Error("Could not open your study plan");
      const res = await addMocksToPlanner({
        planId,
        exam,
        board,
        path,
        kind: selectedType.kind,
        section: selectedType.section || "",
        count: selectedCount,
        startDate,
        perDay,
        byTopic: topicMode,
        runMode: "cbt",
        interface: "ediquity",
      });
      setResult(res);
      setLastTypeLabel(selectedType.label);
      const n = Number(res?.scheduled) || 0;
      if (n > 0) onToast?.(`Added ${n} mock${n === 1 ? "" : "s"} to planner`);
      else onToast?.("Nothing new to add — already in your planner");
    } catch (err: unknown) {
      const status = (err as { status?: number } | null)?.status;
      if (status === 401) {
        window.dispatchEvent(new Event("spOpenAuth"));
        onClose();
        return;
      }
      setSubmitError(err instanceof Error ? err.message : "Could not add mocks to your planner");
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  const scope = payload?.scope;
  const heading = scope?.title || title || "Add mocks";
  const subLine = scope
    ? [
        scope.parentTitle || parentTitle || "",
        `${scope.mocks} mocks`,
        `${scope.unlocked} free`,
        scope.locked > 0 ? `${scope.locked} paid` : "",
      ]
        .filter(Boolean)
        .join(" · ")
    : "Choose mocks and a start day for your planner.";

  if (result) {
    const scheduled = Number(result.scheduled) || 0;
    const resultItems = Array.isArray(result.items) ? result.items : [];
    const skipped = Array.isArray(result.skipped) ? result.skipped.length : 0;
    const firstDate = resultItems[0]?.scheduled_date || resultItems[0]?.date || startDate;
    return (
      <div
        className="atp-ov"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="atp-card" role="dialog" aria-modal="true" aria-label="Added to planner">
          <div className="atp-head">
            <div style={{ minWidth: 0 }}>
              <div className="atp-eyebrow">
                <CheckCircle2 size={13} /> Planner updated
              </div>
              <h3 className="atp-title">{heading}</h3>
            </div>
            <button type="button" className="atp-x" onClick={onClose} aria-label="Close">
              <X size={17} />
            </button>
          </div>
          <div className="atp-body">
            <div className="atp-result">
              <div className="atp-result-ic">
                <CheckCircle2 size={24} />
              </div>
              <h4 className="atp-result-title">
                {scheduled > 0
                  ? `Scheduled ${scheduled} mock${scheduled === 1 ? "" : "s"}`
                  : "Nothing new to add"}
              </h4>
              <p className="atp-result-sub">
                {scheduled > 0
                  ? `${scheduled} ${lastTypeLabel || "mock"} item${scheduled === 1 ? "" : "s"} added to your study plan, starting ${formatDateLabel(firstDate)}.${
                      skipped > 0 ? ` ${skipped} duplicate${skipped === 1 ? "" : "s"} skipped.` : ""
                    }`
                  : "Every available mock in this selection was already in your planner."}
              </p>
              {resultItems.length > 0 && (
                <div className="atp-preview-list">
                  {resultItems.slice(0, 6).map((it) => (
                    <div key={it.id} className="atp-prev-row">
                      <span className="atp-prev-date">
                        {formatDateLabel(it.scheduled_date || it.date || "")}
                      </span>
                      <span className="atp-prev-title">{it.title || "Mock"}</span>
                      {it.duration && <span className="atp-prev-dur">{it.duration}</span>}
                    </div>
                  ))}
                  {resultItems.length > 6 && (
                    <div className="atp-more">+{resultItems.length - 6} more added</div>
                  )}
                </div>
              )}
              <div className="atp-result-stats">
                <div className="atp-stat">
                  <b>{scheduled}</b>
                  <span>Scheduled</span>
                </div>
                <div className="atp-stat">
                  <b>{skipped}</b>
                  <span>Skipped duplicates</span>
                </div>
              </div>
            </div>
          </div>
          <div className="atp-foot">
            <button type="button" className="sp-btn" onClick={onClose}>
              Close
            </button>
            <Link href="/planner" className="sp-btn sp-btn-primary" onClick={onClose}>
              Open planner
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="atp-ov"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="atp-card" role="dialog" aria-modal="true" aria-label="Add to planner">
        <div className="atp-head">
          <div style={{ minWidth: 0 }}>
            <div className="atp-eyebrow">
              <CalendarDays size={13} />
              {mode === "series" ? "Add test series" : mode === "topic" ? "Add topic mocks" : "Add folder"} to planner
            </div>
            <h3 className="atp-title">{heading}</h3>
            <p className="atp-sub">{subLine}</p>
          </div>
          <button
            type="button"
            className="atp-x"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close"
          >
            <X size={17} />
          </button>
        </div>

        {loading && !payload ? (
          <div className="atp-body">
            <div className="atp-empty">Loading test types…</div>
          </div>
        ) : loadError ? (
          <div className="atp-body">
            <div className="atp-err" role="alert">
              {loadError}
            </div>
            <div>
              <button
                type="button"
                className="sp-btn"
                onClick={() => {
                  setPayload(null);
                  setLoadError("");
                  setReloadNonce((n) => n + 1);
                }}
              >
                Try again
              </button>
            </div>
          </div>
        ) : (
          <div className="atp-body">
            {types.length === 0 ? (
              <div className="atp-empty">No mocks were found in this section.</div>
            ) : (
              <>
                <div className="atp-grid">
                  <div className="atp-col">
                    <div>
                      <div className="atp-section-title">Test type</div>
                      <div className="atp-types" role="radiogroup" aria-label="Test type">
                        {types.map((t) => {
                          const active = selectedType?.key === t.key;
                          const meta = typeMeta(t);
                          const available = Number(t.available) || 0;
                          return (
                            <label
                              key={t.key}
                              className={`atp-type ${active ? "active" : ""} ${
                                available <= 0 ? "is-empty" : ""
                              }`}
                            >
                              <input
                                type="radio"
                                name="atp-type"
                                value={t.key}
                                checked={active}
                                onChange={() => selectType(t)}
                              />
                              <span className="atp-radio" aria-hidden="true" />
                              <span className="atp-type-body">
                                <span className="atp-type-top">
                                  <span className="atp-type-label">{t.label}</span>
                                  <span className="atp-type-num">
                                    {available} of {Number(t.count) || 0}
                                  </span>
                                </span>
                                {meta && <span className="atp-type-meta">{meta}</span>}
                                <span className="atp-badges">
                                  {Number(t.unlocked) > 0 && (
                                    <span className="atp-badge free">{t.unlocked} free</span>
                                  )}
                                  {Number(t.locked) > 0 && (
                                    <span className="atp-badge paid">
                                      <Lock size={10} /> {t.locked} paid
                                    </span>
                                  )}
                                  {Number(t.scheduled) > 0 && (
                                    <span className="atp-badge sched">{t.scheduled} in planner</span>
                                  )}
                                  {available <= 0 && (
                                    <span className="atp-badge sched">All scheduled</span>
                                  )}
                                </span>
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    <div className="atp-controls">
                      <div className="atp-ctl-row">
                        <div>
                          <div className="atp-ctl-label">Number of mocks</div>
                          <div className="atp-ctl-sub">
                            {maxCount > 0
                              ? `${maxCount} available to add`
                              : "All mocks already in your planner"}
                          </div>
                        </div>
                        <div className="atp-stepper">
                          <button
                            type="button"
                            className="atp-step-btn"
                            onClick={() => setCount((c) => clampMockCount(c - 1, maxCount))}
                            disabled={maxCount <= 0 || selectedCount <= 1}
                            aria-label="Decrease mock count"
                          >
                            <Minus size={14} />
                          </button>
                          <span className="atp-step-val" aria-live="polite">
                            {selectedCount}
                          </span>
                          <button
                            type="button"
                            className="atp-step-btn"
                            onClick={() => setCount((c) => clampMockCount(c + 1, maxCount))}
                            disabled={maxCount <= 0 || selectedCount >= maxCount}
                            aria-label="Increase mock count"
                          >
                            <Plus size={14} />
                          </button>
                          {maxCount > 1 && (
                            <button
                              type="button"
                              className="atp-all-btn"
                              onClick={() => setCount(maxCount)}
                              disabled={selectedCount >= maxCount}
                            >
                              All
                            </button>
                          )}
                        </div>
                      </div>
                      {topical && (
                        <label className="atp-ctl-row">
                          <div>
                            <div className="atp-ctl-label">One topic per day</div>
                            <div className="atp-ctl-sub">Adds all available tests, without All Mixed</div>
                          </div>
                          <input
                            type="checkbox"
                            checked={byTopic}
                            onChange={(e) => { setByTopic(e.target.checked); if (e.target.checked) setPerDay(4); }}
                          />
                        </label>
                      )}
                      <div className="atp-ctl-row">
                        <div>
                          <div className="atp-ctl-label">Mocks per day</div>
                          <div className="atp-ctl-sub">Spread across days from your start date</div>
                        </div>
                        <div className="atp-stepper">
                          <button
                            type="button"
                            className="atp-step-btn"
                            onClick={() => setPerDay((p) => clampPerDay(p - 1))}
                            disabled={perDay <= 1}
                            aria-label="Decrease mocks per day"
                          >
                            <Minus size={14} />
                          </button>
                          <span className="atp-step-val" aria-live="polite">
                            {perDay}
                          </span>
                          <button
                            type="button"
                            className="atp-step-btn"
                            onClick={() => setPerDay((p) => clampPerDay(p + 1))}
                            disabled={perDay >= MAX_PER_DAY}
                            aria-label="Increase mocks per day"
                          >
                            <Plus size={14} />
                          </button>
                        </div>
                      </div>
                    </div>

                    {selectedType && Number(selectedType.locked) > 0 && (
                      <div className="atp-note" role="note">
                        <Lock size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                        <span>
                          {profile?.is_paid
                            ? "Paid mocks are included; pass-covered mocks show as unlocked."
                            : "Paid mocks can be added now — attempts stay locked until you unlock the pass."}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="atp-col">
                    <div>
                      <div className="atp-section-title">Start day</div>
                      <div className="atp-cal">
                        <div className="atp-cal-head">
                          <button
                            type="button"
                            className="atp-cal-nav"
                            onClick={() => setCal(shiftMonth(cal.year, cal.month, -1))}
                            disabled={!canPrevMonth}
                            aria-label="Previous month"
                          >
                            <ChevronLeft size={15} />
                          </button>
                          <span className="atp-cal-title">{monthTitle}</span>
                          <button
                            type="button"
                            className="atp-cal-nav"
                            onClick={() => setCal(shiftMonth(cal.year, cal.month, 1))}
                            aria-label="Next month"
                          >
                            <ChevronRight size={15} />
                          </button>
                        </div>
                        <div className="atp-cal-grid">
                          {WEEKDAYS.map((w) => (
                            <span key={w} className="atp-cal-wd">
                              {w}
                            </span>
                          ))}
                          {cells.map((cell, i) =>
                            cell ? (
                              <button
                                key={cell.iso}
                                type="button"
                                className={`atp-cal-day ${
                                  cell.iso === startDate ? "active" : ""
                                } ${cell.iso === today ? "is-today" : ""}`}
                                disabled={cell.iso < today}
                                onClick={() => setStartDate(cell.iso)}
                                aria-pressed={cell.iso === startDate}
                                aria-label={cell.iso}
                              >
                                {cell.day}
                              </button>
                            ) : (
                              <span key={`empty-${i}`} className="atp-cal-empty" />
                            )
                          )}
                        </div>
                      </div>
                    </div>

                    <div>
                      <div className="atp-section-title">Schedule preview</div>
                      <div className="atp-preview">
                        <div className="atp-preview-head">
                          <span className="atp-preview-sum">
                            {selectedCount > 0
                              ? topicMode
                                ? `${topicRows.length || "All"} tests · one topic per day, up to ${perDay}`
                                : `${selectedCount} mock${selectedCount === 1 ? "" : "s"} · ${perDay}/day`
                              : "Nothing to schedule"}
                          </span>
                          {selectedCount > 0 && (
                            <span className="atp-preview-sum">
                              {formatDateRange(startDate, endDate)}
                            </span>
                          )}
                        </div>
                        {shownPreview.length > 0 ? (
                          <div className="atp-preview-list">
                            {shownPreview.map((row, idx) => (
                              <div key={`${row.date}-${idx}`} className="atp-prev-row">
                                <span className="atp-prev-date">{formatDateLabel(row.date)}</span>
                                <span className="atp-prev-title">{row.title}</span>
                                {row.locked && (
                                  <span
                                    className="atp-prev-lock"
                                    title="Paid — unlocks with a pass"
                                    aria-label="Paid mock, locked until unlocked"
                                  >
                                    <Lock size={11} />
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="atp-empty" style={{ padding: "12px 10px" }}>
                            No mocks available to schedule for this type.
                          </div>
                        )}
                        {moreCount > 0 && (
                          <div className="atp-more">
                            +{moreCount} more mock{moreCount === 1 ? "" : "s"} will be scheduled
                          </div>
                        )}
                        {previewRows.length > shownPreview.length && (
                          <div className="atp-more">
                            Showing first {shownPreview.length} of {previewRows.length} previewed
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
                {submitError && (
                  <div className="atp-err" role="alert">
                    {submitError}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        <div className="atp-foot">
          <button type="button" className="sp-btn" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button
            type="button"
            className="sp-btn sp-btn-primary"
            onClick={handleSubmit}
            disabled={submitting || loading || !selectedType || selectedCount <= 0}
          >
            {submitting
              ? "Adding…"
              : selectedCount > 0
                ? `Add ${selectedCount} mock${selectedCount === 1 ? "" : "s"} to planner`
                : "Add to planner"}
          </button>
        </div>
      </div>
    </div>
  );
}
