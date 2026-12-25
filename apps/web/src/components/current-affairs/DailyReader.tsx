"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { OpenCredit } from "./OpenCredit";
import { DailyOneLiners, RevisionBadge } from "./DailyOneLiners";
import { articles, dates, editionQuestions, editions, practice, quizCount, type Article, type PracticeQuestion } from "./daily-editions";
import { getDateLabels, headlineOf, loadSavedEntries, saveSavedEntries } from "./monthly-utils";

function Question({ question, onAnswer }: { question: PracticeQuestion; onAnswer?: (correct: boolean) => void }) {
  const [choice, setChoice] = useState("");
  const { prompt, options, answer } = question;
  return <section className="daily-box daily-question">
    <h3>Practice question</h3>
    <p>{prompt}</p>
    {options.map((option, i) => <button key={option} disabled={!!choice}
      className={choice && option === answer ? "correct" : choice === option ? "wrong" : ""}
      onClick={() => { setChoice(option); onAnswer?.(option === answer); }}>
      <b>{"ABCD"[i]}</b> {option}
    </button>)}
    <div role="status">{choice ? choice === answer ? "Correct!" : "Correct answer: " + answer : "Choose an answer to check it."}</div>
  </section>;
}

function EditionQuiz({ items, close }: { items: Article[]; close: () => void }) {
  const [questions] = useState(() => editionQuestions(items));
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<boolean[]>([]);
  return <div>
    <div className="daily-tools"><h2>Daily quiz · {step + 1}/{questions.length}</h2>
      <button onClick={close}>Exit quiz</button></div>
    <Question key={step} question={questions[step]} onAnswer={right => setAnswers([...answers, right])} />
    {answers.length > step && <div className="daily-tools">
      <strong>Score {answers.filter(Boolean).length}/{answers.length}</strong>
      {answers.length === questions.length ? <button onClick={close}>Finish quiz</button>
        : <button onClick={() => setStep(step + 1)}>Next question →</button>}
    </div>}
  </div>;
}

type Props = {
  items: Article[];
  index: number;
  read: Set<string>;
  select: (date: string, index?: number) => void;
  oneLiner: boolean;
  setOneLiner: (value: boolean) => void;
};

