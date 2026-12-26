import { useState } from "react";
import { Bookmark, Check, ChevronLeft, ChevronRight, Eye, EyeOff, X } from "lucide-react";
import { matchesQuestion, passageText, questionSource, type Question } from "./topic-bank";

function emphasis(text: string) {
  return text.split(/(\*\*[^*]+?\*\*)/g).map((p, i) =>
    i % 2 ? <strong key={i}>{p.slice(2, -2)}</strong> : p
  );
}

export function Pager({ page, pages, go }: { page: number; pages: number; go: (n: number) => void }) {
  if (pages < 2) return null;
  return <div className="ep-pager">
    <button className="ep-button" disabled={!page} onClick={() => go(page - 1)}><ChevronLeft size={16}/> Previous</button>
    <label><select aria-label="Page" value={page} onChange={e => go(Number(e.target.value))}>
      {Array.from({ length: pages }, (_, i) => <option key={i} value={i}>{i + 1}</option>)}
    </select> of {pages}</label>
    <button className="ep-button" disabled={page >= pages - 1} onClick={() => go(page + 1)}>Next <ChevronRight size={16}/></button>
  </div>;
}

export function Passage({ question, jumbled }: { question: Question; jumbled: boolean }) {
  if (!question.passage) return null;
  return <aside className="ep-passage">
    <h3>{jumbled ? "Sentences" : "Passage"}</h3>
    {emphasis(passageText(question.passage, jumbled))}
  </aside>;
}

export type SavedProps = { saved: Record<string, boolean>; toggle: (key: string) => void };
type CardProps = SavedProps & {
  q: Question; number: number; pick?: number; hide?: boolean;
  answer?: (i: number) => void;
};

export function QuestionCard({ q, number, pick, saved, toggle, hide, answer }: CardProps) {
  const [revealed, show] = useState(false);
  const visible = answer ? pick !== undefined : !hide || revealed;
  const source = questionSource(q);
  return <article className="spca-mcard ep-question">
    <div className="ep-qhead">
      <span>Q{number}</span>
      <small>{source}</small>
      {visible && pick !== undefined && <b className={pick < 0 ? "" : pick === q.a ? "is-right" : "is-wrong"}>
        {pick < 0 ? "Skipped" : pick === q.a ? "Correct" : "Incorrect"}</b>}
      <button type="button" className="ep-save" aria-pressed={!!saved[q.key]}
        aria-label={(saved[q.key] ? "Unsave" : "Save") + " question " + number} onClick={() => toggle(q.key)}>
        <Bookmark size={17} fill={saved[q.key] ? "currentColor" : "none"}/>
      </button>
    </div>
    <div className="ep-q">{emphasis(q.q)}</div>
    <div className="ep-options">
      {q.o.map((option, i) => {
        const right = visible && i === q.a;
        const wrong = visible && i === pick && !right;
        const label = <><b>{"ABCDE"[i]}</b><span>{emphasis(option)}</span>
          {right && <Check aria-label="Correct option" size={17}/>}
          {wrong && <X aria-label="Your choice" size={17}/>}</>;
        const style = "ep-option" + (right ? " right" : wrong ? " wrong" : "");
        return answer ? <button type="button" key={i} className={style} disabled={pick !== undefined}
          onClick={() => answer(i)}>{label}</button> : <div key={i} className={style}>{label}</div>;
      })}
    </div>
    {visible ? <div className="ep-sol" aria-live="polite">
      <b>Answer {"ABCDE"[q.a]} · {q.o[q.a]}</b>
      {q.s && <div>{emphasis(q.s)}</div>}
    </div> : !answer && <button className="ep-button" onClick={() => show(true)}>Show answer</button>}
  </article>;
}

export function Reader({ questions, choices, jumbled, grouped, saved, toggle }: SavedProps & {
  questions: Question[]; choices: Record<string, number>; jumbled: boolean; grouped: boolean;
}) {
  const [hide, setHide] = useState(false);
  const [term, setTerm] = useState("");
  const [page, go] = useState(0);
  const search = term.toLowerCase().trim();
  const list = search ? questions.filter(q => matchesQuestion(q, search)) : questions;
  const perPage = 20;
  const pages = Math.ceil(list.length / perPage);
  const current = Math.min(page, Math.max(0, pages - 1));
  const start = current * perPage;
  const controls = <Pager page={current} pages={pages} go={p => {
    go(p);
    document.getElementById("ep-reader")?.scrollIntoView?.({ block: "start" });
  }}/>;
  return <div className="ep-reader" id="ep-reader">
    <div className="ep-toolbar">
      <input value={term} type="search" placeholder="Search questions…" aria-label="Search questions"
        onChange={e => { setTerm(e.target.value); go(0); }}/>
      <button className="ep-button" onClick={() => setHide(!hide)}>
        {hide ? <Eye size={16}/> : <EyeOff size={16}/>}{hide ? "Show answers" : "Hide answers"}
      </button>
    </div>
    {controls}
    <div className="ep-questions">
      {!list.length && <p className="spca-sub">No matching questions.</p>}
      {list.slice(start, start + perPage).map((q, i) => (
        <div key={q.key} className="ep-pair">
          {(!grouped || !i || list[start + i - 1]?.passage !== q.passage) && <Passage question={q} jumbled={jumbled}/>}
          <QuestionCard key={String(hide)} q={q} number={start + i + 1} hide={hide} pick={choices[q.key]} saved={saved} toggle={toggle}/>
        </div>
      ))}
    </div>
    {controls}
  </div>;
}
