"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { loadStudyBank } from "@/lib/study-bank";
import Link from "next/link";
import { PageSkeleton } from "@/components/PageSkeleton";
import { useRouter } from "next/navigation";
import { ArrowLeft, BookOpen, ChevronRight, ClipboardList, Play, RotateCcw } from "lucide-react";
import { readEnglishProgress, reviewKey, storeEnglishProgress, type EnglishProgress, type PracticeRun } from "@/lib/english-review";
import { InterfacePickerModal } from "@/components/InterfacePickerModal";
import type { TestInterfaceMode, TestRunMode } from "@/lib/types";
import { buildQuiz, emptyFilters, filterTopic, fmt, indexTopic, pickQuestions, testMinutes, type Bank, type Category, type Question, type Unit } from "./topic-bank";
import { Review, Tests, TopicLists } from "./TopicLists";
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
type PendingTest = { questions: Question[]; title: string };

function modeFromHash(): Mode {
  if (typeof window === "undefined") return "study";
  return modes.find(([key]) => "#" + key === window.location.hash)?.[0] ?? "study";
}

export function EnglishPyqsClient({ category, subcategory }: { category: string; subcategory: string }) {
  const [data, setData] = useState<{ name: string; bank: Bank } | null>(null);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    setData(null);
    loadStudyBank<Category>("english/" + encodeURIComponent(category) + "/" + encodeURIComponent(subcategory), controller.signal)
      .then((d: Category) => {
        if (controller.signal.aborted) return;
        const sub = d.subs.find(s => s.id === subcategory);
        if (sub) setData({ name: d.name, bank: indexTopic(sub) });
        else setError("Topic not found.");
      })
      .catch(e => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Could not load questions."); });
    return () => controller.abort();
  }, [category, subcategory, attempt]);
  if (!data) return <div className="spca ep-bank">
    <Link href={"/english-pyqs/" + category} className="spca-linkbtn">← English PYQs</Link>
    {error ? <p className="ep-err" role="alert">{error} <button className="ep-button" onClick={() => retry(n => n+1)}>Retry</button></p>
      : <PageSkeleton inline title="questions" />}
  </div>;
  return <TopicWorkspace key={category + "/" + subcategory} category={category} {...data}/>;
}

