"use client";

import { useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, BookOpen, ChevronDown, ChevronLeft, ChevronRight, List, Printer, Search, X } from "lucide-react";
import type { DiscountType } from "./discount-bank";
import { getNotebook, quickRules, type NotebookPage } from "./discount-notebook";
import { studySheet, plainFormula, type StudyBank } from "./topic-bank";
import "./discount-notebook.css";

type Props = {
  bank: StudyBank;
  topic: string;
  onPractice: (group: DiscountType) => void;
};

const num = (n: number) => String(n).padStart(2, "0");

// The local notes use [numerator/denominator] and separate paired formulas with " ; ".
// Render as text and inline fractions, including in the offline and printable views.
function Expression({ text }: { text: string }) {
  return <>{text.split(/(\[[^[\]]+\])/).map((piece, i) => {
    if (!piece.startsWith("[")) return piece;
    const [top, bottom] = piece.slice(1, -1).split("/");
    return <span key={i} className="dn-frac" role="math" aria-label={top + " divided by " + bottom}>
      <span>{top}</span><span>{bottom}</span>
    </span>;
  })}</>;
}

function Equation({ formula, arrow = false }: { formula: string; arrow?: boolean }) {
  return <div className="dn-boxes">
    {formula.split(" ; ").map((text, i) =>
      <span className="dn-pair" key={i}>
        {i > 0 && arrow && <ArrowRight size={22} strokeWidth={3} aria-hidden="true"/>}
        <span className="dn-equation"><Expression text={text}/></span>
      </span>)}
  </div>;
}

function FormulaRow({ index, title, formula, note, example, quick = false }: {
  index: number; title: string; formula: string; note?: string; example: () => void; quick?: boolean;
}) {
  return <section className="dn-rule" data-color={(index - 1) % 6}>
    <span className="dn-number">{index}</span>
    <div>
      <div className="dn-caption">
        <h3>{title}</h3>
        <button type="button" aria-label={"Example for " + title} onClick={example}>Example <ChevronRight size={14}/></button>
      </div>
      <div className="dn-line">
        <Equation formula={formula} arrow={quick && index === 2}/>
        {quick && index === 6 && <div className="dn-defs">
          <span><b>CP</b> = Cost price</span><span><b>p</b> = Profit %</span><span><b>d</b> = Discount %</span>
        </div>}
      </div>
      {quick && index === 1 && <div className="dn-terms"><span><b>MP</b> = Marked price</span><span><b>SP</b> = Selling price</span></div>}
      {note && <p className="dn-hint">{note}</p>}
    </div>
  </section>;
}

function Worked({ page, index, onPractice }: { page: NotebookPage; index: number; onPractice: Props["onPractice"] }) {
  const n = page.practice.items.length;
  return <article className="dn-work" aria-label={page.title}>
    <div className="dn-caption"><h3>{page.title}</h3>
      {!!n && <button type="button" aria-haspopup="dialog" onClick={() => onPractice(page.practice)}>
        ×{n} {n === 1 ? "PYQ" : "PYQs"} <ChevronRight size={14}/>
      </button>}
    </div>
    <Equation formula={page.formula}/>
    <p className="dn-q"><strong>Q{index + 1}.</strong> {page.question}</p>
    <p lang="hi">{page.hindi}</p>
    <div className="dn-choices">
      {page.choices.map((item, i) => <span key={i} className={i === page.correct ? "dn-right" : ""}>
        {"abcd"[i]}) {item}{i === page.correct && <span className="dn-sr"> (correct)</span>}
      </span>)}
    </div>
    <ol>
      {page.steps.map((step,i) => <li key={i}>{step}</li>)}
    </ol>
    <p className="dn-final"><mark>{page.answer}</mark></p>
    {page.tip && <p className="dn-hint">{page.tip}</p>}
  </article>;
}

type Navigation = {
  pages: NotebookPage[];
  current: number;
  topic: string;
  chapter: string;
  showChapter: (chapter: string) => void;
  showExample: (i: number) => void;
};

