"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, BookOpen, ChevronRight, ClipboardList, Play, RotateCcw } from "lucide-react";
import { readEnglishProgress, reviewKey, storeEnglishProgress, type EnglishProgress, type PracticeRun } from "@/lib/english-review";
import { buildQuiz, fmt, indexTopic, pickQuestions, type Bank, type Category, type Question, type Unit } from "./topic-bank";
import { emptyFilters, Review, Tests, TopicLists } from "./TopicLists";
import { VocabularyStudy } from "./VocabularyStudy";
import { PracticeSession } from "./PracticeSession";
import { Reader } from "./TopicReader";
import "@/components/current-affairs/monthly.css";
import "./english-pyqs.css";
import "./topic.css";

const modes = [
  ["study", "Study", BookOpen], ["practice", "Practice", Play],
  ["tests", "Tests", ClipboardList], ["review", "Review", RotateCcw],
] as const;
type Mode = typeof modes[number][0];

export function EnglishPyqsClient({ category, subcategory }: { category: string; subcategory: string }) {
  const [data, setData] = useState<{ name: string; bank: Bank } | null>(null);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    fetch("/english-pyqs/" + category + ".json", { signal: controller.signal })
      .then(r => { if (!r.ok) throw new Error(); return r.json(); })
      .then((d: Category) => {
        if (controller.signal.aborted) return;
        const sub = d.subs.find(s => s.id === subcategory);
        if (sub) setData({ name: d.name, bank: indexTopic(sub) });
        else setError("Topic not found.");
      })
      .catch(() => { if (!controller.signal.aborted) setError("Could not load questions."); });
    return () => controller.abort();
  }, [category, subcategory, attempt]);
  if (!data) return <div className="spca ep-bank">
    <Link href={"/english-pyqs/" + category} className="spca-linkbtn">← English PYQs</Link>
    {error ? <p className="ep-err" role="alert">{error} <button className="ep-button" onClick={() => retry(n => n+1)}>Retry</button></p>
      : <p className="spca-sub" role="status">Loading questions…</p>}
  </div>;
  return <TopicWorkspace category={category} {...data}/>;
}

