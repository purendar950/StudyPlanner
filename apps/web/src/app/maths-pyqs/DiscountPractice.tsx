"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Bookmark, Check, ChevronDown, ChevronLeft, ChevronRight, Play, X } from "lucide-react";
import { MathText } from "@/components/MathText";
import type { Q } from "./MathsPyqsClient";
import { SET_SIZE, makeSets, questionCount, type DiscountType } from "./discount-bank";
import { groupBySolution } from "./solution-patterns";

export type StudyTools = {
  sources: Map<string, string>;
  saved: Set<string>;
  toggle: (id: string) => void;
  close: () => void;
};

function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return <dialog className="ds-dialog" ref={ref} aria-labelledby="ds-title" onCancel={close}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <header>
      <h2 id="ds-title">{title}</h2>
      <button type="button" aria-label="Close questions" onClick={close}><X size={19}/></button>
    </header>
    {children}
  </dialog>;
}

export function Variants({ group, tools, onStart }: {
  group: DiscountType; tools: StudyTools; onStart: (selection: DiscountType) => void;
}) {
  const [part, setPart] = useState(-1);
  const [index, setIndex] = useState(0);
  const selection = group.parts?.[part] ?? group;
  const { items } = selection;
  const q = items[index];

  return <Dialog title={group.title} close={tools.close}>
    {group.parts && group.parts.length > 1 &&
      <select className="ds-part" aria-label="Question type" value={part}
        onChange={e => { setPart(Number(e.target.value)); setIndex(0); }}>
        <option value={-1}>All variants ({group.items.length})</option>
        {group.parts.map((p, i) => <option key={p.title} value={i}>{p.title} ({p.items.length})</option>)}
      </select>}
    <button type="button" className="ds-test-variants" onClick={() => onStart(selection)}>
      <Play size={15} fill="currentColor"/>
      {items.length === 1 ? "Start 1 question" : `Start all ${items.length} questions`}
    </button>
    <Question key={q.id} q={q} tools={tools} rule={group.rule}/>
    <footer>
      <button type="button" aria-label="Previous question" disabled={!index} onClick={() => setIndex(index - 1)}><ChevronLeft size={18}/></button>
      <label>Question
        <select aria-label="Jump to question" value={index} onChange={e => setIndex(Number(e.target.value))}>
          {items.map((item, i) => <option key={item.id} value={i}>{i + 1}</option>)}
        </select> of {items.length}
      </label>
      <button type="button" aria-label="Next question" disabled={index === items.length - 1} onClick={() => setIndex(index + 1)}><ChevronRight size={18}/></button>
    </footer>
  </Dialog>;
}

export function UniqueQuestions({ topic, types, tools, onVariants, onStart }: {
  topic: string;
  types: DiscountType[];
  tools: StudyTools;
  onVariants: (group: DiscountType) => void;
  onStart: (groups: DiscountType[], label: string) => void;
}) {
  // Build the finer groups only when this tab is opened. The Methods and
  // All types views still use their original groups and ordering.
  const groups = useMemo(() => groupBySolution(topic, types), [topic, types]);
  const [once, setOnce] = useState(false);
  const [page, setPage] = useState(0);
  const answers = useRef(new Map<string, number>());
  const top = useRef<HTMLDivElement>(null);
  const singles = groups.filter(group => group.items.length === 1);
  const selected = once ? singles : groups;
  const sets = makeSets(selected);
  const current = sets[page] ?? [];
  const first = page * SET_SIZE + 1;
  const label = once ? "Unique Questions · Single examples" : "Unique Questions";
  function changePage(i: number) {
    setPage(i);
    top.current?.scrollIntoView?.({ block: "nearest" });
  }
  return <section className="ds-unique" aria-label="Unique Questions">
    <div ref={top} className="ds-bar">
      <div className="ds-summary" aria-live="polite">
        <strong>{selected.length.toLocaleString("en-IN")} unique {selected.length === 1 ? "question" : "questions"}</strong>
        <span>{once ? "Only patterns with a single PYQ" : "One per solving pattern · " + questionCount(groups).toLocaleString("en-IN") + " PYQs covered"}</span>
      </div>
      {singles.length > 0 && singles.length < groups.length &&
        <button type="button" className="ds-once" aria-pressed={once} onClick={() => { setOnce(!once); setPage(0); }}>
          ×1 only ({singles.length})
        </button>}
      <button type="button" className="ds-start" onClick={() => onStart(selected, label)}>
        <Play size={15} fill="currentColor"/> {selected.length === 1 ? "Start 1 question" : "Start all " + selected.length + " questions"}
      </button>
    </div>
    {sets.length > 1 && <div className="ds-bar ds-pattern-nav">
      <div className="ds-nav">
        <button type="button" aria-label="Previous set" disabled={!page} onClick={() => changePage(page - 1)}><ChevronLeft size={18}/></button>
        <div className="ds-select">
          <select aria-label="Choose unique set" value={page} onChange={e => changePage(Number(e.target.value))}>
            {sets.map((_, i) => <option key={i} value={i}>Set {i + 1} of {sets.length}</option>)}
          </select>
          <ChevronDown size={16}/>
        </div>
        <button type="button" aria-label="Next set" disabled={page === sets.length - 1} onClick={() => changePage(page + 1)}><ChevronRight size={18}/></button>
      </div>
      <span aria-live="polite">Questions {first}–{first + current.length - 1}</span>
      <button type="button" onClick={() => onStart(current, label + " · Set " + (page + 1))}>
        Start set · {current.length} {current.length === 1 ? "Q" : "Qs"}
      </button>
    </div>}
    <div className="ds-key">
      <strong>Most frequent first</strong>
      <span>Tap <b>×N</b> for all variants, including the example. Uncertain matches stay separate.</span>
    </div>
    <ol className="ds-unique-list" start={first}>
      {current.map((group, index) => {
        const q = group.items[0];
        return <li key={q.id}>
          <div className="ds-row">
            <span>{String(first + index).padStart(2, "0")}</span>
            <h2>{group.title}</h2>
            <button type="button" aria-label={"×" + group.items.length + " · View questions for " + group.title}
              aria-haspopup="dialog" onClick={() => onVariants(group)}>
              ×{group.items.length}<ChevronRight size={15}/>
            </button>
          </div>
          <Question q={q} tools={tools} previous={answers.current.get(q.id)} onChoice={value => answers.current.set(q.id, value)}/>
        </li>;
      })}
    </ol>
    {sets.length > 1 && <div className="ds-bottom">
      <button type="button" disabled={!page} onClick={() => changePage(page - 1)}><ChevronLeft size={16}/> Previous set</button>
      <button type="button" disabled={page === sets.length - 1} onClick={() => changePage(page + 1)}>Next set <ChevronRight size={16}/></button>
    </div>}
  </section>;
}

