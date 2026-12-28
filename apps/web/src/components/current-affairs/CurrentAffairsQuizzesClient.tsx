"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { NewsQuiz } from "./NewsQuiz";
import { archive } from "@/data/current-affairs/archive";
import { getTopicMeta, normalizeTopicSlug, getDateLabels } from "./monthly-utils";
import { dates, editions, quizCount } from "./daily-editions";
import "./quizzes.css";

type QuizStatus = "new" | "prog" | "done";
type FilterMode = "all" | "new" | "done";

export type DailyQuizRow = {
  key: string; // edition ISO date YYYY-MM-DD
  monthKey: string; // "2026-12" | "2026-10"
  monthLabel: string; // "December 2026"
  editionShort: string; // "25 Dec"
  editionFull: string; // "Thu, 25 Dec"
  newsShort: string; // "24 Dec"
  updates: number;
  questions: number;
  minutes: number;
  isToday: boolean;
  ready: boolean;
};

type ScheduledTestRow = {
  key: string;
  title: string;
  subtitle: string;
  questions: number;
  minutes: number;
  marking: string;
  href?: string;
  ready: boolean;
};

type SavedResult = {
  right: number;
  total: number;
  score: number;
  maxScore: number;
  submittedAt: number;
};

const PROGRESS_KEY = "sp_ca_quiz_results_v2";
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function getIstNow(): Date {
  return new Date(Date.now() + 330 * 60000);
}

function formatCountdown(ms: number): string {
  const mins = Math.max(1, Math.floor(ms / 60000));
  const hrs = Math.floor(mins / 60);
  const days = Math.floor(hrs / 24);
  if (days > 0) return `${days}d ${hrs % 24}h`;
  if (hrs > 0) return `${hrs}h ${mins % 60}m`;
  return `${mins}m`;
}

function nextWeeklyTest(nowMs: number): string {
  const n = new Date(nowMs + 330 * 60000);
  const y = n.getUTCFullYear();
  const mo = n.getUTCMonth();
  const d = n.getUTCDate();
  const t = new Date(Date.UTC(y, mo, d, 6));
  let add = (7 - n.getUTCDay()) % 7;
  if (add === 0 && n >= t) add = 7;
  t.setUTCDate(t.getUTCDate() + add);
  return `Weekly test opens ${WEEKDAYS[t.getUTCDay()]} 6 AM · in ${formatCountdown(t.getTime() - n.getTime())}`;
}

