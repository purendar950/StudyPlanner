import { useMemo, useState, type ReactNode } from "react";
import { ArrowRight, BookOpen, Calendar, CheckCircle2, Clock, ListChecks, PauseCircle, Play, RotateCcw, Target } from "lucide-react";
import type { EnglishProgress } from "@/lib/english-review";
import { chunks, emptyFilters, fmt, pickQuestions, questionSource, testMinutes, type Bank, type Filters, type Question, type Unit } from "./topic-bank";
import { Pager, Reader, type SavedProps } from "./TopicReader";

export type Launch = (questions: Question[], title: string, limit?: number) => void;
export type StartRun = (list: Question[], title: string) => void;
type Tools = { bank: Bank; progress: EnglishProgress; start: StartRun; launch: Launch };

function QuizCard({ title, count, excerpt, onStart, onContinue, attempted, minutes = testMinutes(count), children }: {
  title: string; count: number; excerpt?: string; onStart: () => void; children: ReactNode;
  onContinue?: () => void; attempted?: boolean; minutes?: number;
}) {
  return <article className="mmh-mock-card ep-quiz" aria-label={title}>
    <div className="mmh-mc-top">
      <div className="mmh-mc-info">
        <div className="mmh-mc-title-row">
          <span className="mmh-mc-title">{title}</span>
          <span className="mmh-type-pill free">Free</span>
        </div>
        {excerpt && <div className="ep-excerpt">{excerpt}</div>}
        <div className="mmh-mc-meta">
          <span><ListChecks size={13}/> {count} Qs</span>
          <span><Clock size={13}/> {minutes ? minutes + " Min" : "No timer"}</span>
          <span><Target size={13}/> {count * 2} Marks</span>
        </div>
      </div>
      {onContinue ? <button type="button" className="mmh-start-btn ep-continue" onClick={onContinue}>Continue</button>
        : attempted ? <button type="button" className="mmh-reattempt-btn" onClick={onStart}><RotateCcw size={12}/> Reattempt</button>
        : <button type="button" className="mmh-start-btn" onClick={onStart}>Start test</button>}
    </div>
    <div className="mmh-mc-foot">{children}</div>
  </article>;
}

