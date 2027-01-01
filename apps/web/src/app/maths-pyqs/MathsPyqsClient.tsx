"use client";

import { lazy, Suspense, useEffect, useState } from "react";
import { loadStudyBank } from "@/lib/study-bank";
import catalogue from "./maths-catalog.json";
import Link from "next/link";
import { PageSkeleton } from "@/components/PageSkeleton";
import { useRouter } from "next/navigation";
import { InterfacePickerModal } from "@/components/InterfacePickerModal";
import { BookOpen, CalendarDays, ChevronRight, Layers, Sparkles } from "lucide-react";
import type { AssembledQuiz, QuizQuestion } from "@/lib/types";
import "@/components/current-affairs/monthly.css";
import "./maths-pyqs.css";

const TopicSets = lazy(() => import("./TopicSets"));

export type Q = { id: string; repeatCount?: number; studyTopic?: string; q: string; o: string[]; a: number; s?: string; e?: string; y?: string; chap?: string; topic?: string };
type Mock = { id: string; title: string; ids: string[]; exam?: string };
export type ExamNode = { name: string; total: number; questions?: number; years: { year: string; mocks: Mock[] }[] };
type TopicGroup = { name: string; year: string; ids: string[] };
export type BoardData = { examTree: ExamNode[]; topicTree: { name: string; total: number; questions: number; exams: ExamNode[] }[]; exam: TopicGroup[]; topic: TopicGroup[]; questions: Record<string, Q> };

export function mpSlug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function buildQuiz(title: string, section: string, questions: Q[]): AssembledQuiz {
  const list: QuizQuestion[] = questions.map((q, idx) => ({
    id: `mp_${idx + 1}`, quid: q.id, subject: "Quantitative Aptitude", topic: q.repeatCount ? `${q.studyTopic || section} · ×${q.repeatCount}` : section,
    question: { en: q.q, hi: "" },
    option_1: { en: q.o[0] || "", hi: "" }, option_2: { en: q.o[1] || "", hi: "" },
    option_3: { en: q.o[2] || "", hi: "" }, option_4: { en: q.o[3] || "", hi: "" },
    answer: String(q.a + 1),
    solution_text: { en: [q.e, q.s].filter(Boolean).join(" · "), hi: "" },
    correct_score: 2, negative_score: 0.5,
  }));
  return { meta: { id: "saved-custom", title, attemptsKey: "maths-pyqs", type: "free",
    duration_seconds: Math.max(5, Math.round(list.length * 0.72)) * 60,
    section_order: [section], qualifying_sections: [], optional_subject: "" },
    sections: { [section]: list } };
}

