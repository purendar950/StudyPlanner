import { useState } from "react";
import { ArrowRight, ChevronRight, Clock3, Play, RotateCcw } from "lucide-react";
import type { EnglishProgress } from "@/lib/english-review";
import { chunks, fmt, matchesQuestion, questionSource, type Bank, type Question, type Unit } from "./topic-bank";
import { Pager, Reader, type SavedProps } from "./TopicReader";

export type Launch = (questions: Question[], title: string, timed?: boolean, limit?: number, resume?: boolean) => void;
export type StartRun = (list: Question[], title: string) => void;
type Tools = { bank: Bank; progress: EnglishProgress; start: StartRun; launch: Launch };

function examGroup(q: Question) {
  if (!q.e?.trim()) return "Unspecified";
  return /\bssc\b/i.test(q.e) ? "SSC" : "Other exams";
}

export function TopicLists({ bank, practice, progress, select, start, resume, page, go, filters, change }: Omit<Tools, "launch"> & {
  select: (unit: Unit) => void; practice: boolean; resume: () => void;
  page: number; go: (n: number) => void;
  filters: Filters; change: (next: Filters) => void;
}) {
  const { term, year, exam, chapter } = filters;
  const query = term.toLowerCase().trim();
  const filtered = Boolean(query || year || exam || chapter);
  const matches = (q: Question) => (!exam || examGroup(q) === exam) && (!year || year === q.y);
  const groups = new Set<string>(bank.questions.map(examGroup));
  const units = filtered ? bank.units.filter(u => {
    if (chapter && chapter !== u.id) return false;
    const byTitle = u.title.toLowerCase().includes(query);
    return u.questions.some(q => matches(q) && (byTitle || matchesQuestion(q, query)));
  }) : bank.units;
  const pool = filtered ? units.flatMap(u => {
    const byTitle = u.title.toLowerCase().includes(query);
    return u.questions.filter(q => matches(q) && (byTitle || matchesQuestion(q, query)));
  }) : bank.questions;
  const pack = practice && !bank.passages;
  const lists = pack ? chunks(pool, 20).map((questions, i) => ({ id: "pack-" + i, title: "Practice set " + (i + 1), questions })) : units;
  const perPage = 12;
  const pages = Math.ceil(lists.length / perPage);
  const index = Math.min(page, Math.max(0, pages - 1));
  const run = progress.run;
  const title = bank.passages ? bank.id === "rc" ? "Reading passages" : "Cloze passages"
    : practice ? "Practice sets" : bank.chapters ? "Chapters" : "PYQ sets";
  const changeFilter = (update: Partial<Filters>) => { change({ ...filters, ...update }); go(0); };
  return <section id="ep-units" className="ep-reader">
    {practice && run && run.at < run.keys.length && run.keys.every(key => bank.byKey.has(key)) &&
      <button className="ep-resume" onClick={resume}><Play size={17}/> Resume {run.title} · Q{run.at + 1}/{run.keys.length}<ArrowRight size={17}/></button>}
    <h2 className="mmh-rc-hdr ep-list-title" id="ep-list-title">{title} ({fmt(lists.length)})</h2>
    <div className="ep-toolbar">
      <input type="search" aria-label="Find questions or chapters" placeholder={bank.chapters ? "Search chapters or questions…" : "Search questions or passages…"}
        value={term} onChange={e => changeFilter({ term: e.target.value })}/>
      {groups.size > 1 && <select aria-label="Exam" value={exam} onChange={e => changeFilter({ exam: e.target.value })}>
        <option value="">All exams</option>
        {["SSC","Other exams","Unspecified"].filter(g => groups.has(g)).map(g => <option key={g}>{g}</option>)}
      </select>}
      {!!bank.years.length && <select aria-label="Year" value={year} onChange={e => changeFilter({ year: e.target.value })}>
        <option value="">All years</option>{bank.years.map(y => <option key={y}>{y}</option>)}
      </select>}
      {practice && bank.chapters && <select aria-label="Chapter" value={chapter} onChange={e => changeFilter({ chapter: e.target.value })}>
        <option value="">All chapters</option>{bank.units.map(u => <option key={u.id} value={u.id}>{u.title}</option>)}
      </select>}
      {filtered && <button className="ep-button" onClick={() => changeFilter(emptyFilters)}>Clear</button>}
    </div>
    {filtered && !!units.length && <div className="ep-between ep-info">
      <span>{fmt(pool.length)} matching PYQs{!pack && " · Cards open the whole " + (bank.passages ? "passage" : bank.chapters ? "chapter" : "set")}</span>
      {!pack && <button className="ep-button" onClick={() => start(pool.slice(0, 20), "Search results")}>Practice {Math.min(20, pool.length)}</button>}
    </div>}
    {!lists.length && <p className="ep-info">No matches. Try another search or clear the filters.</p>}
    <div className="mmh-nav-list ep-topics" role="group" aria-labelledby="ep-list-title">
      {lists.slice(index * perPage, (index + 1) * perPage).map((unit, i) => {
        const done = unit.questions.filter(q => progress.choices[q.key] >= 0).length;
        const first = unit.questions[0];
        const num = index * perPage + i + 1;
        const meta = bank.passages ? questionSource(first) : "";
        const excerpt = (bank.passages ? first.passage : !bank.chapters || practice ? first.q : "")?.replace(/\*\*|\{\{\d+\}\}/g, "").trim();
        return <button type="button" key={unit.id} id={"ep-chapter-" + unit.id}
          className="mmh-nav-card ep-unit" onClick={() => practice ? start(unit.questions, unit.title) : select(unit)}>
          <span className="mmh-ico-wrap mmh-ico-blue ep-index">{practice ? <Play size={16}/> : num}</span>
          <span className="mmh-nc-body">
            <span className="mmh-nc-title">{unit.title}{meta && " · " + meta}</span>
            {excerpt && <span className="ep-excerpt">{excerpt.slice(0, 180)}</span>}
            <span className="mmh-nc-meta">{fmt(unit.questions.length)} PYQs{done > 0 && <b> · {done} answered</b>}</span>
          </span>
          <ChevronRight className="mmh-nc-chev" size={18} aria-hidden="true"/>
        </button>;
      })}
    </div>
    <Pager page={index} pages={pages} go={p => { go(p); document.getElementById("ep-units")?.scrollIntoView?.(); }}/>
  </section>;
}

