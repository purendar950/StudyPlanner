"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import octData from "@/data/current-affairs/monthly/october-2026.json";
import decData from "@/data/current-affairs/monthly/december-2026.json";
import { getDateLabels, parseEditionDate, toIsoDate, type RawMonthData } from "./monthly-utils";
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
const MONTHS_FULL = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const RAW_DEC = decData as unknown as RawMonthData;
const RAW_OCT = octData as unknown as RawMonthData;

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

function nextScheduleText(kind: "week" | "month", nowMs: number): string {
  const n = new Date(nowMs + 330 * 60000);
  const y = n.getUTCFullYear();
  const mo = n.getUTCMonth();
  const d = n.getUTCDate();
  if (kind === "week") {
    const t = new Date(Date.UTC(y, mo, d, 6));
    let add = (7 - n.getUTCDay()) % 7;
    if (add === 0 && n >= t) add = 7;
    t.setUTCDate(t.getUTCDate() + add);
    return `Weekly test opens ${WEEKDAYS[t.getUTCDay()]} 6 AM · in ${formatCountdown(t.getTime() - n.getTime())}`;
  }
  const t = new Date(Date.UTC(y, mo, 1, 6));
  if (n >= t) t.setUTCMonth(t.getUTCMonth() + 1);
  return `Monthly test opens ${t.getUTCDate()} ${MONTHS_SHORT[t.getUTCMonth()]} 6 AM · in ${formatCountdown(t.getTime() - n.getTime())}`;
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
  const sources: { monthKey: string; monthLabel: string; data: RawMonthData }[] = [
    { monthKey: "2026-12", monthLabel: "December 2026", data: RAW_DEC },
    { monthKey: "2026-10", monthLabel: "October 2026", data: RAW_OCT },
  ];

  const byEdition = new Map<string, { monthKey: string; monthLabel: string; edDate: Date; rawDate: string; updates: number }>();
  for (const src of sources) {
    for (const topic of src.data.topics) {
      for (const item of topic.items) {
        if (!item.url || !item.date) continue;
        const ed = parseEditionDate(item.date);
        if (!ed) continue;
        const isoKey = toIsoDate(ed);
        const cur = byEdition.get(isoKey);
        if (cur) cur.updates += 1;
        else byEdition.set(isoKey, { monthKey: src.monthKey, monthLabel: src.monthLabel, edDate: ed, rawDate: item.date, updates: 1 });
      }
    }
  }

  return Array.from(byEdition.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([isoKey, info]) => {
      const labels = getDateLabels(info.rawDate);
      const qCount = Math.max(10, Math.min(20, info.updates >= 12 ? 15 : info.updates >= 8 ? 12 : 10));
      return {
        key: isoKey,
        monthKey: info.monthKey,
        monthLabel: info.monthLabel,
        editionShort: labels.shortEdition,
        editionFull: `${WEEKDAYS[info.edDate.getDay()]}, ${String(info.edDate.getDate()).padStart(2, "0")} ${MONTHS_SHORT[info.edDate.getMonth()]}`,
        newsShort: labels.shortNews,
        updates: info.updates,
        questions: qCount,
        minutes: qCount,
        isToday: isoKey === todayIso,
        ready: false,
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

const MONTHLY_TESTS: ScheduledTestRow[] = [
  {
    key: "2026-12",
    title: "December 2026",
    subtitle: "News of the month",
    questions: 200,
    minutes: 120,
    marking: "+2 / −0.5",
    href: "/current-affairs/monthly",
    ready: false,
  },
  {
    key: "2026-11",
    title: "November 2026",
    subtitle: "News of the month",
    questions: 200,
    minutes: 120,
    marking: "+2 / −0.5",
    href: "/current-affairs/monthly",
    ready: false,
  },
  {
    key: "2026-10",
    title: "October 2026",
    subtitle: "News of the month",
    questions: 100,
    minutes: 60,
    marking: "+2 / −0.5",
    href: "/current-affairs/monthly",
    ready: false,
  },
];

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
    return { st: "new", text: "Quiz coming soon" };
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
        const [yr, mo] = row.monthKey.split("-").map(Number);
        grp = { monthKey: row.monthKey, label: `${MONTHS_FULL[mo - 1]} ${yr}`, rows: [] };
        groups.push(grp);
      }
      grp.rows.push(row);
    }
    return groups;
  }, [filteredDaily]);

  const latestEdition = dailyRows[0] || null;
  const weekCountdown = useMemo(() => nextScheduleText("week", nowMs), [nowMs]);
  const monthCountdown = useMemo(() => nextScheduleText("month", nowMs), [nowMs]);

  return (
    <div className="spqz">
      <div className="spqz-crumb">
        <Link href="/current-affairs">CA Home</Link> › <b>Quizzes</b>
      </div>

      <div className="spqz-head">
        <div>
          <h1>Quizzes and tests</h1>
          <p className="spqz-sub">
            A daily quiz with every edition (6 AM) · weekly test every Sunday at 6 AM · monthly test on the 1st at 6 AM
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

      <div className="spqz-notice" role="status">
        New Current Affairs MCQ banks (daily, weekly and monthly tests) are being prepared. You can read every
        edition directly while the new question sets are published.
      </div>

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
                          <Link className="spqz-btn ghost" href="/current-affairs/monthly">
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

        {/* RIGHT COLUMN: Weekly & Monthly tests */}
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

          <section className="spqz-card" aria-labelledby="spqz-monthly-h">
            <h2 id="spqz-monthly-h">Monthly tests</h2>
            <p className="spqz-next">Next: {monthCountdown}</p>
            <div className="spqz-list">
              {MONTHLY_TESTS.map((t) => (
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
                  {t.href ? (
                    <Link className="spqz-btn ghost" href={t.href}>
                      Read
                    </Link>
                  ) : (
                    <button type="button" className="spqz-btn ghost" disabled>
                      Soon
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