function TopicWorkspace({ category, bank, name }: { category: string; bank: Bank; name: string }) {
  const router = useRouter();
  const ref = { category, topic: bank.id };
  const storage = reviewKey(ref);
  const [progress, setProgress] = useState(() => readEnglishProgress(storage));
  const [mode, setMode] = useState<Mode>(modeFromHash);
  const [unit, setUnit] = useState<Unit | null>(null);
  const [session, setSession] = useState(false);
  const [notice, setNotice] = useState("");
  const [page, setPage] = useState(0);
  const [filters, changeFilters] = useState(emptyFilters);
  const selection = useMemo(() => filterTopic(bank, filters), [bank, filters]);
  const [pending, setPending] = useState<PendingTest | null>(null);
  const [openList, setOpenList] = useState(false);
  const lastUnit = useRef<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const active = mode === "practice" && session && progress.run;

  useEffect(() => {
    const readMode = () => {
      setMode(modeFromHash());
      setPage(0); changeFilters(emptyFilters); setUnit(null); setSession(false); setOpenList(false);
    };
    const refresh = () => setProgress(readEnglishProgress(storage));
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

  function launch(pool: Question[], label: string, limit = 50) {
    const questions = pickQuestions(bank, pool, limit);
    if (!questions.length) return;
    setNotice("");
    setPending({ questions, title: label === bank.title ? label : bank.title + " · " + label });
  }

  function openTest(test: PendingTest, opts: { iface: TestInterfaceMode; runMode: TestRunMode; mins: number }, resume = false) {
    setPending(null);
    try {
      const { iface, runMode } = opts;
      const mins = runMode === "practice_notimer" ? 0 : opts.mins;
      const quiz = buildQuiz(ref, test.title, bank.title, test.questions);
      const qs = test.questions.length;
      const params = new URLSearchParams({ id: quiz.meta.id, run: runMode, interface: iface, english: bank.id });
      if (mins > 0) params.set("mins", String(mins));
      if (resume) params.set("resume", "1");
      else params.set("mode", "reattempt");
      sessionStorage.setItem("sp_test_preview", JSON.stringify({
        id: quiz.meta.id, section: "", title: test.title, qs, marks: qs * 2,
        mins: runMode === "practice_notimer" ? 0 : mins || testMinutes(qs),
      }));
      sessionStorage.setItem("sp_saved_custom_quiz", JSON.stringify(quiz));
      if (!resume && progress.paused) save({ ...progress, paused: undefined });
      router.push("/test?" + params.toString());
    } catch { setNotice("Could not open the test. Check device storage and try again."); }
  }

  function resumeTest() {
    const paused = progress.paused;
    if (!paused || !paused.keys.every(key => bank.byKey.has(key))) return;
    openTest({ title: paused.title, questions: paused.keys.map(key => bank.byKey.get(key)!) }, {
      // Older paused English attempts always used TCS.
      iface: paused.iface ?? "tcs", runMode: paused.runMode ?? (paused.timed ? "cbt" : "practice_notimer"),
      mins: paused.mins ?? 0,
    }, true);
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
  const controls = { bank, progress, launch, start, resumeTest };
  const testSize = (limit: number) => (bank.passages && selection.pool.length > limit ? "up to " : "") +
    Math.min(limit, selection.pool.length) + " Qs";
  const content = <div ref={root} className="spca ep-bank ep-topic">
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
        <button className="mmh-start-btn ep-topic-test" disabled={!selection.pool.length}
          onClick={() => launch(selection.pool, selection.filtered ? "Filtered questions" : bank.title)}>
          <Play size={15}/> {unit ? "Start topic test" : "Start test"} ({testSize(50)})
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
          <button className="ep-button primary" onClick={() => start((unit?.questions ?? selection.pool).slice(0, 20), unit?.title || bank.title)}>
            Practice {Math.min(20, unit?.questions.length ?? selection.pool.length)}
          </button>
          {unit && <button className="mmh-start-btn" onClick={() => launch(unit.questions, unit.title)}>
            Test {bank.chapters ? "chapter" : bank.passages ? "passage" : "set"}
          </button>}
        </div>
      </div>
      <Reader questions={unit?.questions ?? selection.pool} choices={progress.choices} {...savedProps}
        jumbled={bank.id === "pj"} grouped={bank.passages}/>
    </> : <>
      {category === "vocabulary" && <VocabularyStudy topic={bank.id} questions={bank.questions} start={start}/>}
      <div className="ep-row ep-shortcuts">
        <button className="ep-button" disabled={!selection.pool.length} onClick={() => setOpenList(true)}>
          Browse all {fmt(selection.pool.length)} PYQs
        </button>
        <button className="ep-button" disabled={!selection.pool.length} onClick={() => launch(selection.pool, "Quick test", 10)}>
          Quick test ({testSize(10)})
        </button>
      </div>
      <TopicLists {...controls} selection={selection} practice={false} select={setUnit} resume={() => setSession(true)}
        filters={filters} change={changeFilters} page={page} go={setPage}/>
    </>)}
    {mode === "practice" && (active ?
      <PracticeSession bank={bank} {...savedProps} run={active} update={update} back={() => setSession(false)}
        review={() => navigate("review")} retry={list => start(list, "Retry missed")}/>
      : <TopicLists {...controls} selection={selection} practice select={setUnit} resume={() => setSession(true)}
          filters={filters} change={changeFilters} page={page} go={setPage}/>)}
    {mode === "tests" && <Tests {...controls}/>}
    {mode === "review" && <Review {...controls} {...savedProps}/>}
  </div>;
  return <>
    {content}
    {pending && <InterfacePickerModal open title={pending.title} defaultMinutes={testMinutes(pending.questions.length)}
      warning={progress.paused ? "Starting this test will replace your paused test in this topic." : undefined}
      onClose={() => setPending(null)} onConfirm={opts => openTest(pending, opts)}/>}
  </>;
}
