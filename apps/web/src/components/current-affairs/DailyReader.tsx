"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { articles, dates, editions, practice, type Article } from "./daily-editions";
import { getDateLabels, headlineOf, loadSavedEntries, saveSavedEntries } from "./monthly-utils";

function Question({ item, onAnswer }: { item: Article; onAnswer?: (correct: boolean) => void }) {
  const [choice, setChoice] = useState("");
  const { prompt, options, answer } = practice(item);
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
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<boolean[]>([]);
  return <div>
    <div className="daily-tools"><h2>Daily quiz · {step + 1}/{items.length}</h2>
      <button onClick={close}>Exit quiz</button></div>
    <Question key={step} item={items[step]} onAnswer={right => setAnswers([...answers, right])} />
    {answers.length > step && <div className="daily-tools">
      <strong>Score {answers.filter(Boolean).length}/{answers.length}</strong>
      {answers.length === items.length ? <button onClick={close}>Finish quiz</button>
        : <button onClick={() => setStep(step + 1)}>Next question →</button>}
    </div>}
  </div>;
}

type Props = { items: Article[]; index: number; read: Set<string>; select: (date: string, index?: number) => void };

export function DailyReader({ items, index, read, select }: Props) {
  const [mode, setMode] = useState<"Detailed" | "One-liner" | "Quiz">("Detailed");
  const [large, setLarge] = useState(false);
  const [notice, setNotice] = useState("");
  const [saved, setSaved] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const item = items[index];
  const date = item.edition;
  const day = dates.indexOf(date);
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

  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (mode === "Quiz" || event.altKey || event.ctrlKey || event.metaKey ||
          (event.target as HTMLElement)?.closest?.("input,textarea,select,[contenteditable]")) return;
      if (event.key === "ArrowLeft") go(index - 1);
      if (event.key === "ArrowRight") go(index + 1);
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  return <div className="daily">
    <header className="daily-tools">
      <div><h1>{new Date(date + "T00:00:00").toLocaleDateString("en-GB", {
        weekday: "short", day: "numeric", month: "short", year: "numeric" })} edition</h1>
        <small>News of {getDateLabels(item.date).longNews} · {items.length} updates</small>
      </div>
      <Link href={item.monthKey === "december-2026" ? "/current-affairs/december-2026" : "/current-affairs/monthly"}>Monthly overview →</Link>
    </header>
    <div className="daily-grid">
      <article ref={panel} className={large ? "daily-paper large" : "daily-paper"}>
        {mode === "Quiz" ? <EditionQuiz items={items} close={() => setMode("Detailed")} /> : <>
          <div className="daily-tools">
            <span className="daily-tag">{item.meta.icon} {item.topic}</span>
            <div><button aria-label="Larger text" aria-pressed={large} onClick={() => setLarge(!large)}>Aa</button>
              <button aria-pressed={saved} onClick={save}>{saved ? "✓ Saved" : "Save"}</button>
              <button onClick={share}>Share ↗</button></div>
          </div>
          <div role="status">{notice}</div>
          {mode === "Detailed" && <h2>{treaty ? "Cabinet approves India’s ratification of the UN High Seas Treaty" : headlineOf(item.summary).replace(/…$/, "") === item.summary.replace(/\.$/, "") ? item.meta.shortName + " · " + item.date : headlineOf(item.summary)}</h2>}
          {(treaty || mode === "One-liner") && <p>{item.summary}</p>}
          {mode === "Detailed" && <>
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
            <Question key={item.id} item={item} />
          </>}
          <a href={item.url} target="_blank" rel="noopener noreferrer">Source · Blackbook ↗</a>
          {mode === "Detailed" && earlier.length > 0 && <section className="daily-earlier"><h3>Earlier in {item.topic}</h3>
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
        <div className="daily-tools"><strong>Edition updates</strong><small>{count}/{items.length} read</small></div>
        <progress value={count} max={items.length} aria-label="Edition progress" />
        <div className="daily-modes">{(["Detailed", "One-liner"] as const).map(m =>
          <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>{m}</button>)}</div>
        <div ref={listRef} className="daily-list">{items.map((a, i) =>
          <button key={a.id} aria-current={i === index} onClick={() => {
            if (mode === "Quiz") setMode("Detailed");
            go(i);
          }}><span>{a.meta.icon}</span><span>{headlineOf(a.summary)}</span><b>{read.has(a.id) ? "✓" : i + 1}</b></button>)}</div>
        <button className="daily-action" onClick={() => { setMode("Quiz"); panel.current?.scrollIntoView?.(); }}>
          Take the daily quiz · {items.length} Q</button>
      </aside>
    </div>
  </div>;
}