function loadSavedResults(): Record<string, SavedResult> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(PROGRESS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, SavedResult>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function buildDailyQuizRows(todayIso: string): DailyQuizRow[] {
  return [...dates].reverse().map(key => {
    const items = editions.get(key)!;
    const first = items[0];
    const labels = getDateLabels(first.date);
    const questions = quizCount(key, items.length);
    const edition = new Date(key + "T00:00:00");
    return {
      key, monthKey: first.newsMonth, monthLabel: first.monthLabel,
      editionShort: labels.shortEdition,
      editionFull: `${WEEKDAYS[edition.getDay()]}, ${key.slice(-2)} ${MONTHS_SHORT[edition.getMonth()]}`,
      newsShort: labels.shortNews, updates: items.length, questions, minutes: questions,
      isToday: key === todayIso, ready: true,
    };
  });
}

const WEEKLY_TESTS: ScheduledTestRow[] = [
  {
    key: "2026-12-13_2026-12-19",
    title: "13 Dec – 19 Dec",
    subtitle: "News of the week",
    questions: 50,
    minutes: 30,
    marking: "+2 / −0.5",
    ready: false,
  },
  {
    key: "2026-12-06_2026-12-12",
    title: "6 Dec – 12 Dec",
    subtitle: "News of the week",
    questions: 50,
    minutes: 30,
    marking: "+2 / −0.5",
    ready: false,
  },
  {
    key: "2026-11-29_2026-12-05",
    title: "29 Nov – 5 Dec",
    subtitle: "News of the week",
    questions: 50,
    minutes: 30,
    marking: "+2 / −0.5",
    ready: false,
  },
  {
    key: "2026-10-11_2026-10-17",
    title: "11 Oct – 17 Oct",
    subtitle: "News of the week",
    questions: 50,
    minutes: 30,
    marking: "+2 / −0.5",
    ready: false,
  },
  {
    key: "2026-10-04_2026-10-10",
    title: "4 Oct – 10 Oct",
    subtitle: "News of the week",
    questions: 50,
    minutes: 30,
    marking: "+2 / −0.5",
    ready: false,
  },
];

const years = Array.from(new Set(archive.map(m=>m.iso.slice(0,4))));

function MonthlyTests() {
  const [year,setYear] = useState(years[0]);
  const [section,setSection] = useState("");
  const calendar = archive.filter(m=>m.iso.startsWith(year)).reverse();
  const topics = Array.from(new Set(calendar.flatMap(m=>m.data.topics.map(t=>normalizeTopicSlug(t.id)))));
  const months = calendar.flatMap(m=>{
    const count = m.data.topics.filter(t=>!section || normalizeTopicSlug(t.id)===section)
      .reduce((n,t)=>n+t.items.length,0);
    return count ? [{month:m.iso,count}] : [];
  });
  return <section className="spqz-card" id="monthly-tests" aria-labelledby="spqz-monthly-h">
    <div className="spqz-card-head">
      <h2 id="spqz-monthly-h">Monthly tests</h2>
      <div className="spqz-filters">
        <select aria-label="Quiz year" value={year} onChange={e=>{
          const next=e.target.value;
          setYear(next);
          if (!archive.some(m=>m.iso.startsWith(next) && m.data.topics.some(t=>normalizeTopicSlug(t.id)===section))) setSection("");
        }}>
          {years.map(y=><option key={y}>{y}</option>)}
        </select>
        <select aria-label="Quiz topic" value={section} onChange={e=>setSection(e.target.value)}>
          <option value="">All topics</option>
          {topics.map(t=><option key={t} value={t}>{getTopicMeta(t).shortName}</option>)}
        </select>
      </div>
    </div>
    <NewsQuiz key={year+section} label={section ? getTopicMeta(section).shortName : "Current affairs"}
      section={section} months={months} expanded/>
  </section>;
}

export function CurrentAffairsQuizzesClient({
  onOpenEdition,
}: {
  onOpenEdition?: (editionIso: string) => void;
} = {}) {
  const [filter, setFilter] = useState<FilterMode>("all");
  const [results, setResults] = useState<Record<string, SavedResult>>({});
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    setResults(loadSavedResults());
    const id = window.setInterval(() => setNowMs(Date.now()), 60000);
    return () => window.clearInterval(id);
  }, []);

  const todayIso = useMemo(() => {
    const ist = getIstNow();
    return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}-${String(ist.getUTCDate()).padStart(2, "0")}`;
  }, []);

  const dailyRows = useMemo(() => buildDailyQuizRows(todayIso), [todayIso]);

  const statusOf = (key: string): { st: QuizStatus; text: string } => {
    const r = results[key];
    if (r) {
      return { st: "done", text: `✓ ${r.right}/${r.total} right · ${r.score}/${r.maxScore}` };
    }
    return { st: "new", text: "Practice available" };
  };

  const takenCount = useMemo(
    () => dailyRows.filter((row) => Boolean(results[row.key])).length,
    [dailyRows, results]
  );

  const avgPct = useMemo(() => {
    const done = dailyRows.map((row) => results[row.key]).filter((r): r is SavedResult => Boolean(r && r.total > 0));
    if (!done.length) return null;
    return Math.round(done.reduce((sum, r) => sum + (r.right / r.total) * 100, 0) / done.length);
  }, [dailyRows, results]);

  const filteredDaily = useMemo(() => {
    if (filter === "new") return dailyRows.filter((row) => !results[row.key]);
    if (filter === "done") return dailyRows.filter((row) => Boolean(results[row.key]));
    return dailyRows;
  }, [dailyRows, filter, results]);

  const groupedDaily = useMemo(() => {
    const groups: { monthKey: string; label: string; rows: DailyQuizRow[] }[] = [];
    for (const row of filteredDaily) {
      let grp = groups.find((g) => g.monthKey === row.monthKey);
      if (!grp) {
        grp = { monthKey: row.monthKey, label: row.monthLabel, rows: [] };
        groups.push(grp);
      }
      grp.rows.push(row);
    }
    return groups;
  }, [filteredDaily]);

  const latestEdition = dailyRows[0] || null;
  const weekCountdown = useMemo(() => nextWeeklyTest(nowMs), [nowMs]);

  return (
    <div className="spqz">
      <div className="spqz-crumb">
        <Link href="/current-affairs">CA Home</Link> › <b>Quizzes</b>
      </div>

      <div className="spqz-head">
        <div>
          <h1>Quizzes and tests</h1>
          <p className="spqz-sub">
            Choose a topic and combine months, or open an edition for daily practice.
          </p>
        </div>
        {latestEdition && (
          <button
            type="button"
            className="spqz-btn gold"
            onClick={() => onOpenEdition?.(latestEdition.key)}
            disabled={!onOpenEdition}
          >
            Read {latestEdition.editionShort} edition ›
          </button>
        )}
      </div>

      <MonthlyTests/>

      <div className="spqz-grid">
        {/* LEFT COLUMN: Daily quizzes */}
        <section className="spqz-card" aria-labelledby="spqz-daily-h">
          <div className="spqz-card-head">
            <div>
              <h2 id="spqz-daily-h">Daily quizzes</h2>
              <p className="spqz-sub">
                {dailyRows.length} editions · {takenCount} taken
                {avgPct !== null ? ` · average ${avgPct}% right` : ""}
              </p>
            </div>
            <div className="spqz-seg" role="group" aria-label="Show daily quizzes">
              {(
                [
                  ["all", "All"],
                  ["new", `Not taken ${dailyRows.length - takenCount}`],
                  ["done", `Taken ${takenCount}`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={filter === id ? "on" : ""}
                  aria-pressed={filter === id}
                  onClick={() => setFilter(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="spqz-list">
            {groupedDaily.length > 0 ? (
              groupedDaily.map((grp) => (
                <div key={grp.monthKey}>
                  <div className="spqz-qgh">{grp.label}</div>
                  {grp.rows.map((row) => {
                    const st = statusOf(row.key);
                    return (
                      <div key={row.key} className={`spqz-row q-${st.st}`}>
                        <div className="spqz-qd">
                          <b>
                            {row.editionFull}
                            {row.isToday && <span className="spqz-new">Today</span>}
                          </b>
                          <span className="spqz-mut">
                            News of {row.newsShort} · {row.updates} updates
                          </span>
                        </div>
                        <span className="spqz-qn">
                          {row.questions} Q · {row.minutes} min
                        </span>
                        <span className="spqz-qs">{st.text}</span>
                        {onOpenEdition ? (
                          <button
                            type="button"
                            className="spqz-btn ghost"
                            onClick={() => onOpenEdition(row.key)}
                          >
                            Read
                          </button>
                        ) : (
                          <Link className="spqz-btn ghost" href={"/current-affairs?date=" + row.key}>
                            Read
                          </Link>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))
            ) : (
              <div className="spqz-empty">
                {filter === "done"
                  ? "No daily quiz taken yet."
                  : "Every daily quiz is done. Well done!"}
              </div>
            )}
          </div>
        </section>

        {/* RIGHT COLUMN: Weekly tests */}
        <div className="spqz-side" id="tests">
          <section className="spqz-card" aria-labelledby="spqz-weekly-h">
            <h2 id="spqz-weekly-h">Weekly tests</h2>
            <p className="spqz-next">Next: {weekCountdown}</p>
            <div className="spqz-list">
              {WEEKLY_TESTS.map((t) => (
                <div key={t.key} className="spqz-row is-side">
                  <div className="spqz-qd">
                    <b>{t.title}</b>
                    <span className="spqz-mut">
                      {t.subtitle} · {t.marking}
                    </span>
                  </div>
                  <span className="spqz-qn">
                    {t.questions} Q · {t.minutes} min
                  </span>
                  <span className="spqz-qs">Coming soon</span>
                  <button type="button" className="spqz-btn ghost" disabled>
                    Soon
                  </button>
                </div>
              ))}
            </div>
          </section>

        </div>
      </div>
    </div>
  );
}
