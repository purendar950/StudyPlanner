"use client";

import { useEffect, useRef, useState } from "react";
import { CurrentAffairsTabs, type CaTab } from "./CurrentAffairsTabs";
import { CurrentAffairsDateStrip } from "./CurrentAffairsDateStrip";
import { CurrentAffairsQuizzesClient } from "./CurrentAffairsQuizzesClient";
import { MonthlyCurrentAffairsClient } from "./MonthlyCurrentAffairsClient";
import { dates, editions } from "./daily-editions";
import { loadReadSet, saveReadSet } from "./monthly-utils";
import { DailyReader } from "./DailyReader";
import "./hub.css";

export function CurrentAffairsHubClient() {
  const [tab, setTab] = useState<CaTab>("Daily");
  const [date, setDate] = useState(dates[dates.length - 1]);
  const [index, setIndex] = useState(0);
  const [oneLiner, setOneLiner] = useState(false);
  const sessionRead = useRef(new Set<string>());
  const [read, setRead] = useState(new Set<string>());
  const [today, setToday] = useState("");
  const [ready, setReady] = useState(false);
  const items = editions.get(date)!;
  const active = items[index];

  useEffect(() => {
    const query = new URLSearchParams(location.search);
    const day = query.get("date") || "";
    const list = editions.get(day);
    setOneLiner(query.get("mode") === "oneliner");
    if (list) {
      setDate(day);
      setIndex(Math.max(0, list.findIndex(a => a.id === query.get("article"))));
    }
    setToday(new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10));
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready || tab !== "Daily") return;
    const seen = loadReadSet();
    if (!oneLiner) sessionRead.current.add(active.id);
    sessionRead.current.forEach(id => seen.add(id));
    saveReadSet(seen);
    setRead(seen);
    const url = new URL(location.href);
    url.searchParams.set("date", date);
    if (oneLiner) {
      url.searchParams.set("mode", "oneliner");
      url.searchParams.delete("article");
    } else {
      url.searchParams.delete("mode");
      url.searchParams.set("article", active.id);
    }
    history.replaceState(history.state, "", url);
  }, [ready, tab, active, date, oneLiner]);

  function select(day: string, position = 0) {
    if (!editions.has(day)) return;
    setDate(day);
    setIndex(position);
    setTab("Daily");
  }

  const days = dates.map(day => {
    const list = editions.get(day)!;
    return { date: day, today: day === today,
      weekday: new Date(day + "T00:00:00").toLocaleDateString("en-US", { weekday: "short" }),
      done: list.every(a => read.has(a.id)), part: list.some(a => read.has(a.id)) };
  });

  return (
    <div className="spca-hub">
      <CurrentAffairsTabs active={tab} onSelect={setTab} />
      <CurrentAffairsDateStrip days={days} selected={date} onSelect={select} />
      {tab === "Quiz" ? <CurrentAffairsQuizzesClient onOpenEdition={select} />
        : tab === "Monthly" ? <MonthlyCurrentAffairsClient embedded />
        : <DailyReader key={date} items={items} index={index} read={read} select={select}
            oneLiner={oneLiner} setOneLiner={setOneLiner} />}
    </div>
  );
}