export function DailyReader({ items, index, read, select, oneLiner, setOneLiner }: Props) {
  const [quizOpen, setQuizOpen] = useState(false);
  const [large, setLarge] = useState(false);
  const [notice, setNotice] = useState("");
  const [saved, setSaved] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const item = items[index];
  const date = item.edition;
  const day = dates.indexOf(date);
  const labels = getDateLabels(item.date);
  const quizLabel = "Take the " + labels.shortEdition + " quiz · " + quizCount(date, items.length) + " Q";
  const count = items.filter(a => read.has(a.id)).length;
  const earlier = articles.filter(a => a.topicSlug === item.topicSlug && a.edition < date)
    .sort((a, b) => b.edition.localeCompare(a.edition)).slice(0, 2);
  const facts = item.summary.split(/;\s+/);
  const treaty = item.url.endsWith("-szuk3l");

  useEffect(() => {
    const list = listRef.current;
    const current = list?.children[index] as HTMLElement | undefined;
    if (list && current) {
      const row = current.getBoundingClientRect();
      const bounds = list.getBoundingClientRect();
      if (row.left < bounds.left || row.right > bounds.right) list.scrollLeft += row.left - bounds.left;
      if (row.top < bounds.top || row.bottom > bounds.bottom) list.scrollTop += row.top - bounds.top;
    }
    setSaved(loadSavedEntries().some(a => a.id === item.id));
    setNotice("");
  }, [item, index]);

  function save() {
    const list = loadSavedEntries().filter(a => a.id !== item.id);
    const { id, monthKey, topicSlug, idxInTopic, summary } = item;
    if (!saved) list.unshift({ id, monthKey, topicSlug, idxInTopic, summary, date: item.date, savedAt: Date.now() });
    saveSavedEntries(list);
    setSaved(!saved);
  }

  async function share() {
    try {
      if (navigator.share) await navigator.share({ title: headlineOf(item.summary), url: location.href });
      else { await navigator.clipboard.writeText(location.href); setNotice("Link copied"); }
    } catch (error) {
      if ((error as Error).name !== "AbortError") setNotice("Copy the link from your address bar.");
    }
  }

  function go(position: number) {
    const nextDate = position < 0 ? dates[day - 1] : position >= items.length ? dates[day + 1] : date;
    if (!nextDate) return;
    panel.current?.scrollIntoView?.({ block: "start" });
    select(nextDate, position < 0 ? editions.get(nextDate)!.length - 1 : position % items.length);
  }

  function openArticle(position: number) {
    setQuizOpen(false);
    setOneLiner(false);
    go(position);
  }

  function startQuiz() {
    setQuizOpen(true);
    panel.current?.scrollIntoView?.({ block: "start" });
  }

  function changeDay(delta: number) {
    const nextDate = dates[day + delta];
    if (!nextDate) return;
    panel.current?.scrollIntoView?.({ block: "start" });
    select(nextDate);
  }

  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (quizOpen || event.defaultPrevented || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey ||
          (event.target as HTMLElement)?.closest?.("input,textarea,select,[contenteditable]")) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const delta = event.key === "ArrowLeft" ? -1 : 1;
      if (oneLiner) changeDay(delta);
      else go(index + delta);
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  return <div className="daily">
    <header className="daily-tools">
      <div><h1>{new Date(date + "T00:00:00").toLocaleDateString("en-GB", {
        weekday: "short", day: "numeric", month: "short", year: "numeric" })} edition</h1>
        <small>News of {labels.longNews} · {items.length} updates</small>
      </div>
      <Link href={"/current-affairs/" + item.monthKey}>Monthly overview →</Link>
    </header>
    {item.uid && <OpenCredit />}
    <div className="daily-grid">
      <article ref={panel} className={large ? "daily-paper large" : "daily-paper"}>
        {quizOpen ? <EditionQuiz items={items} close={() => setQuizOpen(false)} /> : oneLiner ? (
          <DailyOneLiners items={items} open={openArticle} quizLabel={quizLabel} startQuiz={startQuiz}
            previous={day > 0 ? () => changeDay(-1) : undefined}
            next={day < dates.length - 1 ? () => changeDay(1) : undefined} />
        ) : <>
          <div className="daily-tools">
            <span className="daily-tag">{item.meta.icon} {item.topic}</span>
            <div><button aria-label="Larger text" aria-pressed={large} onClick={() => setLarge(!large)}>Aa</button>
              <button aria-pressed={saved} onClick={save}>{saved ? "✓ Saved" : "Save"}</button>
              <button onClick={share}>Share ↗</button></div>
          </div>
          <div role="status">{notice}</div>
          <h2>{treaty ? "Cabinet approves India’s ratification of the UN High Seas Treaty" : headlineOf(item.summary).replace(/…$/, "") === item.summary.replace(/\.$/, "") ? item.meta.shortName + " · " + item.date : headlineOf(item.summary)}</h2>
          {treaty && <p>{item.summary}</p>}
          <section className="daily-box"><h3>Remember for the exam</h3>
            <ul>{(treaty ? ["BBNJ covers marine biodiversity beyond national jurisdiction.",
              "The agreement entered into force on 17 January 2026.",
              "The update concerns waters beyond the 200-nautical-mile exclusive economic zone."]
              : facts).map((fact, i) => <li key={i}>{fact}</li>)}</ul>
          </section>
          <div className="daily-pair">
            <section className="daily-box"><h3>{treaty ? "Background" : "Topic focus"}</h3>
              {treaty ? "UNCLOS is the United Nations Convention on the Law of the Sea. The High Seas Treaty builds on that convention." : item.meta.defaultDesc}
            </section>
            <section className="daily-box"><h3>How it could be asked</h3>
              {treaty ? "How far from the coast does the exclusive economic zone typically extend?" : item.meta.angles[0]}
            </section>
          </div>
          <Question key={item.id} question={practice(item)} />
          <a href={item.url} target="_blank" rel="noopener noreferrer">Source · {item.uid ? "Wikipedia" : "Blackbook"} ↗</a>
          {earlier.length > 0 && <section className="daily-earlier"><h3>Earlier in {item.topic}</h3>
            {earlier.map(a => <button key={a.id} onClick={() => {
              panel.current?.scrollIntoView?.();
              select(a.edition, editions.get(a.edition)!.indexOf(a));
            }}>{headlineOf(a.summary)} <small>· {a.date}</small></button>)}
          </section>}
          <footer className="daily-tools">
            <button disabled={!day && !index} onClick={() => go(index - 1)}>‹ Previous</button>
            <small>Update {index + 1} of {items.length}</small>
            <button className="daily-action" disabled={day === dates.length - 1 && index === items.length - 1}
              onClick={() => go(index + 1)}>Next ›</button>
          </footer>
        </>}
      </article>
      <aside>
        <div className="daily-tools"><strong>{item.date}</strong><small>{count}/{items.length} read</small></div>
        <progress value={count} max={items.length} aria-label="Edition progress" />
        <div className="daily-modes">{(["Detailed", "One-liner"] as const).map(m =>
          <button key={m} aria-pressed={!quizOpen && oneLiner === (m === "One-liner")} onClick={() => {
            setQuizOpen(false);
            setOneLiner(m === "One-liner");
            panel.current?.scrollIntoView?.({ block: "start" });
          }}>{m}</button>)}</div>
        <div ref={listRef} className="daily-list">{items.map((a, i) =>
          <button key={a.id} aria-current={!oneLiner && !quizOpen && i === index}
            className={read.has(a.id) ? "daily-seen" : undefined} onClick={() => openArticle(i)}>
            <span>{a.meta.icon}</span><span>{headlineOf(a.summary)}</span>
            {oneLiner ? <RevisionBadge item={a} /> : <b>{read.has(a.id) ? "✓" : i + 1}</b>}
          </button>)}</div>
        {!quizOpen && <button className="daily-action" onClick={startQuiz}>{quizLabel}</button>}
      </aside>
    </div>
  </div>;
}