function Contents({ topic, pages, current, chapter, showChapter, showExample }: Navigation) {
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const matches = pages.map((page,i) => ({page,i})).filter(({page,i}) =>
    [page.title, page.chapter, page.formula, page.question, page.hindi, String(i+1)]
      .some(s => s.toLowerCase().includes(search)));
  return <div className="dn-contents">
    <label className="dn-search"><Search size={16}/>
      <input type="search" aria-label="Search formulas" placeholder="Find a formula" value={query}
        onChange={event => setQuery(event.target.value)}/>
    </label>
    <div className="dn-catalog">
      {search || topic !== "Discount" ? <>
        {!search && <button type="button" className="dn-item" onClick={() => showChapter("")}><BookOpen size={16}/> All formulas <b>{pages.length}</b></button>}
        {!matches.length && <p>No matches. <button type="button" onClick={() => setQuery("")}>Clear search</button></p>}
        {matches.map(({page,i}) => <button key={i} type="button" className="dn-item" aria-current={i === current ? "page" : undefined}
          onClick={() => showExample(i)}><span>{num(i+1)}</span>{page.title}</button>)}
      </> : <>
        <button type="button" className="dn-item" aria-current={!chapter ? "page" : undefined}
          onClick={() => showChapter("")}><BookOpen size={16}/> Key formulas <b>6</b></button>
        {[...new Set(pages.map(p => p.section))].map(section => {
          const group = pages.filter(p => p.section === section);
          return <div key={section}>
            <h3>{section} <span>{group.length}</span></h3>
            {[...new Set(group.map(p => p.chapter))].map(name =>
              <button type="button" key={name} className="dn-item" aria-current={chapter === name ? "page" : undefined}
                onClick={() => showChapter(name)}>{name}<b>{group.filter(p => p.chapter === name).length}</b></button>)}
          </div>;
        })}
      </>}
    </div>
  </div>;
}

