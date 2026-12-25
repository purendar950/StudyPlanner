"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import octData from "@/data/current-affairs/monthly/october-2026.json";
import decData from "@/data/current-affairs/monthly/december-2026.json";
import { CurrentAffairsDateStrip, type EditionDay } from "./CurrentAffairsDateStrip";
import {
  DEFAULT_STYLE,
  getDateLabels,
  getTopicMeta,
  headlineOf,
  highlightTextHtml,
  importanceOf,
  itemIdOf,
  loadReadingStyle,
  loadReadSet,
  loadSavedEntries,
  normalizeTopicSlug,
  parseEditionDate,
  saveReadingStyle,
  saveReadSet,
  saveSavedEntries,
  splitFacts,
  toIsoDate,
  type RawMonthData,
  type RawMonthItem,
  type RawMonthPdf,
  type RawMonthTopic,
  type ReadingStyle,
  type SavedEntry,
} from "./monthly-utils";
import "./monthly.css";

type MonthCatalogEntry = {
  key: string;
  label: string;
  total: number;
  ready: boolean;
  data?: RawMonthData;
  testLabel?: string;
};

type ViewMode = "hub" | "month" | "topic" | "days" | "saved";
type ReadMode = "detailed" | "oneliner";

type FlatItem = {
  id: string;
  monthKey: string;
  topic: RawMonthTopic;
  topicSlug: string;
  topicIdx: number;
  idxInTopic: number;
  globalIdx: number;
  item: RawMonthItem;
  dates: ReturnType<typeof getDateLabels>;
  imp: ReturnType<typeof importanceOf>;
  headline: string;
};

const RAW_DEC = decData as unknown as RawMonthData;
const RAW_OCT = octData as unknown as RawMonthData;

const MONTH_CATALOG: MonthCatalogEntry[] = [
  {
    key: "december-2026",
    label: "December 2026",
    total: RAW_DEC.total,
    ready: true,
    data: RAW_DEC,
  },
  {
    key: "november-2026",
    label: "November 2026",
    total: 233,
    ready: false,
    testLabel: "Monthly test · 200 Q",
  },
  {
    key: "october-2026",
    label: "October 2026",
    total: RAW_OCT.total,
    ready: true,
    data: RAW_OCT,
    testLabel: "Monthly test · 100 Q",
  },
];

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function buildFlatMonth(monthKey: string, data?: RawMonthData): {
  flat: FlatItem[];
  topics: { topic: RawMonthTopic; slug: string; items: FlatItem[] }[];
} {
  if (!data) return { flat: [], topics: [] };
  const flat: FlatItem[] = [];
  const topics: { topic: RawMonthTopic; slug: string; items: FlatItem[] }[] = [];
  data.topics.forEach((topic, tIdx) => {
    const slug = normalizeTopicSlug(topic.id);
    const bucket: FlatItem[] = [];
    topic.items.forEach((item, idxInTopic) => {
      if (!item.url || !item.date) return;
      const entry: FlatItem = {
        id: itemIdOf(monthKey, slug, item, idxInTopic),
        monthKey,
        topic,
        topicSlug: slug,
        topicIdx: tIdx + 1,
        idxInTopic,
        globalIdx: flat.length,
        item,
        dates: getDateLabels(item.date),
        imp: importanceOf(item.summary),
        headline: headlineOf(item.summary),
      };
      flat.push(entry);
      bucket.push(entry);
    });
    topics.push({ topic, slug, items: bucket });
  });
  return { flat, topics };
}

function pickPdfButton(pdfs: RawMonthPdf[] | undefined, lang: "English" | "हिन्दी"): RawMonthPdf | undefined {
  if (!pdfs?.length) return undefined;
  return (
    pdfs.find((p) => p.label.includes(lang) && /Detailed/i.test(p.label)) ||
    pdfs.find((p) => p.label.includes(lang))
  );
}