function TopicWorkspace({ category, bank, name }: { category: string; bank: Bank; name: string }) {
  const router = useRouter();
  const ref = { category, topic: bank.id };
  const storage = reviewKey(ref);
  const [progress, setProgress] = useState(() => readEnglishProgress(storage));
  const [mode, setMode] = useState<Mode>("study");
  const [unit, setUnit] = useState<Unit | null>(null);
  const [session, setSession] = useState(false);
  const [notice, setNotice] = useState("");
  const [page, setPage] = useState(0);
  const [filters, changeFilters] = useState(emptyFilters);
  const [openList, setOpenList] = useState(false);
  const lastUnit = useRef<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const active = mode === "practice" && session && progress.run;

  useEffect(() => {
    const readMode = () => {
      const selected = modes.find(([key]) => "#" + key === window.location.hash);
      setMode(selected?.[0] || "study");
      setPage(0); changeFilters(emptyFilters); setUnit(null); setSession(false); setOpenList(false);
    };
    const refresh = () => setProgress(readEnglishProgress(storage));
    readMode();
    window.addEventListener("hashchange", readMode);
    window.addEventListener("pageshow", refresh);
    return () => {
      window.removeEventListener("hashchange", readMode);
      window.removeEventListener("pageshow", refresh);
    };
  }, [storage]);

  useEffect(() => {
    const target = unit ? document.getElementById("ep-chapter-back")
      : lastUnit.current ? document.getElementById("ep-chapter-" + lastUnit.current) : null;
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView?.({ block: unit ? "start" : "center" });
    }
    lastUnit.current = unit?.id || null;
  }, [unit]);

  function navigate(next: Mode) {
    setMode(next); setUnit(null); setSession(false); setOpenList(false);
    setPage(0); changeFilters(emptyFilters);
    window.history.replaceState(window.history.state, "", "#" + next);
    root.current?.scrollIntoView?.({ block: "start" });
  }
  function save(next: EnglishProgress) {
    setProgress(next);
    setNotice(storeEnglishProgress(storage, next) ? "" : "Storage is full or disabled. Progress is available until you leave.");
  }
  function toggle(key: string) {
    const saved = { ...progress.saved };
    if (saved[key]) delete saved[key]; else saved[key] = true;
    save({ ...progress, saved });
  }

  function launch(pool: Question[], label: string, timed = false, limit = 50, resume = false) {
    const picked = resume ? pool : pickQuestions(bank, pool, limit);
    if (!picked.length) return;
    try {
      const quiz = buildQuiz(ref, resume ? label : label + (timed ? " · Test" : " · Practice"), bank.title, picked);
      sessionStorage.setItem("sp_saved_custom_quiz", JSON.stringify(quiz));
      if (!resume && progress.paused) save({ ...progress, paused: undefined });
      router.push("/test?id=saved-custom&run=" + (timed ? "cbt" : "practice_notimer") +
        "&interface=tcs&english=" + bank.id + (resume ? "&resume=1" : "&mode=reattempt"));
    } catch { setNotice("Could not open the test. Check device storage and try again."); }
  }

  function start(questions: Question[], title: string) {
    if (!questions.length) return;
    if (mode !== "practice") navigate("practice");
    const run = { title, keys: questions.map(q => q.key), at: 0, picks: {} };
    save({ ...progress, run });
    setSession(true);
    root.current?.scrollIntoView?.({ block: "start" });
  }
  function update(run: PracticeRun) {
    const choices = { ...progress.choices };
    for (const [key, pick] of Object.entries(run.picks)) {
      if (progress.run?.picks[key] !== pick) choices[key] = pick;
    }
    save({ ...progress, run, choices });
  }
  const total = bank.questions.length;
  const done = Object.values(progress.choices).filter(p => p >= 0).length;
  const savedProps = { saved: progress.saved, toggle };
  const unitLabel = bank.chapters ? "chapters" : bank.passages ? "passages" : "sets";
  const controls = { bank, progress, launch, start };
  return <div ref={root} className="spca ep-bank ep-topic">
    <nav className="spca-crumb" aria-label="Breadcrumb">
      <Link href="/english-pyqs" className="spca-linkbtn">English PYQs</Link><ChevronRight size={13}/>
      <Link href={"/english-pyqs/" + category} className="spca-linkbtn">{name}</Link>
    </nav>
    <header className="spca-head">
      <div>
        <h1>{bank.title}</h1>
        <p className="spca-sub">{fmt(total)} PYQs · {fmt(bank.units.length)} {unitLabel} · <strong>{fmt(done)} answered</strong></p>
      </div>
      {mode === "study" && <div className="spca-ctrls">
        <button className="ep-button primary" onClick={() => launch(bank.questions, bank.title)}>
          <Play size={15}/> {unit ? "Start topic test" : "Start test"} ({Math.min(50, total)} Qs)
        </button>
      </div>}
    </header>
    <progress className="ep-progress" aria-label="Topic answered" value={done} max={total || 1}/>
    <nav className="ep-tabs" aria-label="Learning mode">
      {modes.map(([key, text, Icon]) => <button key={key} aria-pressed={mode === key} onClick={() => navigate(key)}>
        <Icon size={16} aria-hidden="true"/>{text}
      </button>)}
    </nav>
    {notice && <p role="status" className="ep-err">{notice}</p>}
    {mode === "study" && (unit || openList ? <>
      <button id="ep-chapter-back" className="spca-linkbtn ep-back" onClick={() => { setUnit(null); setOpenList(false); }}>
        <ArrowLeft size={16}/> {bank.title} {unitLabel}
      </button>
      <div className="ep-between">
        <h2>{unit?.title ?? "All questions"}</h2>
        <div className="ep-row">
          <button className="ep-button primary" onClick={() => start((unit?.questions ?? bank.questions).slice(0, 20), unit?.title || bank.title)}>
            Practice {Math.min(20, unit?.questions.length ?? total)}
          </button>
          {unit && <button className="ep-button" onClick={() => launch(unit.questions, unit.title, true)}>
            Test {bank.chapters ? "chapter" : bank.passages ? "passage" : "set"}
          </button>}
        </div>
      </div>
      <Reader questions={unit?.questions ?? bank.questions} choices={progress.choices} {...savedProps}
        jumbled={bank.id === "pj"} grouped={bank.passages}/>
    </> : <>
      {category === "vocabulary" && <VocabularyStudy topic={bank.id} questions={bank.questions} start={start}/>}
      <div className="ep-row ep-shortcuts">
        <button className="ep-button" onClick={() => setOpenList(true)}>Browse all {fmt(total)} PYQs</button>
        <button className="ep-button" onClick={() => launch(bank.questions.slice(0, 10), bank.title + " · First 10", false, 10)}>
          Practice 10 Qs
        </button>
      </div>
      <TopicLists {...controls} practice={false} select={setUnit} resume={() => setSession(true)}
        filters={filters} change={changeFilters} page={page} go={setPage}/>
    </>)}
    {mode === "practice" && (active ?
      <PracticeSession bank={bank} {...savedProps} run={active} update={update} back={() => setSession(false)}
        review={() => navigate("review")} retry={list => start(list, "Retry missed")}/>
      : <TopicLists {...controls} practice select={setUnit} resume={() => setSession(true)}
          filters={filters} change={changeFilters} page={page} go={setPage}/>)}
    {mode === "tests" && <Tests {...controls}/>}
    {mode === "review" && <Review {...controls} {...savedProps}/>}
  </div>;
}
