"use client";

import { lazy, Suspense, useMemo, useEffect, useRef, useState } from "react";
import { CurrentAffairsTabs, type CaTab } from "./CurrentAffairsTabs";
import { CurrentAffairsDateStrip } from "./CurrentAffairsDateStrip";
import type {ArchivePlan} from "./archive-plan";
import {MonthStatus, useMonths} from "./month-cache";
import { MonthlyCurrentAffairsClient } from "./MonthlyCurrentAffairsClient";
import {buildDaily} from "./daily-core";
import { loadReadSet, saveReadSet } from "./monthly-utils";
import { DailyReader } from "./DailyReader";
import { editionLink } from "./blackbook-links";
import "./hub.css";

const Quizzes = lazy(() => import("./CurrentAffairsQuizzesClient").then(m=>({default:m.CurrentAffairsQuizzesClient})));

export function CurrentAffairsHubClient({plan, initialDate}:{plan:ArchivePlan; initialDate?:string}) {
  const dates = useMemo(()=>[...new Set(plan.calendar.flatMap(m=>m.dates))].sort(),[plan]);
  const [tab, setTab] = useState<CaTab>("Daily");
  const [date, setDate] = useState(initialDate && dates.includes(initialDate) ? initialDate : dates[dates.length - 1]);
  const needed=plan.calendar.filter(m=>m.dates.includes(date)).map(m=>m.key);
  const {archive,loading,failed,retry}=useMonths(plan,needed);
  const {articles, editions}=useMemo(()=>buildDaily(archive),[archive]);
  const [index, setIndex] = useState(0);
  const [oneLiner, setOneLiner] = useState(false);
  const sessionRead = useRef(new Set<string>());
  const [read, setRead] = useState(new Set<string>());
  const [ready, setReady] = useState(false);
  const items = editions.get(date) ?? [];
  const position = index<0 ? items.length-1 : index;
  const active = items[position];

  useEffect(() => {
    const query = new URLSearchParams(location.search);
    if (query.get("tab") === "quiz") setTab("Quiz");
    const day = query.get("date") || "";
    const list = editions.get(day);
    setOneLiner(query.get("mode") === "oneliner");
    if (list) {
      setDate(day);
      setIndex(Math.max(0, list.findIndex(a => a.id === query.get("article"))));
    }
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready || tab !== "Daily") return;
    const seen = loadReadSet();
    if (active && !oneLiner) sessionRead.current.add(active.id);
    sessionRead.current.forEach(id => seen.add(id));
    setRead(seen);
    if (!active) return;
    saveReadSet(seen);
    const url = new URL(location.href);
    url.searchParams.delete("tab");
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
    if (!dates.includes(day)) return;
    setDate(day);
    setIndex(position);
    setTab("Daily");
  }

  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  // The strip lists only editions stored in the app archive. Dates with no
  // imported edition (including today before the daily import runs) never
  // appear here, so a strip date never redirects away from StudyPlanner.
  const days = dates.map(day => {
    const list = editions.get(day) ?? [];
    const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(day).getUTCDay()];
    return { date: day, weekday, today: day === today,
      done: list.length>0 && list.every(a => read.has(a.id)), part: list.some(a => read.has(a.id)) };
  });

  return (
    <div className="spca-hub">
      <CurrentAffairsTabs active={tab} onSelect={setTab} />
      <CurrentAffairsDateStrip days={days} selected={date} onSelect={select} />
      {tab === "Quiz" ? <Suspense fallback={<div role="status">Loading quizzes…</div>}><Quizzes onOpenEdition={select} /></Suspense>
        : tab === "Monthly" ? <MonthlyCurrentAffairsClient plan={plan} embedded />
        : loading ? <MonthStatus failed={failed} retry={retry} />
        : !active ? (
          <section className="daily">
            <article className="daily-paper">
              <h1>{date} edition</h1>
              <p>This edition is available through Blackbook.</p>
              <a href={editionLink(date)} target="_blank" rel="noopener noreferrer">Open edition on Blackbook ↗</a>
              <button onClick={() => select(dates[dates.length - 1])}>Latest in StudyPlanner</button>
            </article>
          </section>
        ) : <DailyReader key={date} dates={dates} articles={articles} editions={editions} items={items} index={position} read={read} select={select}
            oneLiner={oneLiner} setOneLiner={setOneLiner} />}
    </div>
  );
}
