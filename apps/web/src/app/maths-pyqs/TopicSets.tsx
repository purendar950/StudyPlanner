"use client";

import { lazy, Suspense, useMemo, useRef, useState, useEffect, type ReactNode } from "react";
import { ArrowDownWideNarrow, Bookmark, BookOpen, ChevronDown, ChevronLeft, ChevronRight, Layers, ListChecks, NotebookPen, Play, Sigma, Zap } from "lucide-react";
import { MathText } from "@/components/MathText";
import { getLocalProfile } from "@/lib/supabase";
import type { ExamNode, Q } from "./MathsPyqsClient";
import { makeSets, questionCount, SET_SIZE, type DiscountType } from "./discount-bank";
import { topicBank } from "./topic-bank";
import type { Board } from "./topic-index";
import { SmartPractice, UniqueQuestions, Variants } from "./DiscountPractice";
import "./discount-sets.css";

const TopicNotebook = lazy(() => import("./TopicNotebook"));

type Props = {
  topic: string;
  board: Board;
  exams: ExamNode[];
  questions: Record<string, Q>;
  boards: ReactNode;
  children: ReactNode;
  onStart: (title: string, section: string, questions: Q[]) => void;
};

const count = (n: number) => n.toLocaleString("en-IN");
const collections = { methods: "Method", types: "Type", extra: "Special cases", other: "Related topics" };
type View = keyof typeof collections | "unique" | "exams" | "formulas";

function readSaved(key: string, sources: Map<string, string>) {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(key) || "[]");
    if (Array.isArray(ids)) return new Set<string>(ids.filter(id => sources.has(id)));
  } catch { /* Storage can be unavailable in an offline preview. */ }
  return new Set<string>();
}