export default function TopicNotebook({ bank, topic, onPractice }: Props) {
  const discount = topic === "Discount";
  const pages = useMemo<NotebookPage[]>(() => {
    if (discount) return getNotebook(bank).filter(page => page.section === "Core methods" || page.practice.items.length);
    // Match specific cases first in the bank, teach the basics first in the notebook.
    return studySheet(topic).items.slice().reverse().map(rule => ({
      ...rule, section: topic, chapter: topic, method: rule.title,
      practice: bank.methods.find(g => g.method === rule.title)
        ?? { title: rule.title, rule: plainFormula(rule.formula), items: [] },
    }));
  }, [bank, topic, discount]);
  const chapters = useMemo(() => ["", ...new Set(pages.map(p => p.chapter))], [pages]);
  const [chapter, setChapter] = useState("");
  const [example, setExample] = useState<number | null>(null);
  const main = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [showIndex, setShowIndex] = useState(false);
  const solved = example !== null;
  const current = example ?? (discount ? chapters.indexOf(chapter) : 0);
  const options = solved ? pages.map(p => p.title) : discount ? chapters.map(c => c || "Key formulas") : [topic];
  const first = chapter ? pages.findIndex(p => p.chapter === chapter) : 0;
  function move() {
    if (dialog.current?.open) dialog.current.close();
    if ((main.current?.getBoundingClientRect().top ?? 0) < 0) main.current?.scrollIntoView({block:"start"});
  }
  function showChapter(name: string) {
    setChapter(name);
    setExample(null);
    move();
  }
  function showExample(i: number) {
    if (i < 0 || i >= pages.length) return;
    setExample(i);
    move();
  }
  function go(i: number) {
    if (solved) showExample(i);
    else showChapter(chapters[i]);
  }
  const contents = <Contents topic={topic} pages={pages} chapter={solved ? pages[current].chapter : chapter}
    current={example ?? -1} showChapter={showChapter} showExample={showExample}/>;
  return <section className="dn-book" aria-label={topic + " formula sheet"} ref={main}>
    <aside className="dn-index">
      <div className="dn-heading"><BookOpen size={19}/> Formula index</div>
      {contents}
    </aside>
    <div className="dn-reader">
      <div className="dn-bar">
        <button type="button" className="dn-open" aria-label="Formula index" onClick={() => {setShowIndex(true);dialog.current?.showModal();}}><List size={18}/></button>
        <div className="dn-switch">
          <button type="button" aria-pressed={!solved} onClick={() => showChapter(chapter)}>Formulas</button>
          <button type="button" aria-pressed={solved} onClick={() => showExample(example ?? first)}>Examples</button>
        </div>
        {options.length > 1 && <>
        <button type="button" aria-label="Previous formula" disabled={current === 0} onClick={() => go(current-1)}><ChevronLeft size={18}/></button>
        <label className="dn-select">
          <select aria-label="Go to formula page" value={current} onChange={e => go(Number(e.target.value))}>
            {options.map((title,i) => <option key={i} value={i}>{i+1} · {title}</option>)}
          </select>
          <span aria-hidden="true">{current+1} / {options.length} <ChevronDown size={13}/></span>
        </label>
        <button type="button" aria-label="Next formula" disabled={current === options.length-1} onClick={() => go(current+1)}><ChevronRight size={18}/></button>
        </>}
        <button type="button" className="dn-print" aria-label="Print sheet" onClick={() => window.print()}><Printer size={17}/></button>
      </div>
      <div className={solved ? "dn-paper dn-solved" : "dn-paper"} aria-live="polite">
        {!discount && !solved ? <>
          <div className="dn-title"><h2>{topic}</h2><span>Formulas</span></div>
          <p className="dn-guide">{bank.guide}</p>
          {pages.map((page,i) => <FormulaRow key={page.title} title={page.title} formula={page.formula} index={i+1} example={() => showExample(i)}/>)}
        </> : solved ? pages.slice(current, current+2).map((page,i) =>
          <Worked key={page.title} page={page} index={current+i} onPractice={onPractice}/>) :
          <>
            <div className="dn-title"><h2>{chapter || "Discount"}</h2><span>{chapter ? pages[first].section : "Key formulas"}</span></div>
            {!chapter ? quickRules.map(({title,formula,method},i) =>
              <FormulaRow key={method} title={title} formula={formula} index={i+1} quick
                example={() => showExample(pages.findIndex(p => p.method === method))}/>) :
              <>
                <p className="dn-guide">MP = marked price · SP = selling price · CP = cost price<br/>
                  d = discount % · m = markup % · p = profit % (negative for loss)<br/>
                  G = gain in rupees · K = fraction paid after discounts</p>
                {pages.map((page, i) => page.chapter === chapter &&
                  <FormulaRow key={page.title} title={page.title} formula={page.formula} index={i+1}
                    note={page.tip} example={() => showExample(i)}/>)}
              </>}
            <p className="dn-footnote">For 20% off, use d = 20. The fraction paid is K = 80/100 = 0.8.</p>
          </>}
      </div>
      <div className="dn-tail">
        {options.length > 1 && <button type="button" disabled={!current} onClick={() => go(current-1)}><ChevronLeft size={17}/> Previous</button>}
        {solved ?
          <button type="button" onClick={() => showChapter(chapter)}><ArrowLeft size={15}/> Formulas</button> :
          <button type="button" onClick={() => showExample(first)}>Solved examples</button>}
        {options.length > 1 && <button type="button" disabled={current === options.length-1} onClick={() => go(current+1)}>Next <ChevronRight size={17}/></button>}
      </div>
    </div>
    <dialog ref={dialog} className="dn-dialog" aria-label="Formula index" onClose={() => setShowIndex(false)}>
      <div className="dn-heading"><BookOpen size={18}/> Formula index
        <button type="button" aria-label="Close index" onClick={() => dialog.current?.close()}><X size={18}/></button>
      </div>
      {showIndex && contents}
    </dialog>
  </section>;
}