export function TopicLists({ bank, selection, practice, progress, select, start, launch, resumeTest, resume, page, go, filters, change }: Tools & {
  resumeTest: () => void;
  selection: { pool: Question[]; units: Unit[]; filtered: boolean };
  select: (unit: Unit) => void; practice: boolean; resume: () => void;
  page: number; go: (n: number) => void;
  filters: Filters; change: (next: Filters) => void;
}) {
  const { term, year, exam, chapter } = filters;
  const { pool, units, filtered } = selection;
  const years = exam ? bank.years.filter(y => bank.examYears.get(exam)?.has(y)) : bank.years;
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
      {bank.exams.length > 1 && <select aria-label="Exam" value={exam} onChange={e => {
        const next = e.target.value;
        changeFilter({ exam: next, year: !next || bank.examYears.get(next)?.has(year) ? year : "" });
      }}>
        <option value="">All exams</option>
        {bank.exams.map(name => <option key={name}>{name}</option>)}
      </select>}
      {!!years.length && <select aria-label="Year" value={year} onChange={e => changeFilter({ year: e.target.value })}>
        <option value="">All years</option>{years.map(y => <option key={y}>{y}</option>)}
      </select>}
      {practice && bank.chapters && <select aria-label="Chapter" value={chapter} onChange={e => changeFilter({ chapter: e.target.value })}>
        <option value="">All chapters</option>{bank.units.map(u => <option key={u.id} value={u.id}>{u.title}</option>)}
      </select>}
      {filtered && <button className="ep-button" onClick={() => changeFilter(emptyFilters)}>Clear</button>}
    </div>
    {filtered && !!units.length && <div className="ep-between ep-info">
      <span>{fmt(pool.length)} matching PYQs</span>
      {!pack && <button className="ep-button" onClick={() => start(pool.slice(0, 20), "Search results")}>Practice {Math.min(20, pool.length)}</button>}
    </div>}
    {!lists.length && <p className="ep-info">No matches. Try another search or clear the filters.</p>}
    <div className="mmh-mock-list ep-quiz-grid" role="group" aria-labelledby="ep-list-title">
      {lists.slice(index * perPage, (index + 1) * perPage).map(unit => {
        const done = unit.questions.filter(q => progress.choices[q.key] >= 0).length;
        const first = unit.questions[0];
        const meta = bank.passages ? questionSource(first) : [exam, year].filter(Boolean).join(" ");
        const label = meta ? unit.title + " · " + meta : unit.title;
        const excerpt = bank.passages ? first.passage?.replace(/\*\*|\{\{\d+\}\}/g, "").trim().slice(0, 180) : "";
        const count = unit.questions.length;
        const sameSet = ({ keys }: { keys: string[] }) => keys.length === count && keys.every((key, i) => key === unit.questions[i].key);
        const paused = progress.paused && sameSet(progress.paused) ? progress.paused : null;
        const attempt = progress.history.find(sameSet);
        return <QuizCard key={unit.id} title={label} count={Math.min(50, count)} excerpt={excerpt}
          minutes={paused && !paused.timed ? 0 : paused?.mins || undefined}
          onStart={() => launch(unit.questions, label)} onContinue={paused ? resumeTest : undefined} attempted={!!attempt}>
          <span className="ep-quiz-state">
            {paused ? <><PauseCircle size={13}/> In Progress</>
              : attempt ? <><CheckCircle2 size={13}/> Score {attempt.right * 2 - attempt.wrong * 0.5} / {count * 2}</>
              : done ? <><CheckCircle2 size={13}/> {done}/{count} answered</> : <><Calendar size={13}/> Not Attempted</>}
          </span>
          <button type="button" id={"ep-chapter-" + unit.id} className="mmh-share-btn"
            aria-label={pack ? label : (practice ? "Practice " : "Study ") + label}
            onClick={() => practice ? start(unit.questions, unit.title) : select(unit)}>
            {practice ? <><Play size={13}/> Practice</> : <><BookOpen size={13}/> Study{count > 50 && " all " + fmt(count)}</>}
          </button>
        </QuizCard>;
      })}
    </div>
    <Pager page={index} pages={pages} go={p => { go(p); document.getElementById("ep-units")?.scrollIntoView?.(); }}/>
  </section>;
}

export function Tests({ bank, progress, launch, resumeTest }: Omit<Tools, "start"> & { resumeTest: () => void }) {
  const [size, setSize] = useState(20);
  const [source, setSource] = useState("all");
  const [unit, choose] = useState("");
  const group = bank.units.find(u => u.id === unit);
  const pool = useMemo(() => source === "saved" ? bank.questions.filter(q => progress.saved[q.key])
    : source === "wrong" ? bank.questions.filter(q => progress.choices[q.key] >= 0 && progress.choices[q.key] !== q.a)
    : source === "new" ? bank.questions.filter(q => progress.choices[q.key] === undefined)
    : group?.questions ?? bank.questions, [bank, group, progress, source]);
  const picked = useMemo(() => pickQuestions(bank, pool, size), [bank, pool, size]);
  const label = group?.title ?? (source === "new" ? "Unseen questions" : source === "wrong" ? "My mistakes"
    : source === "saved" ? "Saved questions" : bank.title);
  const paused = progress.paused;
  return <section className="ep-panel ep-tests">
    {paused?.keys.length && paused.keys.every(key => bank.byKey.has(key)) ? <>
      <button className="ep-resume" onClick={resumeTest}>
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
    {picked.length ? <QuizCard title={label} count={picked.length} onStart={() => launch(picked, label, picked.length)}>
      <span>{fmt(pool.length)} available{bank.passages && source === "all" && " · Whole passages stay together"}</span>
    </QuizCard> : <p>No questions available for this selection.</p>}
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