export const emptyFilters = { term: "", year: "", exam: "", chapter: "" };
export type Filters = typeof emptyFilters;

export function Tests({ bank, progress, launch }: Omit<Tools, "start">) {
  const [size, setSize] = useState(20);
  const [timed, setTimed] = useState(true);
  const [source, setSource] = useState("all");
  const [unit, choose] = useState("");
  const group = bank.units.find(u => u.id === unit);
  const pool = source === "saved" ? bank.questions.filter(q => progress.saved[q.key])
    : source === "wrong" ? bank.questions.filter(q => progress.choices[q.key] >= 0 && progress.choices[q.key] !== q.a)
    : source === "new" ? bank.questions.filter(q => progress.choices[q.key] === undefined)
    : group?.questions ?? bank.questions;
  const count = Math.min(size, pool.length);
  const paused = progress.paused;
  return <section className="ep-panel ep-tests">
    {paused?.keys.length && paused.keys.every(key => bank.byKey.has(key)) ? <>
      <button className="ep-resume" onClick={() => launch(paused.keys.map(key => bank.byKey.get(key)!), paused.title, paused.timed, paused.keys.length, true)}>
        <Play size={15}/> Resume {paused.title} <ArrowRight size={15}/>
      </button>
      <p>Starting another test in this topic replaces the paused test.</p>
    </> : null}
    <h2>Build a test</h2>
    <p>Choose questions from {bank.title}. Each correct answer earns 2 marks. A wrong answer costs 0.5.</p>
    <div className="ep-toolbar">
      <select value={source} aria-label="Test source" onChange={e => { setSource(e.target.value); choose(""); }}>
        <option value="all">Whole topic</option><option value="new">Unseen questions</option>
        <option value="wrong">My mistakes</option><option value="saved">Saved questions</option>
      </select>
      {source === "all" && <select value={unit} aria-label="Test chapter or set" onChange={e => choose(e.target.value)}>
        <option value="">All {bank.chapters ? "chapters" : bank.passages ? "passages" : "sets"}</option>
        {bank.units.map(u => <option key={u.id} value={u.id}>{u.title}</option>)}
      </select>}
    </div>
    <h3>Questions</h3>
    <div className="ep-row">{[10,20,50].map(n => <button className="ep-button" key={n}
      aria-pressed={size === n} onClick={() => setSize(n)}>{n}</button>)}</div>
    <h3>Mode</h3>
    <div className="ep-row">{[true,false].map(t => <button className="ep-button" key={String(t)}
      aria-pressed={timed === t} onClick={() => setTimed(t)}>{t ? <><Clock3 size={15}/> Timed</> : "Untimed"}</button>)}</div>
    <p>{fmt(pool.length)} available{bank.passages && source === "all" ? " · Whole passages stay together, so the count may vary." : ""}</p>
    <button className="ep-button primary" disabled={!count}
      onClick={() => launch(pool, group?.title || bank.title, timed, size)}>
      Start test · {count} Qs {timed && " · " + Math.max(5, Math.round(count * .72)) + " min"} <ArrowRight size={16}/>
    </button>
  </section>;
}

