"use client";

import { useMemo, useState } from "react";
import oct from "@/data/current-affairs/monthly/october-2026.json";
import dec from "@/data/current-affairs/monthly/december-2026.json";
import { CurrentAffairsTabs, type CaTab } from "./CurrentAffairsTabs";
import { CurrentAffairsDateStrip, type EditionDay } from "./CurrentAffairsDateStrip";
import { CurrentAffairsQuizzesClient } from "./CurrentAffairsQuizzesClient";
import { MonthlyCurrentAffairsClient } from "./MonthlyCurrentAffairsClient";
import "./hub.css";

type Item = { date: string; summary: string; url: string };
type Topic = { id: string; name: string; count: number; desc: string; items: Item[] };

const TOPICS = [...(dec.topics as Topic[]), ...(oct.topics as Topic[])];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Edition dates come from the month's update dates (mirrors /ca-data/index.json months[].days) */
const ALL_DAYS: EditionDay[] = (() => {
  const dates = Array.from(new Set(TOPICS.flatMap((t) => t.items.map((it) => it.date))));
  const map = new Map<string, string>(); // "D Month YYYY" -> ISO
  for (const s of dates) {
    const [dd, mon, yr] = s.split(" ");
    const dt = new Date(`${mon} ${+dd}, ${yr}`);
    map.set(s, iso(dt));
  }
  const isos = Array.from(map.values()).sort();
  return isos.map((key) => {
    const dt = new Date(key + "T00:00:00");
    return {
      date: key,
      weekday: WEEKDAYS[dt.getDay()],
      monthMark: dt.getDate() === 1 || dt.getDate() === 2,
      today: key === "2026-10-25",
      done: key === "2026-10-25",
      part: key === "2026-10-02",
    };
  });
})();

export function CurrentAffairsHubClient() {
  const [tab, setTab] = useState<CaTab>("Daily");
  const [selected, setSelected] = useState(() => ALL_DAYS[ALL_DAYS.length - 1]?.date || "2026-12-25");

  const dayItems = useMemo(() => {
    const out: { topic: string; summary: string; url: string; date: string }[] = [];
    TOPICS.forEach((t) => t.items.forEach((it) => {
      const [dd, mon, yr] = it.date.split(" ");
      const dt = new Date(`${mon} ${+dd}, ${yr}`);
      if (iso(dt) === selected) out.push({ topic: t.name, summary: it.summary, url: it.url, date: it.date });
    }));
    return out;
  }, [selected]);

  return (
    <div className="spca-hub">
      <CurrentAffairsTabs active={tab} onSelect={setTab} />
      <CurrentAffairsDateStrip days={ALL_DAYS} selected={selected} onSelect={(d) => { setSelected(d); setTab("Daily"); }} />
      {tab === "Quiz" ? (
        <CurrentAffairsQuizzesClient
          onOpenEdition={(editionIso) => {
            setSelected(editionIso);
            setTab("Daily");
          }}
        />
      ) : tab === "Monthly" ? <MonthlyCurrentAffairsClient embedded /> : (
        <section className="ca-dayview">
          <div className="ca-day-head">
            <span className="ca-day-eyebrow">Daily edition</span>
            <h1>Current Affairs {selected}</h1>
            <p>{selected} · {dayItems.length} updates · opens every morning at 6 AM IST with the previous day's news</p>
          </div>
          <div className="ca-day-list">
            {dayItems.map((it, i) => (
              <article key={i} className="ca-day-row">
                <div className="ca-day-topic">{it.topic}</div>
                <div className="ca-day-text">{it.summary}</div>
                <a className="ca-day-read" href={it.url}>Read →</a>
              </article>
            ))}
            {!dayItems.length && <div className="ca-empty">No updates for {selected}.</div>}
          </div>
        </section>
       )}
    </div>
  );
}
