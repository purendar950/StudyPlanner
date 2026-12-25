"use client";
import { useEffect, useRef, useState } from "react";
import "./date-strip.css";

export type EditionDay = {
  date: string;      // ISO "YYYY-MM-DD" (edition date)
  weekday: string;   // "Wed"
  today?: boolean;
  monthMark?: boolean;
  externalUrl?: string;
  done?: boolean;
  part?: boolean;
};

/** Mirrors Blackbook's stripN() / stripEnd() / stripHtml() from /ca-data/index.json */
export function CurrentAffairsDateStrip({
  days,
  selected,
  onSelect,
}: {
  days: EditionDay[];
  selected: string;
  onSelect: (date: string) => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1200);
  const [end, setEnd] = useState<number | null>(null);
  const [calOpen, setCalOpen] = useState(false);

  useEffect(() => {
    const el = strip.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setEnd(null);
    setCalMonth(selected.slice(0, 7));
  }, [selected]);

  const N = Math.max(1, Math.floor((width + 6) / (width < 580 ? 46 : 60)));
  const last = days.length - 1;
  const curIdx = days.findIndex((d) => d.date === selected);
  // stripEnd(): sliding window end anchored near selected + N/3
  const effectiveEnd = Math.min(Math.max(end ?? (curIdx >= 0 ? Math.min(last, curIdx + Math.floor(N / 3)) : last), Math.min(N - 1, last)), last);
  const start = Math.max(0, effectiveEnd - N + 1);
  const windowDays = days.slice(start, effectiveEnd + 1);
  const shift = (delta: number) => setEnd(Math.min(Math.max(effectiveEnd + delta, Math.min(N - 1, last)), last));

  // Calendar months from available days
  const months = Array.from(new Set(days.map((d) => d.date.slice(0, 7)))).sort();
  const [calMonth, setCalMonth] = useState(months[months.length - 1] || "");
  const [y, m] = (calMonth || "2026-10").split("-").map(Number);
  const first = new Date(y, m - 1, 1).getDay();
  const nd = new Date(y, m, 0).getDate();
  const byDate = new Map(days.map((d) => [d.date, d]));

  return (
    <nav className="ca-datebar" aria-label="Edition dates">
      <button type="button" className="ca-date-arrow" aria-label="Earlier editions"
        disabled={start <= 0} onClick={() => shift(-N)}>‹</button>
      <div ref={strip} className="ca-date-scroll">
        {windowDays.map((d, k) => {
          const dt = new Date(d.date + "T00:00:00");
          const num = dt.getDate();
          const mo = num === 1 || k === 0 || windowDays[k - 1].date.slice(0, 7) !== d.date.slice(0, 7);
          const label = d.today ? "Today" : mo ? dt.toLocaleString("en-US", { month: "short" }) : d.weekday;
          if (d.externalUrl) return (
            <a key={d.date} className="ca-date-item ca-source-day" href={d.externalUrl}
              aria-label={d.date + " edition on Blackbook"} target="_blank" rel="noopener noreferrer"
              title="Open edition on Blackbook" onClick={() => setCalOpen(false)}>
              <b>{num}</b><small>{label} ↗</small><i />
            </a>
          );
          return (
            <button type="button" key={d.date}
              className={"ca-date-item" + (selected === d.date ? " on" : "") + (d.today ? " tod" : "") + (mo && !d.today ? " mo" : "")}
              aria-label={`${d.date} edition`}
              aria-current={selected === d.date ? "date" : undefined}
              onClick={() => { onSelect(d.date); setCalOpen(false); }}>
              <b>{num}</b><small>{label}</small>
              <i className={d.done ? "done" : d.part ? "part" : ""} />
            </button>
          );
        })}
      </div>
      <button type="button" className="ca-date-arrow" aria-label="Later editions"
        disabled={effectiveEnd >= last} onClick={() => shift(N)}>›</button>
      <button type="button" className="ca-date-cal" aria-label="Pick an edition date"
        aria-expanded={calOpen} onClick={() => setCalOpen((v) => !v)}>📅</button>
      {calOpen && (
        <div className="ca-cal-pop">
          <div className="ca-cal-head">
            <button type="button" onClick={() => setCalMonth(months[Math.max(0, months.indexOf(calMonth) - 1)])}>‹</button>
            <span>{new Date(y, m - 1, 1).toLocaleString("en-US", { month: "long", year: "numeric" })}</span>
            <button type="button" onClick={() => setCalMonth(months[Math.min(months.length - 1, months.indexOf(calMonth) + 1)])}>›</button>
          </div>
          <div className="ca-cal-grid">
            {Array.from({ length: first }).map((_, i) => <span key={"e" + i} />)}
            {Array.from({ length: nd }).map((_, i) => {
              const key = `${calMonth}-${String(i + 1).padStart(2, "0")}`;
              const hit = byDate.get(key);
              if (hit?.externalUrl) return (
                <a key={key} href={hit.externalUrl} target="_blank" rel="noopener noreferrer"
                  aria-label={key + " edition on Blackbook"} onClick={() => setCalOpen(false)}>
                  {i + 1}<sup>↗</sup>
                </a>
              );
              return hit
                ? <button type="button" key={key} className={(selected === key ? "on " : "") + (hit.today ? "tod" : "")} onClick={() => { onSelect(key); setCalOpen(false); }}>{i + 1}</button>
                : <span key={key} className="no">{i + 1}</span>;
            })}
          </div>
          {days.some(d => d.externalUrl && d.date.startsWith(calMonth)) &&
            <small className="ca-cal-note">↗ Opens on Blackbook</small>}
        </div>
      )}
    </nav>
  );
}