export default function TopicSets({ topic, board, exams, questions, boards, children, onStart }: Props) {
  const bank = useMemo(() => topicBank(topic, board, exams, questions), [topic, board, exams, questions]);
  const { methods, sources, listings, types, extra, other } = bank;
  const [view, setView] = useState<View>(methods.length ? "methods" : "exams");
  useEffect(() => {
    if (window.location.hash === "#formulas") setView("formulas");
  }, [topic]);
  const [page, setPage] = useState(0);
  const [openType, setOpenType] = useState<DiscountType | null>(null);
  const [practice, setPractice] = useState(false);
  const [formulas, setFormulas] = useState(true);
  const [saveKey] = useState(() => (topic === "Discount" && board === "ssc" ? "sp_discount_review:" : "sp_maths_review:" + board + ":" + topic + ":") + (getLocalProfile()?.id || "guest"));
  const [saved, setSaved] = useState(() => readSaved(saveKey, sources));
  const [temporary, setTemporary] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const core = view === "methods";
  const groups = view === "unique" || view === "exams" || view === "formulas" ? [] : bank[view];
  const sets = makeSets(groups);
  const current = sets[page] ?? [];
  const first = page * SET_SIZE + 1;
  function changeView(next: View) {
    setView(next);
    setPage(0);
  }
  const boardName = board === "ssc" ? "SSC" : "Railway";
  function startExamples(title: string, selected: DiscountType[]) {
    onStart(title, title, selected.map(({ items }) => ({ ...items[0], studyTopic: topic, repeatCount: items.length })));
  }
  function start(allTypes = false) {
    if (view === "unique" || view === "exams" || view === "formulas" || !current.length) return;
    const selected = allTypes ? types : current;
    const title = allTypes
      ? `${boardName} · ${topic} · All ${types.length} types`
      : `${topic} · ${collections[view]} Set ${page + 1}`;
    startExamples(title, selected);
  }
  function startVariants(group: DiscountType) {
    setOpenType(null);
    const typeNumber = types.indexOf(group) + 1;
    const section = `${boardName} · ${topic} · ${typeNumber ? "Type " + typeNumber : group.title}`;
    const title = `${section} · ${count(group.items.length)} Qs`;
    onStart(title, section, group.items.map(q => ({ ...q, studyTopic: topic, repeatCount: group.items.length })));
  }
  function toggle(id: string) {
    const next = new Set(saved);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSaved(next);
    try {
      localStorage.setItem(saveKey, JSON.stringify([...next]));
      setTemporary(false);
    } catch { setTemporary(true); }
  }
  const tools = { sources, saved, toggle, close() { setOpenType(null); setPractice(false); } };

  return <>
    <header className="spca-head ds-head">
      <h1>{topic}</h1>
      {boards}
      <p className="spca-sub">{count(sources.size)} distinct PYQs · {count(listings)} exam listings</p>
    </header>
    <div className="ds-modes" role="group" aria-label={"Browse " + topic}>
      <button type="button" aria-pressed={core} disabled={!methods.length} onClick={() => changeView("methods")}>
        <Sigma size={17}/> Methods <span>{methods.length}</span>
      </button>
      <button type="button" aria-pressed={view === "types"} disabled={!types.length} onClick={() => changeView("types")}>
        <Layers size={17}/> All types <span>{types.length}</span>
      </button>
      <button type="button" aria-pressed={view === "unique"} disabled={!types.length} onClick={() => changeView("unique")}>
        <ListChecks size={17}/> Unique Questions
      </button>
      <button type="button" aria-pressed={view === "exams"} onClick={() => changeView("exams")}>
        <BookOpen size={17}/> By exam <span>{exams.length}</span>
      </button>
      <button type="button" aria-pressed={view === "formulas"} onClick={() => changeView("formulas")}>
        <NotebookPen size={17}/> Formula Sheet
      </button>
      <button type="button" className="ds-saved" aria-label={`Saved for revision (${saved.size})`} disabled={!saved.size}
        onClick={() => setOpenType({ title: "Saved for revision", items: [...saved].map(id => questions[id]) })}>
        <Bookmark size={16}/><em>Saved</em> <span>{saved.size}</span>
      </button>
    </div>
    {temporary && <p role="status">Storage unavailable. Saved questions will last until you leave this page.</p>}
    {view === "unique" ? (
      <UniqueQuestions topic={topic} types={types} tools={tools} onVariants={setOpenType}
        onStart={(selected, label) => startExamples(
          [boardName, topic, label].join(" · "), selected
        )}/>
    ) : view === "exams" ? children : view === "formulas" ? (
      <Suspense fallback={<p role="status">Opening formula sheet…</p>}>
        <TopicNotebook topic={topic} bank={bank} onPractice={setOpenType}/>
      </Suspense>
    ) : <>
      <div className="ds-scope">
        <strong>{core ? `${methods.length} methods cover ${count(questionCount(methods))} PYQs`
          : view === "types" ? "One question per type" : collections[view]}</strong>
        {!!(extra.length || other.length) && <div>
          <button type="button" aria-pressed={view === "extra"} disabled={!extra.length}
            onClick={() => changeView(view === "extra" ? "methods" : "extra")}>Special cases · {questionCount(extra)}</button>
          <button type="button" aria-pressed={view === "other"} disabled={!other.length}
            onClick={() => changeView(view === "other" ? "methods" : "other")}>Related topics · {questionCount(other)}</button>
        </div>}
      </div>
      <div ref={bar} className="ds-target">
        {core && <div role="group" aria-label="Method sets" className="ds-sets">
          {sets.map((set, i) => <button type="button" key={i} aria-pressed={page === i} onClick={() => setPage(i)}>
            <strong>Set {i + 1}</strong><span>{count(questionCount(set))} PYQs</span>
          </button>)}
        </div>}
        <div className="ds-bar">
          {!core && <div className="ds-nav">
            <button type="button" aria-label="Previous set" disabled={!page} onClick={() => setPage(page - 1)}><ChevronLeft size={18}/></button>
            <div className="ds-select">
              <select aria-label="Choose set" value={page} onChange={e => setPage(Number(e.target.value))}>
                {sets.map((_, i) => <option key={i} value={i}>Set {i + 1} of {sets.length}</option>)}
              </select>
              <ChevronDown size={16}/>
            </div>
            <button type="button" aria-label="Next set" disabled={page === sets.length - 1} onClick={() => setPage(page + 1)}><ChevronRight size={18}/></button>
          </div>}
          <div className="ds-summary" aria-live="polite">
            <strong>{core ? "Methods" : "Types"} {first}–{first + current.length - 1} of {groups.length}</strong>
            <span>{core ? "One question per method" : `Covering ${count(questionCount(current))} of ${count(questionCount(groups))} PYQs`}</span>
          </div>
          {core && <button type="button" className="ds-smart" onClick={() => setPractice(true)}>
            <Zap size={16}/> Smart practice
          </button>}
          {view === "types" && types.length > 1 ? (
            <div className="ds-type-actions">
              {sets.length > 1 && <button type="button" onClick={() => start()}>Start set · {current.length} Qs</button>}
              <button type="button" className="ds-start" onClick={() => start(true)}>
                <Play size={15} fill="currentColor"/> Start all {types.length} types
              </button>
            </div>
          ) : (
            <button type="button" className="ds-start" onClick={() => start()}><Play size={15} fill="currentColor"/> Start set · {current.length} Qs</button>
          )}
        </div>
      </div>
      <div className="ds-key">
        <strong><ArrowDownWideNarrow size={16}/> Most frequent first</strong>
        <span>Tap <b>×N</b> to review or test all questions in a group.</span>
        {core && <label><input type="checkbox" checked={formulas} onChange={e => setFormulas(e.target.checked)}/> Show formulas</label>}
      </div>
      {core && formulas && <p className="ds-legend">
        {topic !== "Discount" ? bank.guide : <><b>MP</b> marked price · <b>SP</b> selling price · <b>CP</b> cost price · <b>d</b> discount rate · <b>kept</b> fraction paid after discounts.
        Use decimals for rates and negative profit for a loss.</>}
      </p>}
      <ol className="ds-list" start={first}>
        {current.map((group, i) => <li key={group.items[0].id}>
          <div className="ds-row">
            <span aria-hidden="true">{String(first + i).padStart(2, "0")}</span>
            <h2>{group.title}</h2>
            <button type="button" aria-label={`×${group.items.length} · View questions for ${group.title}`}
              aria-haspopup="dialog" onClick={() => setOpenType(group)}>
              ×{group.items.length}<ChevronRight size={15}/>
            </button>
          </div>
          <MathText className="ds-sample" html={group.items[0].q}/>
          {group.rule && formulas && <p className="ds-rule">{group.rule}</p>}
        </li>)}
      </ol>
      <div className="ds-bottom">
        <button type="button" disabled={!page} onClick={() => { setPage(page - 1); bar.current?.scrollIntoView(); }}>
          <ChevronLeft size={16}/> Previous set
        </button>
        <button type="button" disabled={page === sets.length - 1} onClick={() => { setPage(page + 1); bar.current?.scrollIntoView(); }}>
          Next set <ChevronRight size={16}/>
        </button>
      </div>
    </>}
    {openType && <Variants group={openType} tools={tools} onStart={startVariants}/>}
    {practice && <SmartPractice groups={current} tools={tools}/>}
  </>;
}