export function MonthlyCurrentAffairsClient({
  embedded = false,
  initialMonth,
  initialTopic = "polity",
  initialIndex = 0,
  initialMode = "detailed",
  initialView = "hub",
}: {
  embedded?: boolean;
  initialMonth?: string;
  initialTopic?: string;
  initialIndex?: number;
  initialMode?: ReadMode;
  initialView?: "hub" | "month";
}) {
  const [view, setView] = useState<ViewMode>(initialMonth ? "month" : initialView);
  const [monthKey, setMonthKey] = useState<string>(initialMonth || "december-2026");
  const [activeTopicSlug, setActiveTopicSlug] = useState<string>(normalizeTopicSlug(initialTopic));
  const [selectedIdx, setSelectedIdx] = useState<number>(initialIndex);
  const [mode, setMode] = useState<ReadMode>(initialMode);

  const [readIds, setReadIds] = useState<Set<string>>(() => new Set());
  const [savedList, setSavedList] = useState<SavedEntry[]>([]);
  const [stylePrefs, setStylePrefs] = useState<ReadingStyle>(DEFAULT_STYLE);
  const [gearOpen, setGearOpen] = useState(false);
  const [pdfMenuMonth, setPdfMenuMonth] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [toastMsg, setToastMsg] = useState("");
  const gearRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setReadIds(loadReadSet());
    setSavedList(loadSavedEntries());
    setStylePrefs(loadReadingStyle());
  }, []);

  useEffect(() => {
    if (!gearOpen && !pdfMenuMonth) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (gearOpen && gearRef.current && !gearRef.current.contains(target as Node)) {
        setGearOpen(false);
      }
      if (pdfMenuMonth && !target?.closest(".spca-pdfwrap")) {
        setPdfMenuMonth(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setGearOpen(false);
        setPdfMenuMonth(null);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [gearOpen, pdfMenuMonth]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg((cur) => (cur === msg ? "" : cur)), 2200);
  }, []);

  const monthBundles = useMemo(() => {
    const out: Record<string, ReturnType<typeof buildFlatMonth>> = {};
    for (const entry of MONTH_CATALOG) {
      out[entry.key] = buildFlatMonth(entry.key, entry.data);
    }
    return out;
  }, []);

  const currentCatalog = useMemo(
    () => MONTH_CATALOG.find((m) => m.key === monthKey) || MONTH_CATALOG[0],
    [monthKey]
  );
  const currentBundle = monthBundles[currentCatalog.key] || { flat: [], topics: [] };
  const topics = currentBundle.topics;

  const activeTopicBundle = useMemo(
    () => topics.find((t) => t.slug === activeTopicSlug) || topics[0],
    [topics, activeTopicSlug]
  );

  const activeEntry = useMemo(() => {
    if (!activeTopicBundle?.items.length) return currentBundle.flat[0] || null;
    return activeTopicBundle.items[Math.min(selectedIdx, activeTopicBundle.items.length - 1)] || null;
  }, [activeTopicBundle, currentBundle.flat, selectedIdx]);

  const markRead = useCallback((id: string) => {
    setReadIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      saveReadSet(next);
      return next;
    });
  }, []);

  // Viewing an article in Detailed mode marks it read automatically (matches Blackbook viewMonth)
  useEffect(() => {
    if (view === "month" && mode === "detailed" && activeEntry) {
      markRead(activeEntry.id);
    }
  }, [view, mode, activeEntry, markRead]);

  const openMonth = useCallback(
    (key: string, targetView: "month" | "days" = "month", targetMode?: ReadMode) => {
      const cat = MONTH_CATALOG.find((m) => m.key === key);
      if (!cat?.ready) return;
      setMonthKey(key);
      const b = monthBundles[key];
      if (b?.topics[0]) setActiveTopicSlug(b.topics[0].slug);
      setSelectedIdx(0);
      if (targetMode) setMode(targetMode);
      setView(targetView);
      setPdfMenuMonth(null);
      setGearOpen(false);
    },
    [monthBundles]
  );

  const openEntry = useCallback((entry: FlatItem) => {
    setMonthKey(entry.monthKey);
    setActiveTopicSlug(entry.topicSlug);
    setSelectedIdx(entry.idxInTopic);
    setMode("detailed");
    setView("month");
    setGearOpen(false);
  }, []);

  const stepArticle = useCallback(
    (delta: -1 | 1) => {
      if (!activeEntry || !currentBundle.flat.length) return;
      const nextGlobal = activeEntry.globalIdx + delta;
      const target = currentBundle.flat[nextGlobal];
      if (!target) return;
      setActiveTopicSlug(target.topicSlug);
      setSelectedIdx(target.idxInTopic);
      setGearOpen(false);
    },
    [activeEntry, currentBundle.flat]
  );

  // Keyboard navigation (← / →) in Detailed month view
  useEffect(() => {
    if (view !== "month" || mode !== "detailed") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, select, textarea")) return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepArticle(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        stepArticle(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view, mode, stepArticle]);

  const toggleStylePref = (key: keyof ReadingStyle) => {
    setStylePrefs((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      saveReadingStyle(next);
      return next;
    });
  };

  const savedSet = useMemo(() => new Set(savedList.map((s) => s.id)), [savedList]);

  const toggleSave = (entry: FlatItem) => {
    setSavedList((prev) => {
      const exists = prev.some((s) => s.id === entry.id);
      const next = exists
        ? prev.filter((s) => s.id !== entry.id)
        : [
            {
              id: entry.id,
              monthKey: entry.monthKey,
              topicSlug: entry.topicSlug,
              idxInTopic: entry.idxInTopic,
              date: entry.item.date,
              summary: entry.item.summary,
              savedAt: Date.now(),
            },
            ...prev,
          ];
      saveSavedEntries(next);
      showToast(exists ? "Removed from saved" : "Saved. Find it under Saved.");
      return next;
    });
  };

  const shareEntry = async (entry: FlatItem) => {
    const shareText = `${entry.headline}\n${entry.item.url || (typeof window !== "undefined" ? window.location.href : "")}`;
    try {
      if (typeof navigator !== "undefined" && navigator.share) {
        await navigator.share({ title: entry.headline, text: entry.item.summary, url: entry.item.url || window.location.href });
        return;
      }
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(shareText);
        showToast("Link copied");
      }
    } catch {}
  };

  // Date strip days for standalone /current-affairs/monthly view
  const stripDays: EditionDay[] = useMemo(() => {
    const istNow = new Date(Date.now() + 330 * 60000);
    const todayIst = `${istNow.getUTCFullYear()}-${String(istNow.getUTCMonth() + 1).padStart(2, "0")}-${String(istNow.getUTCDate()).padStart(2, "0")}`;
    const seen = new Set<string>();
    const list: EditionDay[] = [];
    for (const entry of currentBundle.flat) {
      const ed = parseEditionDate(entry.item.date);
      if (!ed) continue;
      const key = toIsoDate(ed);
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({
        date: key,
        weekday: WEEKDAYS[ed.getDay()],
        monthMark: ed.getDate() === 1,
        today: key === todayIst,
      });
    }
    return list.sort((a, b) => a.date.localeCompare(b.date));
  }, [currentBundle.flat]);

  const [stripSelected, setStripSelected] = useState<string>("");
  const activeStripDate =
    stripSelected && stripDays.some((d) => d.date === stripSelected)
      ? stripSelected
      : stripDays[stripDays.length - 1]?.date || "";

  // Day-by-day grouped updates for current month
  const dayGroups = useMemo(() => {
    const map = new Map<string, { iso: string; edLabel: string; newsLabel: string; items: FlatItem[] }>();
    for (const entry of currentBundle.flat) {
      const ed = parseEditionDate(entry.item.date);
      const isoKey = ed ? toIsoDate(ed) : entry.item.date;
      let grp = map.get(isoKey);
      if (!grp) {
        grp = {
          iso: isoKey,
          edLabel: `${entry.dates.shortEdition} edition`,
          newsLabel: `News of ${entry.dates.longNews}`,
          items: [],
        };
        map.set(isoKey, grp);
      }
      grp.items.push(entry);
    }
    return Array.from(map.values()).sort((a, b) => b.iso.localeCompare(a.iso));
  }, [currentBundle.flat]);

  // Search results across all ready months
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const terms = q.split(/\s+/).filter(Boolean);
    const matches: FlatItem[] = [];
    for (const cat of MONTH_CATALOG) {
      if (!cat.ready) continue;
      const b = monthBundles[cat.key];
      if (!b) continue;
      for (const entry of b.flat) {
        const hay = `${entry.item.summary} ${entry.topic.name} ${entry.item.date}`.toLowerCase();
        if (terms.every((t) => hay.includes(t))) {
          matches.push(entry);
          if (matches.length >= 60) return matches;
        }
      }
    }
    return matches;
  }, [searchQuery, monthBundles]);

  const styClasses = [
    stylePrefs.bold ? "st-bold" : "",
    stylePrefs.color ? "st-color" : "",
    stylePrefs.mark ? "st-mark" : "",
    stylePrefs.under ? "st-under" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const monthReadCount = currentBundle.flat.filter((e) => readIds.has(e.id)).length;
  const monthTotal = currentBundle.flat.length || currentCatalog.total;
  const monthPct = monthTotal > 0 ? Math.round((monthReadCount / monthTotal) * 100) : 0;

  const topicItems = activeTopicBundle?.items || [];
  const topicReadCount = topicItems.filter((e) => readIds.has(e.id)).length;
  const activeTopicMeta = activeTopicBundle ? getTopicMeta(activeTopicBundle.slug) : getTopicMeta("polity");
  const activeTopicIdx = Math.max(1, topics.findIndex((t) => t.slug === activeTopicBundle?.slug) + 1);

  const pdfEn = pickPdfButton(currentCatalog.data?.pdfs, "English");
  const pdfHi = pickPdfButton(currentCatalog.data?.pdfs, "हिन्दी");

  return (
    <div className={`spca ${styClasses}`}>
      {!embedded && (
        <>
          <div className="spca-subnav" role="navigation" aria-label="Current affairs sections">
            <Link href="/current-affairs" className="spca-tab">
              CA Home
            </Link>
            <button
              type="button"
              className={`spca-tab ${view === "days" ? "on" : ""}`}
              onClick={() => openMonth(currentCatalog.key, "days")}
            >
              Day by day
            </button>
            <Link href="/current-affairs" className="spca-tab">
              Quizzes
            </Link>
            <button
              type="button"
              className={`spca-tab ${view === "hub" || view === "month" || view === "topic" ? "on" : ""}`}
              onClick={() => setView("hub")}
            >
              Monthly
            </button>
            <button
              type="button"
              className={`spca-tab ${view === "saved" ? "on" : ""}`}
              onClick={() => setView("saved")}
            >
              Saved {savedList.length > 0 && <span className="spca-badge-n">{savedList.length}</span>}
            </button>
            <div className="spca-right">
              <Link href="/current-affairs" className="spca-pill">
                Quizzes &amp; tests
              </Link>
              <button
                type="button"
                className={`spca-pill ${searchOpen ? "on" : ""}`}
                aria-label="Search monthly updates"
                aria-expanded={searchOpen}
                onClick={() => setSearchOpen((o) => !o)}
              >
                🔍
              </button>
            </div>
          </div>

          {stripDays.length > 0 && (
            <CurrentAffairsDateStrip
              days={stripDays}
              selected={activeStripDate}
              onSelect={(isoDate) => {
                setStripSelected(isoDate);
                const match = currentBundle.flat.find((e) => {
                  const ed = parseEditionDate(e.item.date);
                  return ed && toIsoDate(ed) === isoDate;
                });
                if (match) openEntry(match);
                else openMonth(currentCatalog.key, "days");
              }}
            />
          )}
        </>
      )}

      {searchOpen && (
        <div className="spca-searchbar">
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search updates (e.g. Census, RBI, ISRO, GST)…"
            aria-label="Search current affairs updates"
          />
          {searchQuery && (
            <button type="button" className="spca-btn" onClick={() => setSearchQuery("")}>
              Clear
            </button>
          )}
        </div>
      )}

      {searchOpen && searchQuery.trim() && (
        <div className="spca-search-results">
          <div className="spca-sub" style={{ marginBottom: 8 }}>
            {searchResults.length}
            {searchResults.length === 60 ? "+" : ""} update{searchResults.length === 1 ? "" : "s"} matching “{searchQuery.trim()}”
          </div>
          {searchResults.length > 0 && (
            <div className="spca-feed">
              {searchResults.map((entry) => {
                const tm = getTopicMeta(entry.topicSlug);
                return (
                  <button
                    key={entry.id}
                    type="button"
                    className="spca-row spca-row-btn"
                    onClick={() => {
                      openEntry(entry);
                      setSearchOpen(false);
                    }}
                  >
                    <span className="dt">{entry.dates.shortNews}</span>
                    <span className="tx">
                      <span className="spca-inline-tag">{tm.shortName}</span>{" "}
                      <span dangerouslySetInnerHTML={{ __html: highlightTextHtml(entry.item.summary) }} />
                    </span>
                    <span className="fx">
                      🔥<span>{entry.imp.times}x</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ───────────────────────────── HUB VIEW ───────────────────────────── */}
      {view === "hub" && (
        <div>
          <div className="spca-crumb">
            <b>CA Home</b> › Monthly
          </div>
          <div className="spca-head">
            <div>
              <h1>Monthly</h1>
              <p className="spca-sub">Every month by topic, its PDF and its test</p>
            </div>
            {savedList.length > 0 && (
              <div className="spca-ctrls">
                <button type="button" className="spca-btn" onClick={() => setView("saved")}>
                  🔖 Saved ({savedList.length})
                </button>
              </div>
            )}
          </div>

          <div style={{ marginTop: 16 }}>
            {MONTH_CATALOG.map((m) => {
              const bundle = monthBundles[m.key];
              const mTotal = bundle?.flat.length || m.total;
              const mRead = bundle ? bundle.flat.filter((e) => readIds.has(e.id)).length : 0;
              const pct = mTotal > 0 && mRead > 0 ? Math.max(2, Math.round((mRead / mTotal) * 100)) : 0;
              const pdfs = m.data?.pdfs || [];
              return (
                <div key={m.key} className="spca-mcard">
                  <div className="top">
                    <h2>{m.key === "december-2026" ? (
                      <Link href="/current-affairs/december-2026">{m.label}</Link>
                    ) : m.label}</h2>
                    <span className="rd">
                      {m.ready ? `${mRead}/${mTotal} read` : `${mTotal} updates · Coming soon`}
                    </span>
                  </div>
                  <div className="bar">
                    <i style={{ width: `${pct}%` }} />
                  </div>
                  <div className="btns">
                    {m.key === "december-2026" && (
                      <Link className="spca-btn" href="/current-affairs/december-2026">Month overview</Link>
                    )}
                    <button
                      type="button"
                      className="spca-btn"
                      disabled={!m.ready}
                      onClick={() => openMonth(m.key, "month", "detailed")}
                    >
                      Read by topic
                    </button>
                    <button
                      type="button"
                      className="spca-btn"
                      disabled={!m.ready}
                      onClick={() => openMonth(m.key, "month", "oneliner")}
                    >
                      One-liner table
                    </button>
                    <button
                      type="button"
                      className="spca-btn"
                      disabled={!m.ready}
                      onClick={() => openMonth(m.key, "days")}
                    >
                      Day by day
                    </button>
                    <div className="spca-pdfwrap">
                      <button
                        type="button"
                        className="spca-btn"
                        disabled={!m.ready || !pdfs.length}
                        aria-expanded={pdfMenuMonth === m.key}
                        onClick={() => setPdfMenuMonth((cur) => (cur === m.key ? null : m.key))}
                      >
                        PDF ▾
                      </button>
                      {pdfMenuMonth === m.key && pdfs.length > 0 && (
                        <div className="spca-pdfpop" role="menu">
                          {pdfs.map((p, idx) => (
                            <a key={idx} href={p.url} target="_blank" rel="noopener noreferrer" role="menuitem">
                              ↓ {p.label}
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                    {m.testLabel && (
                      <Link className="spca-btn gold" href="/current-affairs">
                        {m.testLabel}
                      </Link>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ───────────────────────────── MONTH VIEW (Detailed + One-liner) ───────────────────────────── */}
      {view === "month" && (
        <div>
          <div className="spca-crumb">
            <button type="button" className="spca-linkbtn" onClick={() => setView("hub")}>
              CA Home
            </button>{" "}
            › <b>{currentCatalog.label}</b>
            {currentCatalog.key === "december-2026" && (
              <Link className="spca-linkbtn acc" href="/current-affairs/december-2026">Month overview</Link>
            )}
            <span className="spca-mswitch">
              {MONTH_CATALOG.filter((m) => m.ready).map((m) => (
                <button
                  key={m.key}
                  type="button"
                  className={`spca-mchip ${m.key === currentCatalog.key ? "on" : ""}`}
                  onClick={() => openMonth(m.key, "month")}
                >
                  {m.label}
                </button>
              ))}
            </span>
          </div>

          <div className="spca-head">
            <div>
              <h1>{currentCatalog.label}</h1>
              <p className="spca-sub">
                {monthTotal} updates by topic · read here, download the PDF, or test yourself ·{" "}
                <button type="button" className="spca-linkbtn acc" onClick={() => setView("days")}>
                  Day by day ›
                </button>
              </p>
              <div className="spca-prog">
                <div className="track">
                  <i style={{ width: `${monthPct}%` }} />
                </div>
                <span>
                  <b>{monthPct}%</b> read ({monthReadCount}/{monthTotal})
                </span>
              </div>
            </div>

            <div className="spca-ctrls">
              <div className="spca-seg" role="group" aria-label="Reading mode">
                <button
                  type="button"
                  className={mode === "detailed" ? "on" : ""}
                  aria-pressed={mode === "detailed"}
                  onClick={() => setMode("detailed")}
                >
                  Detailed
                </button>
                <button
                  type="button"
                  className={mode === "oneliner" ? "on" : ""}
                  aria-pressed={mode === "oneliner"}
                  onClick={() => setMode("oneliner")}
                >
                  One-liner
                </button>
              </div>
              {pdfEn && (
                <a className="spca-btn" href={pdfEn.url} target="_blank" rel="noopener noreferrer">
                  ↓ PDF English
                </a>
              )}
              {pdfHi && (
                <a className="spca-btn" href={pdfHi.url} target="_blank" rel="noopener noreferrer">
                  ↓ PDF हिन्दी
                </a>
              )}
              {currentCatalog.testLabel && (
                <Link className="spca-btn gold" href="/current-affairs">
                  {currentCatalog.testLabel}
                </Link>
              )}
            </div>
          </div>

          {/* Mobile topic selector */}
          <select
            className="spca-mtopic"
            aria-label="Topic"
            value={activeTopicBundle?.slug || ""}
            onChange={(e) => {
              setActiveTopicSlug(e.target.value);
              setSelectedIdx(0);
            }}
          >
            {topics.map((t) => {
              const tm = getTopicMeta(t.slug);
              const tRead = t.items.filter((x) => readIds.has(x.id)).length;
              return (
                <option key={t.slug} value={t.slug}>
                  {tm.shortName} ({tRead}/{t.items.length} read)
                </option>
              );
            })}
          </select>

          <div className="spca-sechead">
            <span className="sec">
              {activeTopicIdx} · {activeTopicMeta.shortName.toUpperCase()}
            </span>
            <button type="button" className="spca-linkbtn st" onClick={() => setView("topic")}>
              <b>
                {activeTopicMeta.shortName}: {topicReadCount}/{topicItems.length} read
              </b>{" "}
              · list ›
            </button>
          </div>

          <div className="spca-grid">
            {/* LEFT COLUMN: One-liner table OR Detailed single-card reader */}
            {mode === "oneliner" ? (
              <section className="spca-feed" aria-label={`${activeTopicMeta.shortName} one-liners`}>
                <div className="spca-fhead">
                  <span>
                    NEWS
                    <small>OF</small>
                  </span>
                  <span className="on">ONE-LINER</span>
                  <span style={{ textAlign: "right" }}>🔥</span>
                </div>
                {topicItems.map((entry) => {
                  const isRead = readIds.has(entry.id);
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      className={`spca-row spca-row-btn ${isRead ? "read" : ""}`}
                      onClick={() => openEntry(entry)}
                    >
                      <span className="dt">{entry.dates.shortNews}</span>
                      <span className="tx">
                        <span dangerouslySetInnerHTML={{ __html: highlightTextHtml(entry.item.summary) }} />
                        {isRead && <span className="spca-rdmark" aria-label="Read"> ✓</span>}
                      </span>
                      <span className="fx">
                        🔥<span>{entry.imp.times}x</span>
                      </span>
                    </button>
                  );
                })}
              </section>
            ) : activeEntry ? (
              <article className="spca-rcard" aria-label={activeEntry.headline}>
                <div className="spca-det-meta">
                  <span>
                    News of {activeEntry.dates.longNews} · {activeEntry.dates.shortEdition} edition
                  </span>
                  <span>
                    Update {activeEntry.globalIdx + 1} of {monthTotal} this month
                  </span>
                </div>

                <div className="spca-det-actions">
                  <span className={`spca-chip imp-${activeEntry.imp.level}`}>
                    {activeTopicMeta.shortName} · 🔥 {activeEntry.imp.times}× {activeEntry.imp.label}
                  </span>

                  <div className="spca-tools">
                    <div className="spca-gear" ref={gearRef}>
                      <button
                        type="button"
                        className="spca-toolbtn"
                        aria-label="Reading settings"
                        aria-expanded={gearOpen}
                        onClick={() => setGearOpen((o) => !o)}
                      >
                        ⚙
                      </button>
                      {gearOpen && (
                        <div className="spca-gp" role="dialog" aria-label="Reading settings">
                          <b>Highlight key words</b>
                          {(
                            [
                              ["bold", "Bold"],
                              ["color", "Colour"],
                              ["mark", "Highlight"],
                              ["under", "Underline"],
                            ] as const
                          ).map(([k, label]) => (
                            <label key={k}>
                              <input
                                type="checkbox"
                                checked={stylePrefs[k]}
                                onChange={() => toggleStylePref(k)}
                              />{" "}
                              {label}
                            </label>
                          ))}
                          <span className="spca-gp-hint">Default: Bold only. Your choice is remembered.</span>
                          <button type="button" className="spca-btn" onClick={() => setGearOpen(false)}>
                            Done
                          </button>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      className={`spca-lkbtn ${savedSet.has(activeEntry.id) ? "on" : ""}`}
                      aria-pressed={savedSet.has(activeEntry.id)}
                      onClick={() => toggleSave(activeEntry)}
                    >
                      {savedSet.has(activeEntry.id) ? "🔖 Saved" : "🔖 Save"}
                    </button>
                    <span className="spca-sep">·</span>
                    <button type="button" className="spca-lkbtn" onClick={() => void shareEntry(activeEntry)}>
                      ↗ Share
                    </button>
                  </div>
                </div>

                <h2 className="spca-det-title">{activeEntry.headline}</h2>
                <div
                  className="spca-det-summary"
                  dangerouslySetInnerHTML={{ __html: highlightTextHtml(activeEntry.item.summary) }}
                />

                <div className="spca-remember">
                  <h4>Remember for the exam</h4>
                  <ul>
                    {splitFacts(activeEntry.item.summary).map((fact, idx) => (
                      <li key={idx} dangerouslySetInnerHTML={{ __html: highlightTextHtml(fact) }} />
                    ))}
                  </ul>
                </div>

                <div className="spca-duo">
                  <div className="spca-box">
                    <h4>Background · Connect to static GK</h4>
                    <p
                      dangerouslySetInnerHTML={{
                        __html: highlightTextHtml(activeTopicBundle.topic.desc || activeTopicMeta.defaultDesc),
                      }}
                    />
                  </div>
                  <div className="spca-box">
                    <h4>How it can be asked</h4>
                    <ul>
                      {activeTopicMeta.angles.map((ang, idx) => (
                        <li key={idx}>{ang}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="spca-more">
                  <button type="button" className="spca-btn" onClick={() => setView("topic")}>
                    {activeTopicMeta.icon} More {activeTopicMeta.shortName} this month ({topicItems.length}) ›
                  </button>
                  {activeEntry.item.url && (
                    <a
                      className="spca-src-link"
                      href={activeEntry.item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Source: blackbook.co.in ↗
                    </a>
                  )}
                </div>

                <div className="spca-pn">
                  <button
                    type="button"
                    className="spca-btn"
                    disabled={activeEntry.globalIdx <= 0}
                    onClick={() => stepArticle(-1)}
                  >
                    ‹ Previous
                  </button>
                  <span className="spca-pn-mid">
                    {activeTopicMeta.shortName} · {activeEntry.idxInTopic + 1} of {topicItems.length}
                  </span>
                  <button
                    type="button"
                    className="spca-btn"
                    disabled={activeEntry.globalIdx >= monthTotal - 1}
                    onClick={() => stepArticle(1)}
                  >
                    Next ›
                  </button>
                </div>
              </article>
            ) : null}

            {/* RIGHT RAIL: Sticky Topics */}
            <aside className="spca-rail" aria-label="Topics">
              <h3>Topics</h3>
              {topics.map((t) => {
                const tm = getTopicMeta(t.slug);
                const tRead = t.items.filter((x) => readIds.has(x.id)).length;
                const isOn = t.slug === activeTopicBundle?.slug;
                return (
                  <button
                    key={t.slug}
                    type="button"
                    className={`spca-t ${isOn ? "on" : ""}`}
                    aria-current={isOn ? "true" : undefined}
                    onClick={() => {
                      setActiveTopicSlug(t.slug);
                      setSelectedIdx(0);
                    }}
                  >
                    <span className="n">{tm.shortName}</span>
                    <span className="c">
                      {tRead}/{t.items.length}
                    </span>
                  </button>
                );
              })}
            </aside>
          </div>
        </div>
      )}

      {/* ───────────────────────────── TOPIC LIST VIEW (list ›) ───────────────────────────── */}
      {view === "topic" && activeTopicBundle && (
        <div>
          <div className="spca-crumb">
            <button type="button" className="spca-linkbtn" onClick={() => setView("hub")}>
              CA Home
            </button>{" "}
            ›{" "}
            <button type="button" className="spca-linkbtn" onClick={() => setView("month")}>
              {currentCatalog.label}
            </button>{" "}
            › <b>{activeTopicMeta.shortName}</b>
          </div>

          <div className="spca-head">
            <div>
              <h1>
                {activeTopicMeta.icon} {activeTopicMeta.shortName} · {currentCatalog.label}
              </h1>
              <p className="spca-sub">
                {topicReadCount}/{topicItems.length} read · in date order
              </p>
              <div className="spca-prog">
                <div className="track">
                  <i
                    style={{
                      width: `${topicItems.length ? Math.round((topicReadCount / topicItems.length) * 100) : 0}%`,
                    }}
                  />
                </div>
              </div>
            </div>
            <div className="spca-ctrls">
              <button type="button" className="spca-btn" onClick={() => setView("month")}>
                ← Back to {currentCatalog.label}
              </button>
            </div>
          </div>

          <div className="spca-feed" style={{ marginTop: 14, maxWidth: 880 }}>
            {topicItems.map((entry) => {
              const isRead = readIds.has(entry.id);
              return (
                <button
                  key={entry.id}
                  type="button"
                  className={`spca-srow ${isRead ? "read" : ""}`}
                  onClick={() => openEntry(entry)}
                >
                  <span className="ic">{isRead ? "✅" : activeTopicMeta.icon}</span>
                  <span className="svt">
                    <b>{entry.headline}</b>
                    <span className="mut">
                      {entry.dates.shortEdition} edition · news of {entry.dates.shortNews}
                      {entry.imp.level === "A" ? " · 🔥 Must-know" : ""}
                      {isRead ? " · read" : ""}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* ───────────────────────────── DAY BY DAY VIEW ───────────────────────────── */}
      {view === "days" && (
        <div>
          <div className="spca-crumb">
            <button type="button" className="spca-linkbtn" onClick={() => setView("hub")}>
              CA Home
            </button>{" "}
            ›{" "}
            <button type="button" className="spca-linkbtn" onClick={() => setView("month")}>
              {currentCatalog.label}
            </button>{" "}
            › <b>Day by day</b>
          </div>

          <div className="spca-head">
            <div>
              <h1>{currentCatalog.label} · Day by day</h1>
              <p className="spca-sub">
                {dayGroups.length} editions · {monthTotal} updates
              </p>
            </div>
            <div className="spca-ctrls">
              <button type="button" className="spca-btn" onClick={() => setView("month")}>
                Read by topic
              </button>
            </div>
          </div>

          <div className="spca-daygroups">
            {dayGroups.map((grp) => {
              const grpRead = grp.items.filter((e) => readIds.has(e.id)).length;
              return (
                <section key={grp.iso} className="spca-mcard">
                  <div className="top">
                    <h2>
                      {grp.edLabel} <span className="rd">· {grp.newsLabel}</span>
                    </h2>
                    <span className="rd">
                      {grpRead}/{grp.items.length} read
                    </span>
                  </div>
                  <div className="spca-dayitems">
                    {grp.items.map((entry) => {
                      const tm = getTopicMeta(entry.topicSlug);
                      const isRead = readIds.has(entry.id);
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          className="spca-srow"
                          onClick={() => openEntry(entry)}
                        >
                          <span className="ic">{isRead ? "✅" : tm.icon}</span>
                          <span className="svt">
                            <b>{entry.headline}</b>
                            <span className="mut">
                              {tm.shortName} · 🔥 {entry.imp.times}×
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      )}

      {/* ───────────────────────────── SAVED VIEW ───────────────────────────── */}
      {view === "saved" && (
        <div>
          <div className="spca-crumb">
            <button type="button" className="spca-linkbtn" onClick={() => setView("hub")}>
              CA Home
            </button>{" "}
            › <b>Saved</b>
          </div>

          <div className="spca-head">
            <div>
              <h1>Saved updates</h1>
              <p className="spca-sub">
                {savedList.length ? `${savedList.length} saved on this device` : "Updates you bookmark while reading"}
              </p>
            </div>
            <div className="spca-ctrls">
              <button type="button" className="spca-btn" onClick={() => setView("month")}>
                Continue reading
              </button>
            </div>
          </div>

          {savedList.length > 0 ? (
            <div className="spca-feed" style={{ marginTop: 14, maxWidth: 880 }}>
              {savedList.map((s) => {
                const tm = getTopicMeta(s.topicSlug);
                const bundle = monthBundles[s.monthKey];
                const match = bundle?.flat.find((e) => e.id === s.id);
                return (
                  <div key={s.id} className="spca-svrow">
                    <button
                      type="button"
                      className="spca-srow"
                      style={{ flex: 1 }}
                      onClick={() => {
                        if (match) openEntry(match);
                      }}
                    >
                      <span className="ic">{tm.icon}</span>
                      <span className="svt">
                        <b>{headlineOf(s.summary)}</b>
                        <span className="mut">
                          {s.date} · {tm.shortName}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="spca-btn"
                      onClick={() => {
                        const next = savedList.filter((x) => x.id !== s.id);
                        setSavedList(next);
                        saveSavedEntries(next);
                      }}
                    >
                      Remove
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="spca-mcard" style={{ marginTop: 14, maxWidth: 880 }}>
              <h2>Nothing saved yet.</h2>
              <p className="spca-sub">Tap 🔖 Save on any update while reading and it will be kept here.</p>
            </div>
          )}
        </div>
      )}

      {toastMsg && (
        <div className="spca-toast" role="status">
          {toastMsg}
        </div>
      )}
    </div>
  );
}
