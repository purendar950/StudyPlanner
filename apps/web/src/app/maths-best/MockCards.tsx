import { useEffect, useState } from "react";
import { BarChart3, Calendar, CheckCircle2, Clock, ListChecks, PauseCircle, RotateCcw, Share2, Target, Zap } from "lucide-react";
import { mathsSetPath, type SetAttempt } from "@/lib/maths-best";
import "./mock-cards.css";

export type BestTest = {
  id: string; name: string; sub?: string; count: number; ids: string[];
  set: string; attempt: SetAttempt | null;
};

export const testMinutes = (count: number) => Math.max(5, Math.round(count * 0.72));

export function MockCards({ tests, onStart, onReview }: {
  tests: BestTest[];
  onStart: (test: BestTest) => void;
  onReview: (test: BestTest) => void;
}) {
  const [copied, setCopied] = useState("");
  const recommended = tests.find(t => t.attempt && "resume" in t.attempt) ?? tests.find(t => !t.attempt);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(""), 2200);
    return () => clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    // The shared card is fetched after the browser's initial fragment scroll.
    const focusSet = () => {
      if (location.hash.startsWith("#set-")) document.getElementById(location.hash.slice(1))?.scrollIntoView?.({ block: "center" });
    };
    focusSet();
    window.addEventListener("hashchange", focusSet);
    return () => window.removeEventListener("hashchange", focusSet);
  }, [tests]);

  async function share(test: BestTest, key: string) {
    const url = new URL(mathsSetPath(test.set), location.origin).href;
    try {
      if (navigator.share) return await navigator.share({ title: test.name, url });
      await navigator.clipboard.writeText(url);
      setCopied(key);
    } catch (err) {
      if (!(err instanceof Error && err.name === "AbortError")) window.prompt("Copy link to this mock", url);
    }
  }

  function card(t: BestTest, featured = false) {
    const done = t.attempt && "score" in t.attempt ? t.attempt : null;
    const paused = t.attempt && "resume" in t.attempt ? t.attempt : null;
    const key = featured ? "recommended" : "set-" + encodeURIComponent(t.id);
    const marks = 2 * t.count;
    return <article key={key} id={featured ? undefined : key} aria-label={t.name}
      className={"mmh-mock-card " + (featured ? "is-recommended" : "is-paid")}>
      {featured && <span className="mmh-rec-ribbon">Recommended</span>}
      <div className="mmh-mc-top">
        <div className="mmh-mc-info">
          <div className="mmh-mc-title">{t.name} <span className="mmh-type-pill free">Unlocked</span></div>
          {t.sub && <div className="mb-sub">{t.sub}</div>}
          <div className="mmh-mc-meta">
            <span><ListChecks size={13}/> {t.count} {t.count === 1 ? "Q" : "Qs"}</span>
            <span><Clock size={13}/> {testMinutes(t.count)} Min</span>
            <span><Target size={13}/> {marks} Marks</span>
          </div>
        </div>
        <div className="mmh-mc-acts">
          {done ? <>
            <button type="button" className="mmh-analysis-btn" onClick={() => onReview(t)}><BarChart3 size={13}/> Analysis</button>
            <button type="button" className="mmh-reattempt-btn" onClick={() => onStart(t)}><RotateCcw size={12}/> Reattempt</button>
          </> : <button type="button" className="mmh-start-btn" onClick={() => onStart(t)}>{paused ? "Resume" : "Start Test"}</button>}
        </div>
      </div>
      <div className="mmh-mc-foot">
        {done ? <span><CheckCircle2 size={13}/> Attempted · {done.score} / {marks}</span>
          : paused ? <span><PauseCircle size={13}/> In progress · {paused.answered}/{t.count} answered</span>
          : <span><Calendar size={12}/> Not Attempted</span>}
        <button type="button" className="mmh-share-btn" onClick={() => share(t, key)}>
          <Share2 size={12}/> <span aria-live="polite">{copied === key ? "Copied" : "Share"}</span>
        </button>
      </div>
    </article>;
  }

  return <div className="mb-mocks">
    {recommended && <section aria-label="Recommended mock">
      <div className="mmh-rec-heading"><span className="mmh-rec-bolt"><Zap size={13}/></span> Recommended mock</div>
      {card(recommended, true)}
    </section>}
    <section aria-label="All mocks">
      <div className="mmh-divider">All mocks · {tests.length}</div>
      <div className="mmh-mock-list">{tests.map(t => card(t))}</div>
    </section>
  </div>;
}