export function MathsPyqsClient({ mode, examName, topicName, year }: { mode?: "exam" | "topic"; examName?: string; topicName?: string; year?: string } = {}) {
  const nodeName = mpSlug((mode === "topic" ? topicName : examName) || "");
  const router = useRouter();
  const [board, setBoard] = useState<"ssc" | "railway">("ssc");
  const [ready, setReady] = useState(false);
  const route = [board, mode, nodeName].join("/");
  const [result, setResult] = useState<{ route: string; data: BoardData } | null>(null);
  const [attempt, retry] = useState(0);
  const [error, setError] = useState("");
  const [picker, setPicker] = useState<{ title: string; section: string; questions: Q[] } | null>(null);
  const [launchError, setLaunchError] = useState("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    const b = new URLSearchParams(window.location.search).get("board");
    if (b === "railway") setBoard("railway");
    setReady(true);
  }, []);

  function switchBoard(b: "ssc" | "railway") {
    if (b === board) return;
    setBoard(b); setPicker(null); setLaunchError("");
    const url = new URL(window.location.href);
    if (b === "railway") url.searchParams.set("board", "railway"); else url.searchParams.delete("board");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }

  useEffect(() => {
    if (!ready || !mode) return;
    setError("");
    setPicker(null);
    if (!nodeName) return;
    const controller = new AbortController();
    loadStudyBank<BoardData>(route, controller.signal)
      .then(data => { if (!controller.signal.aborted) setResult({ route, data }); })
      .catch(e => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Failed to load."); });
    return () => controller.abort();
  }, [mode, route, ready, nodeName, attempt]);

  const bd = nodeName ? (result?.route === route ? result.data : undefined)
    : catalogue[board] as unknown as BoardData;

  function askTest(title: string, section: string, questions: Q[]) {
    if (!questions.length) return;
    setLaunchError("");
    setPicker({ title, section, questions });
  }
  // Only the merged exam and year mocks sample the bank. Topic tests have
  // an explicit selection and must preserve all its IDs in display order.
  function askExamTest(title: string, section: string, questions: Q[]) {
    askTest(title, section, questions.length > 50
      ? [...questions].sort(() => Math.random() - 0.5).slice(0, 50) : questions);
  }
  const pickerModal = <>
    {launchError && <p className="mp-err" role="alert">{launchError}</p>}
    <InterfacePickerModal open={Boolean(picker)} title={picker?.title || ""}
      defaultMinutes={picker ? Math.max(5, Math.round(picker.questions.length * 0.72)) : 15}
      onClose={() => setPicker(null)}
      onConfirm={opts => {
        if (!picker) return;
        const payload = JSON.stringify(buildQuiz(picker.title, picker.section, picker.questions));
        try {
          sessionStorage.setItem("sp_saved_custom_quiz", payload);
        } catch {
          setPicker(null);
          setLaunchError("Couldn’t save this test in browser storage. Free up space or enable site storage and try again.");
          return;
        }
        try { sessionStorage.setItem("sp_test_preview", JSON.stringify({
          id: "saved-custom", section: picker.questions[0].repeatCount ? picker.section : "", title: picker.title, qs: picker.questions.length,
          marks: picker.questions.length * 2, mins: opts.mins || 0 })); } catch {}
        setPicker(null);
        const q = new URLSearchParams({ id: "saved-custom", run: opts.runMode, ak: "maths-pyqs" });
        if (picker.questions[0].repeatCount) {
          q.set("section", picker.section);
          q.set("mode", "reattempt");
        }
        if (opts.iface === "tcs") q.set("interface", "tcs");
        if (opts.mins > 0) q.set("mins", String(opts.mins));
        router.push("/test?" + q.toString());
      }}
    />
  </>;
  const qsOf = (ids: string[]) => (Array.from(new Set(ids)).map(id => bd?.questions[id]).filter(Boolean) as Q[]);
  const boardLink = (b: "ssc" | "railway") => (b === "railway" ? "?board=railway" : "");

  if (!mode) {
    return <div className="spca">
      <nav className="spca-crumb"><b>Maths PYQs (SSC · Railway)</b></nav>
      <header className="spca-head">
        <div><h1>Maths PYQs</h1><p className="spca-sub">SSC & Railway Previous Year Questions with answers and solutions</p></div>
      </header>
      <div className="mmh-nav-list mp-cards">
        <Link href="/maths-pyqs/exam" className="mmh-nav-card">
          <span className="mmh-ico-wrap mmh-ico-emerald"><CalendarDays size={20} /></span>
          <span className="mmh-nc-body"><span className="mmh-nc-title"><span>EXAM & YEAR-WISE</span><span className="mmh-nc-badge new">NEW</span></span>
            <span className="mmh-nc-meta">All exams → years → mocks</span></span>
          <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
        </Link>
        <Link href="/maths-pyqs/topic" className="mmh-nav-card">
          <span className="mmh-ico-wrap mmh-ico-violet"><Layers size={20} /></span>
          <span className="mmh-nc-body"><span className="mmh-nc-title"><span>TOPIC & YEAR-WISE</span><span className="mmh-nc-badge new">NEW</span></span>
            <span className="mmh-nc-meta">Quantitative Aptitude topics grouped by year</span></span>
          <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
        </Link>
      </div>
    </div>;
  }


  const tabs = <div className="mp-tabs">
    {(["ssc", "railway"] as const).map(b => (
      <button key={b} type="button" className={"mp-tab" + (board === b ? " on" : "")} onClick={() => switchBoard(b)}>
        {b === "ssc" ? "SSC" : "Railway"}
      </button>
    ))}
  </div>;
  if (mode === "exam" || mode === "topic") {
    const isExam = mode === "exam";
    const base = isExam ? "/maths-pyqs/exam" : "/maths-pyqs/topic";
    const roots = (isExam ? bd?.examTree : bd?.topicTree) || [];
    type Root = { name: string; years?: { year: string; mocks: Mock[] }[]; exams?: { name: string; years: { year: string; mocks: Mock[] }[]; total: number; questions: number }[]; total: number; questions?: number };
    const rootList = roots as Root[];
    const rootName = isExam ? examName : topicName;
    const rootNode = rootName ? rootList.find(e => mpSlug(e.name) === mpSlug(rootName)) : null;
    const examNode = !isExam && examName ? rootNode?.exams?.find(e => mpSlug(e.name) === mpSlug(examName)) : null;
    const yearNode = isExam ? rootNode?.years?.find(y => mpSlug(y.year) === mpSlug(year || ""))
      : examNode?.years.find(y => mpSlug(y.year) === mpSlug(year || ""));
    const crumbs: { label: string; href?: string }[] = [{ label: isExam ? "Exam & Year-wise" : "Topic & Year-wise", href: base + boardLink(board) }];
    if (rootNode) crumbs.push({ label: rootNode.name, href: base + "/" + mpSlug(rootNode.name) + boardLink(board) });
    if (examNode) crumbs.push({ label: examNode.name, href: base + "/" + mpSlug(rootNode!.name) + "/" + mpSlug(examNode.name) + boardLink(board) });
    if (yearNode) crumbs.push({ label: yearNode.year });
    const crumb = <nav className="spca-crumb">
      <Link href="/maths-pyqs" className="spca-linkbtn">Maths PYQs</Link> ›{" "}
      {crumbs.map((c, i) => <span key={i}>{i > 0 ? " › " : ""}{c.href && i < crumbs.length - 1
        ? <Link href={c.href} className="spca-linkbtn">{c.label}</Link> : <b>{c.label}</b>}</span>)}
    </nav>;
    if (!bd) return <div className="spca">
      {crumb}
      {tabs}
      {error ? <p className="mp-err" role="alert">
        {error} <button type="button" className="sp-btn" onClick={() => retry(n => n + 1)}>Retry</button>
      </p> : <PageSkeleton inline title="questions" />}
    </div>;
    const examList = rootNode && !isExam && !examNode && (
        <div className="mmh-nav-list mp-cards">
          {(rootNode.exams || []).map(e => <Link key={e.name} href={base + "/" + mpSlug(rootNode.name) + "/" + mpSlug(e.name) + boardLink(board)} className="mmh-nav-card">
            <span className="mmh-ico-wrap mmh-ico-blue"><BookOpen size={19} /></span>
            <span className="mmh-nc-body"><span className="mmh-nc-title"><span>{e.name}</span></span>
              <span className="mmh-nc-meta">{e.years.length} years merged · {e.questions.toLocaleString()} PYQs</span></span>
            <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
          </Link>)}
        </div>
    );
    if (bd && examList && rootNode?.exams) {
      return <div className="spca">
        {crumb}
        <Suspense fallback={<PageSkeleton inline title="practice sets" />}>
          <TopicSets key={board + rootNode.name} topic={rootNode.name} board={board} exams={rootNode.exams} questions={bd.questions} boards={tabs} onStart={askTest}>
            {examList}
          </TopicSets>
        </Suspense>
        {pickerModal}
      </div>;
    }
    const title = yearNode ? yearNode.year : examNode ? examNode.name : rootNode ? rootNode.name : crumbs[0].label;
    const sub = yearNode
      ? `${yearNode.mocks.length} mock sets · ${yearNode.mocks.reduce((n, m) => n + m.ids.length, 0).toLocaleString()} PYQs`
      : examNode ? `${examNode.years.length} years · ${(examNode.questions ?? 0).toLocaleString()} PYQs`
      : rootNode ? isExam ? `${rootNode.years?.length || 0} years · ${rootNode.total.toLocaleString()} mock sets`
          : `${rootNode.exams?.length || 0} exams (all years merged) · ${(rootNode.questions || 0).toLocaleString()} PYQs`
      : `${rootList.length} ${isExam ? "exams" : "topics"} · ${rootList.reduce((n, e) => n + (e.questions || e.total), 0).toLocaleString()} ${isExam ? "mock sets" : "PYQs"}`;
    return <div className="spca">
      {crumb}
      <header className="spca-head">
        <div><h1>{title}</h1><p className="spca-sub">{sub}</p></div>

      </header>
      {tabs}
      {!rootNode && <div className="spca-searchbar"><input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder={isExam ? "Search exams…" : "Search topics…"} aria-label="Search" /></div>}
      {!isExam && examNode ? (
        <div style={{ display: "grid", gap: 10 }}>
          <div className="mmh-nav-card" role="button" tabIndex={0}
            onClick={() => askExamTest(examNode.name + " · " + rootNode!.name + " · All Years", examNode.name,
              qsOf(examNode.years.flatMap(y => y.mocks.flatMap(m => m.ids))))}
            onKeyDown={e => { if (e.key === "Enter") askExamTest(examNode.name + " · " + rootNode!.name + " · All Years", examNode.name,
              qsOf(examNode.years.flatMap(y => y.mocks.flatMap(m => m.ids)))); }}>
            <span className="mmh-ico-wrap mmh-ico-emerald"><BookOpen size={19} /></span>
            <span className="mmh-nc-body"><span className="mmh-nc-title"><span>{examNode.name} · All Years (Single Mock)</span></span>
              <span className="mmh-nc-meta">{examNode.years.length} years merged · {(examNode.questions ?? 0).toLocaleString()} PYQs · {Math.max(5, Math.round((examNode.questions ?? 0) * 0.72))} Min</span></span>
            <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
          </div>
        </div>
      ) : yearNode ? (
        <div style={{ display: "grid", gap: 10 }}>
          {(() => {
            const ids = Array.from(new Set(yearNode.mocks.flatMap(m => m.ids)));
            const title = (rootNode?.name || "Maths") + " · " + yearNode.year;
            return <div className="mmh-nav-card" role="button" tabIndex={0}
              onClick={() => askExamTest(title + " · Full Year Mock", rootNode?.name || "Maths", qsOf(ids))}
              onKeyDown={e => { if (e.key === "Enter") askExamTest(title + " · Full Year Mock", rootNode?.name || "Maths", qsOf(ids)); }}>
              <span className="mmh-ico-wrap mmh-ico-emerald"><BookOpen size={19} /></span>
              <span className="mmh-nc-body"><span className="mmh-nc-title"><span>{title} · Full Year Mock</span></span>
                <span className="mmh-nc-meta">{yearNode.mocks.length} shifts merged · {ids.length.toLocaleString()} PYQs · {Math.max(5, Math.round(ids.length * 0.72))} Min</span></span>
              <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
            </div>;
          })()}
        </div>
      ) : rootNode && isExam ? (
        <div className="mmh-nav-list mp-cards">
          {(rootNode.years || []).map(y => {
            const n = y.mocks.reduce((a, m) => a + m.ids.length, 0);
            return <Link key={y.year} href={base + "/" + mpSlug(rootNode.name) + "/" + mpSlug(y.year) + boardLink(board)} className="mmh-nav-card">
              <span className="mmh-ico-wrap mmh-ico-amber"><CalendarDays size={19} /></span>
              <span className="mmh-nc-body"><span className="mmh-nc-title"><span>{y.year}</span></span>
                <span className="mmh-nc-meta">{y.mocks.length} mock sets · {n.toLocaleString()} PYQs</span></span>
              <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
            </Link>;
          })}
        </div>
      ) : rootNode ? (
        examList
      ) : (
        <div className="mmh-nav-list mp-cards">
          {rootList.filter(e => !query.trim() || e.name.toLowerCase().includes(query.trim().toLowerCase())).map(e => <Link key={e.name} href={base + "/" + mpSlug(e.name) + boardLink(board)} className="mmh-nav-card">
            <span className="mmh-ico-wrap mmh-ico-violet">{isExam ? <BookOpen size={19} /> : <Sparkles size={19} />}</span>
            <span className="mmh-nc-body"><span className="mmh-nc-title"><span>{e.name}</span><span className="mmh-nc-badge new">NEW</span></span>
              <span className="mmh-nc-meta">{isExam ? `${e.years?.length || 0} years · ${e.total.toLocaleString()} mock sets` : `${e.exams?.length || 0} exams · ${(e.questions || 0).toLocaleString()} PYQs`}</span></span>
            <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
          </Link>)}
        </div>
      )}
      {pickerModal}
    </div>;
  }
}