export function SmartPractice({ groups, tools }: { groups: DiscountType[]; tools: StudyTools }) {
  const [step, setStep] = useState(0);
  const [variant, setVariant] = useState(0);
  const [solved, setSolved] = useState(0);
  const [firstTry, setFirstTry] = useState(0);
  const [correct, setCorrect] = useState<boolean | null>(null);
  const group = groups[step];
  if (!group) return <Dialog title="Practice complete" close={tools.close}>
    <div className="ds-question">
      <h3>{solved} of {groups.length} methods solved</h3>
      <p>{firstTry} on the first try · {solved - firstTry} after a retry · {groups.length - solved} skipped</p>
      <button type="button" className="ds-reveal" onClick={tools.close}>Back to sets</button>
    </div>
  </Dialog>;

  const q = group.items[variant];
  const retry = correct === false && variant + 1 < group.items.length;
  function advance() {
    if (correct) {
      setSolved(solved + 1);
      if (!variant) setFirstTry(firstTry + 1);
    }
    setStep(step + 1);
    setVariant(0);
    setCorrect(null);
  }

  return <Dialog title={`Smart practice · Method ${step + 1} of ${groups.length}`} close={tools.close}>
    <div className="ds-practice">
      <strong>{group.title}</strong>
      <span>{variant ? "Try " + (variant + 1) : "×" + group.items.length}</span>
    </div>
    <Question key={q.id} q={q} tools={tools} rule={group.rule} onAnswer={setCorrect}/>
    <footer>
      {(correct === null || retry) && <button type="button" onClick={advance}>Skip method</button>}
      {correct === null
        ? <span>Choose an answer</span>
        : retry
          ? <button type="button" className="ds-forward" onClick={() => { setVariant(variant + 1); setCorrect(null); }}>Try similar <ChevronRight size={16}/></button>
          : <button type="button" className="ds-forward" onClick={advance}>
              {step + 1 === groups.length ? "View results" : "Next method"} <ChevronRight size={16}/>
            </button>}
    </footer>
  </Dialog>;
}

function Question({ q, tools, rule, onAnswer, previous, onChoice }: {
  q: Q; tools: StudyTools; rule?: string; onAnswer?: (correct: boolean) => void;
  previous?: number; onChoice?: (value: number) => void;
}) {
  const [choice, setChoice] = useState<number | null>(previous ?? null);
  const revealed = choice !== null;
  const saved = tools.saved.has(q.id);
  function answer(i: number) {
    setChoice(i);
    onChoice?.(i);
    onAnswer?.(i === q.a);
  }
  return <div className="ds-question">
    <div className="ds-source">
      <small>{tools.sources.get(q.id) || q.e}</small>
      <button type="button" aria-label="Save for revision" aria-pressed={saved} onClick={() => tools.toggle(q.id)}>
        <Bookmark size={17} fill={saved ? "currentColor" : "none"}/>{saved ? "Saved" : "Save"}
      </button>
    </div>
    <MathText className="ds-prompt" html={q.q}/>
    <div className="ds-choices">
      {q.o.map((answerText, i) => <button type="button" key={i} disabled={revealed}
        className={revealed && i === q.a ? "correct" : choice === i ? "incorrect" : ""}
        onClick={() => answer(i)}>
        <span>{String.fromCharCode(65 + i)}</span><MathText html={answerText}/>
        {revealed && i === q.a ? <Check size={18}/> : choice === i && <X size={18}/>}
      </button>)}
    </div>
    {revealed ? <div className="mp-sol">
      <strong role="status">{choice === q.a ? "Correct" : "Answer"} · {String.fromCharCode(65 + q.a)}</strong>
      {rule && <p>{rule}</p>}
      {q.s && <MathText html={q.s}/>}
    </div> : <button type="button" className="ds-reveal" onClick={() => answer(-1)}>Show solution</button>}
  </div>;
}
