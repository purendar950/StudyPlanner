"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { BLACKBOOK, newsMonths } from "./blackbook-links";
import { useEditionCutoff } from "./useEditionCutoff";
import type { ArchivePlan } from "./archive-plan";
import { MonthStatus, useMonths } from "./month-cache";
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
import { NewsQuiz } from "./NewsQuiz";
import { archiveFilter } from "./archive-search";
import "./monthly.css";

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
  plan,
  embedded = false,
  initialMonth,
  initialQuery = "",
  initialTopic = "polity",
  initialIndex = 0,
  initialMode = "detailed",
  initialView = "hub",
}: {
  plan: ArchivePlan;
  embedded?: boolean;
  initialMonth?: string;
  initialQuery?: string;
  initialTopic?: string;
  initialIndex?: number;
  initialMode?: ReadMode;
  initialView?: "hub" | "month";
}) {
  const MONTH_CATALOG = plan.calendar;
  const cutoff = useEditionCutoff();
  const months = useMemo(() => {
    const latest = MONTH_CATALOG[0].iso + "-02";
    return newsMonths(MONTH_CATALOG[MONTH_CATALOG.length - 1].iso, cutoff > latest ? cutoff : latest);
  }, [cutoff, MONTH_CATALOG]);
  const [view, setView] = useState<ViewMode>(initialMonth ? "month" : initialView);
  const [monthKey, setMonthKey] = useState<string>(initialMonth || MONTH_CATALOG[0].key);
  const [activeTopicSlug, setActiveTopicSlug] = useState<string>(normalizeTopicSlug(initialTopic));
  const [selectedIdx, setSelectedIdx] = useState<number>(initialIndex);
  const [mode, setMode] = useState<ReadMode>(initialMode);

  const [readIds, setReadIds] = useState<Set<string>>(() => new Set());
  const [savedList, setSavedList] = useState<SavedEntry[]>([]);
  const [stylePrefs, setStylePrefs] = useState<ReadingStyle>(DEFAULT_STYLE);
  const [gearOpen, setGearOpen] = useState(false);
  const [pdfMenuMonth, setPdfMenuMonth] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(Boolean(initialQuery) || embedded);
  const [searchQuery, setSearchQuery] = useState(initialQuery);
  const [selectedMonths, setSelectedMonths] = useState<string[] | null>(null);
  const searching = searchOpen && !!searchQuery.trim();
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

  const [page,setPage] = useState(0);
  const matches = useMemo(()=>archiveFilter(searchQuery),[searchQuery]);
  const needed = searching ? MONTH_CATALOG.filter(m=>matches.includesMonth(m.iso)).map(m=>m.key)
    : view==="saved" ? savedList.map(s=>s.monthKey) : view==="hub" ? [] : [monthKey];
  const {archive,loading,failed,retry} = useMonths(plan,needed,searching ? 280 : 0);
  const monthBundles = useMemo(() => Object.fromEntries(
    archive.map(m=>[m.key,buildFlatMonth(m.key,m.data)])), [archive]);
  function chooseMonths(next:string[]|null) { setSelectedMonths(next); setPage(0); }

  const currentCatalog = useMemo(
    () => MONTH_CATALOG.find((m) => m.key === monthKey) || MONTH_CATALOG[0],
    [monthKey, MONTH_CATALOG]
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
    if (!searching && !loading && view === "month" && mode === "detailed" && activeEntry) {
      markRead(activeEntry.id);
    }
  }, [view, mode, activeEntry, markRead, searching]);

  const openMonth = useCallback(
    (key: string, targetView: "month" | "days" = "month", targetMode?: ReadMode) => {
      const cat = MONTH_CATALOG.find((m) => m.key === key);
      if (!cat) return;
      setMonthKey(key);
      const b = monthBundles[key];
      setActiveTopicSlug(b?.topics[0]?.slug ?? Object.keys(cat.counts)[0] ?? "polity");
      setSelectedIdx(0);
      if (targetMode) setMode(targetMode);
      setView(targetView);
      setPdfMenuMonth(null);
      setGearOpen(false);
    },
    [monthBundles, MONTH_CATALOG]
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
    if (searching || view !== "month" || mode !== "detailed") return;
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
  }, [view, mode, stepArticle, searching]);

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

  const searchResults = useMemo(() => {
    if (!searching || loading) return [];
    // Use the news month, not the next day's edition date. Keep all results.
    return [...MONTH_CATALOG].reverse().flatMap(({key,label,iso})=>{
      const items = (monthBundles[key]?.flat ?? []).filter(matches)
        .sort((a,b)=>a.dates.isoNews.localeCompare(b.dates.isoNews));
      return items.length ? [{key,label,iso,items}] : [];
    });
  }, [searching, matches, loading, MONTH_CATALOG, monthBundles]);
  const matchCount = searchResults.reduce((n,g)=>n+g.items.length,0);
  // Keep broad searches responsive while typing. "All months" is always available.
  const visibleMonths = selectedMonths ?? (matchCount > 600 ? [searchResults[0].iso] : []);
  const visibleMonth = visibleMonths.length>1 ? "custom" : searchResults.find(g=>g.iso===visibleMonths[0])?.key ?? "all";
  const visibleResults = searchResults.filter(g=>!visibleMonths.length || visibleMonths.includes(g.iso));
  const visibleCount = visibleResults.reduce((total,g)=>total+g.items.length,0);
  const pageSize=40;
  const start=Math.min(page, Math.max(0,Math.ceil(visibleCount/pageSize)-1))*pageSize;
  let offset=0;
  const pageResults=visibleResults.flatMap(g=>{
    const rows=g.items.slice(Math.max(0,start-offset), Math.max(0,start+pageSize-offset));
    offset+=g.items.length;
    return rows.length ? [{...g,rows}] : [];
  });
  const searchScope = useMemo(()=>{
    const items = searchResults.flatMap(g=>g.items);
    const section = items[0]?.topicSlug;
    return {
      months:searchResults.map(g=>({month:g.iso,count:g.items.length})),
      articleIds:items.map(item=>item.id),
      label:section && items.every(item=>item.topicSlug===section) ? getTopicMeta(section).shortName : "Current affairs",
    };
  },[searchResults]);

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

  const pdfEn = pickPdfButton(currentCatalog.pdfs, "English");
  const pdfHi = pickPdfButton(currentCatalog.pdfs, "हिन्दी");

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
              onClick={() => {setSearchOpen(false);openMonth(currentCatalog.key, "days");}}
            >
              Day by day
            </button>
            <Link href="/current-affairs?tab=quiz" className="spca-tab">
              Quizzes
            </Link>
            <button
              type="button"
              className={`spca-tab ${view === "hub" || view === "month" || view === "topic" ? "on" : ""}`}
              onClick={() => {setView("hub");setSearchQuery("");chooseMonths(null);}}
            >
              Monthly
            </button>
            <button
              type="button"
              className={`spca-tab ${view === "saved" ? "on" : ""}`}
              onClick={() => {setView("saved");setSearchOpen(false);}}
            >
              Saved {savedList.length > 0 && <span className="spca-badge-n">{savedList.length}</span>}
            </button>
            <div className="spca-right">
              <Link href="/current-affairs?tab=quiz" className="spca-pill">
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

          {!searching && stripDays.length > 0 && (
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

      {!searchOpen && (embedded || searchQuery) && <button className="spca-pill" onClick={()=>setSearchOpen(true)}>
        {searchQuery ? "← Back to search results" : "Search all months"}
      </button>}
      {searchOpen && (
        <div className="spca-searchbar">
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => {setSearchQuery(e.target.value);chooseMonths(null);}}
            maxLength={200} placeholder="Search all months, e.g. Sci-Tech 2026 or ISRO…"
            aria-label="Search current affairs updates"
          />
          {searchQuery && (
            <button type="button" className="spca-btn" onClick={() => {setSearchQuery("");chooseMonths(null);}}>
              Clear
            </button>
          )}
        </div>
      )}

      {loading && <MonthStatus failed={failed} retry={retry}/>}
      {searching && !loading && (
        <section className="spca-search-results" aria-label="Archive results">
          <div className="spca-result-heading">
            <div>
              <h2>{visibleCount<matchCount && visibleCount+" of "}{matchCount} {matchCount===1?"update":"updates"}</h2>
              <span className="spca-sub">{searchResults.length ? "News by month · "+searchResults[0].label+
                (searchResults.length>1 ? " – "+searchResults[searchResults.length-1].label : "")
                : "Try another topic or date range."}</span>
            </div>
            {searchResults.length>1 && <select aria-label="Filter results by month" value={visibleMonth}
              onChange={e=>{
                const group=searchResults.find(g=>g.key===e.target.value);
                chooseMonths(group ? [group.iso] : []);
              }}>
              {visibleMonth==="custom" && <option value="custom" disabled>{visibleMonths.length} selected months</option>}
              <option value="all">All {searchResults.length} months</option>
              {searchResults.map(g=><option key={g.key} value={g.key}>{g.label} ({g.items.length})</option>)}
            </select>}
          </div>
          <NewsQuiz key={searchQuery} {...searchScope} selection={visibleMonths} onMonths={chooseMonths} expanded/>
          {visibleCount>pageSize && <nav className="spca-result-nav" aria-label="Search pages">
            <button className="spca-btn" type="button" disabled={!start} onClick={()=>setPage(p=>p-1)}>Previous</button>
            <span aria-live="polite">{start+1}–{Math.min(start+pageSize,visibleCount)} of {visibleCount}</span>
            <button className="spca-btn" type="button" disabled={start+pageSize>=visibleCount} onClick={()=>setPage(p=>p+1)}>Next</button>
          </nav>}
          {pageResults.map(g=>(
            <section key={g.key} className="spca-feed" aria-label={g.label}>
              <h3>{g.label} <span>{g.items.length}</span></h3>
              {g.rows.map(entry=>(
                <button key={entry.id} type="button" className="spca-row spca-row-btn"
                  onClick={() => {openEntry(entry);setSearchOpen(false);window.scrollTo(0,0);}}>
                  <span className="dt">{entry.dates.shortNews}</span>
                  <span className="tx">
                    <span className="spca-inline-tag">{getTopicMeta(entry.topicSlug).shortName}</span>{" "}
                    <span dangerouslySetInnerHTML={{ __html: highlightTextHtml(entry.item.summary) }} />
                    {readIds.has(entry.id) && <span className="spca-rdmark" aria-label="Read"> ✓</span>}
                  </span>
                  <span className="fx">🔥<span>{entry.imp.times}x</span></span>
                </button>
              ))}
            </section>
          ))}
        </section>
      )}

      {/* ───────────────────────────── HUB VIEW ───────────────────────────── */}
      {!searching && !loading && view === "hub" && (
        <div>
          <div className="spca-crumb">
            <b>CA Home</b> › Monthly
          </div>
          <div className="spca-head">
            <div>
              <h1>Monthly</h1>
              <p className="spca-sub">Browse by topic or edition date</p>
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
            {months.map(({ key, label }) => {
              const m = MONTH_CATALOG.find(entry => entry.key === key);
              if (!m) return (
                <div className="spca-mcard" key={key}>
                  <div className="top">
                    <h2>{label}</h2>
                    <a className="spca-btn" href={BLACKBOOK + "/" + key} target="_blank" rel="noopener noreferrer">
                      Read on Blackbook ↗
                    </a>
                  </div>
                </div>
              );
              const bundle = monthBundles[m.key];
              const mTotal = bundle?.flat.length || m.total;
              const mRead = [...readIds].filter(id=>id.startsWith(m.key+":")).length;
              const pct = mTotal > 0 && mRead > 0 ? Math.max(2, Math.round((mRead / mTotal) * 100)) : 0;
              const pdfs = m.pdfs || [];
              return (
                <div key={m.key} className="spca-mcard">
                  <div className="top">
                    <h2><Link href={"/current-affairs/" + m.key}>{m.label}</Link></h2>
                    <span className="rd">
                      {mRead}/{mTotal} read
                    </span>
                  </div>
                  <div className="bar">
                    <i style={{ width: `${pct}%` }} />
                  </div>
                  <div className="btns">
                    <Link className="spca-btn" href={"/current-affairs/" + m.key}>Month overview</Link>
                    <button
                      type="button"
                      className="spca-btn"
                      onClick={() => openMonth(m.key, "month", "detailed")}
                    >
                      Read by topic
                    </button>
                    <button
                      type="button"
                      className="spca-btn"
                      onClick={() => openMonth(m.key, "month", "oneliner")}
                    >
                      One-liner table
                    </button>
                    <button
                      type="button"
                      className="spca-btn"
                      onClick={() => openMonth(m.key, "days")}
                    >
                      Day by day
                    </button>
                    <a className="spca-btn" href={BLACKBOOK + "/" + m.key} target="_blank" rel="noopener noreferrer">
                      Blackbook ↗
                    </a>
                    {pdfs.length > 0 && <div className="spca-pdfwrap">
                      <button
                        type="button"
                        className="spca-btn"
                        disabled={!pdfs.length}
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
                    </div>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ───────────────────────────── MONTH VIEW (Detailed + One-liner) ───────────────────────────── */}
      {!searching && !loading && view === "month" && (
        <div>
          <div className="spca-crumb">
            <button type="button" className="spca-linkbtn" onClick={() => setView("hub")}>
              CA Home
            </button>{" "}
            › <b>{currentCatalog.label}</b>
            <Link className="spca-linkbtn acc" href={"/current-affairs/" + currentCatalog.key}>Month overview</Link>
            <span className="spca-mswitch">
              {MONTH_CATALOG.map((m) => (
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
            <Link className="spca-pill" prefetch={false}
              href={"/current-affairs/monthly?"+new URLSearchParams({q:activeTopicMeta.shortName+" "+currentCatalog.key.slice(-4)})}>
              Full year · {currentCatalog.key.slice(-4)}
            </Link>
            <button type="button" className="spca-linkbtn st" onClick={() => setView("topic")}>
              <b>
                {activeTopicMeta.shortName}: {topicReadCount}/{topicItems.length} read
              </b>{" "}
              · list ›
            </button>
          </div>

          <NewsQuiz key={currentCatalog.iso+activeTopicMeta.slug} label={activeTopicMeta.shortName}
            initialMonth={currentCatalog.iso} section={activeTopicMeta.slug}
            months={MONTH_CATALOG.filter(m=>m.iso.slice(0,4)===currentCatalog.iso.slice(0,4)).reverse().flatMap(m=>{
              const count=m.counts[activeTopicMeta.slug];
              return count ? [{month:m.iso,count}] : [];
            })}/>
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
                      Source · Blackbook ↗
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
      {!searching && !loading && view === "topic" && activeTopicBundle && (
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
      {!searching && !loading && view === "days" && (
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
      {!searching && !loading && view === "saved" && (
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