export function Review({ bank, progress, start, launch, saved, toggle }: Tools & SavedProps) {
  const [filter, setFilter] = useState("Wrong");
  const { choices, history } = progress;
  const groups = {
    Wrong: bank.questions.filter(q => choices[q.key] >= 0 && choices[q.key] !== q.a),
    Skipped: bank.questions.filter(q => choices[q.key] === -1),
    Saved: bank.questions.filter(q => saved[q.key]),
    Correct: bank.questions.filter(q => choices[q.key] === q.a),
  };
  const items = groups[filter as keyof typeof groups];
  return <>
    <h2 className="mmh-rc-hdr ep-list-title">Review</h2>
    <div className="ep-row ep-filters">{Object.entries(groups).map(([name, list]) => <button className="ep-button" key={name}
      aria-pressed={filter === name} onClick={() => setFilter(name)}>{name} · {fmt(list.length)}</button>)}</div>
    <p className="ep-info">Your latest answers from practice and submitted tests, saved on this device.</p>
    {history.length > 0 && <details className="ep-history">
      <summary>Recent tests ({history.length}) · Latest {history[0].right}/{history[0].keys.length} correct</summary>
      {history.map(h => <div key={h.time} className="ep-between">
        <div><b>{h.title}</b><p>{new Date(h.time).toLocaleDateString()} · {h.right} correct · {h.wrong} wrong · {h.skipped} skipped</p></div>
        <button className="ep-button" onClick={() => start(h.keys.map(k => bank.byKey.get(k)).filter((q): q is Question => !!q), h.title)}>Practise again</button>
      </div>)}
    </details>}
    {items.length ? <>
      <div className="ep-row">
        <button className="ep-button primary" onClick={() => start(items.slice(0, 20), filter + " questions")}><RotateCcw size={15}/> Practice {Math.min(items.length, 20)}</button>
        <button className="ep-button" onClick={() => launch(items, filter + " questions")}>Test this list</button>
      </div>
      <Reader key={filter} questions={items} choices={choices} saved={saved} toggle={toggle} jumbled={bank.id === "pj"} grouped={bank.passages}/>
    </> : <p className="ep-panel">{filter === "Saved" ? "Use the bookmark on a question to save it here." : "No " + filter.toLowerCase() + " answers in this topic yet."}</p>}
  </>;
}
