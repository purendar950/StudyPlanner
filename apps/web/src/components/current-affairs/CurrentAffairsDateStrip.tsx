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
  const [edges, setEdges] = useState({ first: true, last: true });
  const [calOpen, setCalOpen] = useState(false);
  const drag = useRef<{ x: number; left: number; pointerId: number } | null>(null);
  const moved = useRef(false);
  const selectedIndex = days.findIndex(d => d.date === selected);

  function measure() {
    const el = strip.current;
    if (!el) return;
    const first = el.scrollLeft <= 1;
    const last = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
    setEdges(old => old.first === first && old.last === last ? old : { first, last });
  }

  useEffect(() => {
    setCalMonth(selected.slice(0, 7));
    const el = strip.current;
    if (!el) return;
    function center() {
      const chip = el?.children[selectedIndex] as HTMLElement | undefined;
      if (el && chip) el.scrollLeft = chip.offsetLeft - (el.clientWidth - chip.offsetWidth) / 2;
      measure();
    }
    center();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(center);
    observer.observe(el);
    return () => observer.disconnect();
  }, [selected, selectedIndex, days.length]);

  function shift(direction: number) {
    const el = strip.current;
    if (el) el.scrollBy({ left: direction * Math.max(50, el.clientWidth - 56), behavior: "smooth" });
  }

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
        disabled={edges.first} onClick={() => shift(-1)}>‹</button>
      <div ref={strip} className="ca-date-scroll" onScroll={measure}
        onDragStart={e => e.preventDefault()}
        onPointerDown={e => {
          moved.current = false;
          // Mouse-only drag: touch uses native scroll, which already
          // suppresses taps after a scroll. Track the press so a
          // pointer-up far from where it started can be told apart.
          if (e.pointerType === "mouse" && e.button === 0)
            drag.current = { x: e.clientX, left: e.currentTarget.scrollLeft, pointerId: e.pointerId };
        }}
        onPointerMove={e => {
          if (!drag.current || drag.current.pointerId !== e.pointerId || !(e.buttons & 1)) return;
          const delta = e.clientX - drag.current.x;
          if (Math.abs(delta) < 5) return;
          if (!moved.current) e.currentTarget.setPointerCapture(e.pointerId);
          moved.current = true;
          e.currentTarget.scrollLeft = drag.current.left - delta;
        }}
        onPointerUp={e => {
          if (drag.current?.pointerId === e.pointerId) drag.current = null;
        }}
        onPointerCancel={e => {
          if (drag.current?.pointerId === e.pointerId) drag.current = null;
        }}
        onClickCapture={e => {
          // Suppress exactly one click following a drag (mouse or
          // touch). onPointerUp clears drag state, so a fresh tap
          // after the drag still works.
          if (moved.current) {
            moved.current = false;
            e.preventDefault();
            e.stopPropagation();
          }
        }}>
        {days.map((d, k) => {
          const dt = new Date(d.date + "T00:00:00");
          const num = dt.getDate();
          const mo = num === 1 || k === 0 || days[k - 1].date.slice(0, 7) !== d.date.slice(0, 7);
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
        disabled={edges.last} onClick={() => shift(1)}>›</button>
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
