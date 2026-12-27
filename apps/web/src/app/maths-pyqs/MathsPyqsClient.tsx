"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { InterfacePickerModal } from "@/components/InterfacePickerModal";
import { BookOpen, CalendarDays, ChevronRight, Layers, Sparkles } from "lucide-react";
import type { AssembledQuiz, QuizQuestion } from "@/lib/types";
import "@/components/current-affairs/monthly.css";
import "./maths-pyqs.css";

type Q = { id: string; q: string; o: string[]; a: number; s?: string; e?: string; y?: string; chap?: string; topic?: string };
type Mock = { id: string; title: string; ids: string[]; exam?: string };
type ExamNode = { name: string; total: number; years: { year: string; mocks: Mock[] }[] };
type TopicGroup = { name: string; year: string; ids: string[] };
type BoardData = { examTree: ExamNode[]; topicTree: ExamNode[]; exam: TopicGroup[]; topic: TopicGroup[]; questions: Record<string, Q> };

export function mpSlug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function buildQuiz(title: string, section: string, questions: Q[]): AssembledQuiz {
  const list: QuizQuestion[] = questions.map((q, idx) => ({
    id: `mp_${idx + 1}`, quid: q.id, subject: "Quantitative Aptitude", topic: section,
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
  const nodeName = examName || topicName || "";
  const router = useRouter();
  const [board, setBoard] = useState<"ssc" | "railway">("ssc");
  const [data, setData] = useState<Record<string, BoardData>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [picker, setPicker] = useState<{ title: string; section: string; questions: Q[] } | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    const b = new URLSearchParams(window.location.search).get("board");
    if (b === "railway") setBoard("railway");
  }, []);

  function switchBoard(b: "ssc" | "railway") {
    setBoard(b); setPicker(null);
    const url = new URL(window.location.href);
    if (b === "railway") url.searchParams.set("board", "railway"); else url.searchParams.delete("board");
    window.history.replaceState(window.history.state, "", url.pathname + url.search);
  }

  useEffect(() => {
    if (!mode || data[board]) return;
    let active = true;
    setLoading(true); setError("");
    fetch("/maths-pyqs/" + board + ".json")
      .then(r => { if (!r.ok) throw new Error("Could not load questions."); return r.json(); })
      .then(d => { if (active) setData(prev => ({ ...prev, [board]: d })); })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : "Failed to load."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [mode, board, data]);

  function askTest(title: string, section: string, questions: Q[], limit = 50) {
    if (!questions.length) return;
    const picked = questions.length > limit ? [...questions].sort(() => Math.random() - 0.5).slice(0, limit) : questions;
    setPicker({ title, section, questions: picked });
  }
  const pickerModal = <InterfacePickerModal open={Boolean(picker)} title={picker?.title || ""}
    defaultMinutes={picker ? Math.max(5, Math.round(picker.questions.length * 0.72)) : 15}
    onClose={() => setPicker(null)}
    onConfirm={opts => {
      if (!picker) return;
      sessionStorage.setItem("sp_saved_custom_quiz", JSON.stringify(buildQuiz(picker.title, picker.section, picker.questions)));
      try { sessionStorage.setItem("sp_test_preview", JSON.stringify({
        id: "saved-custom", section: "", title: picker.title, qs: picker.questions.length,
        marks: picker.questions.length * 2, mins: opts.mins || 0 })); } catch {}
      setPicker(null);
      const q = new URLSearchParams({ id: "saved-custom", run: opts.runMode, ak: "maths-pyqs" });
      if (opts.iface === "tcs") q.set("interface", "tcs");
      if (opts.mins > 0) q.set("mins", String(opts.mins));
      router.push("/test?" + q.toString());
    }} />;
  const qsOf = (ids: string[]) => (ids.map(id => data[board]?.questions[id]).filter(Boolean) as Q[]);
  const boardLink = (b: "ssc" | "railway") => (b === "railway" ? "?board=railway" : "");

  if (!mode) {
    return <div className="spca">
      <nav className="spca-crumb"><b>Maths PYQs (SSC · Railway)</b></nav>
      <header className="spca-head">
        <div><h1>Maths PYQs</h1><p className="spca-sub">SSC & Railway Previous Year Questions with answers and solutions</p></div>
      </header>
      <div className="ga-hcards">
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

  const bd = data[board];
  const tabs = <div className="mp-tabs">
    {(["ssc", "railway"] as const).map(b => (
      <button key={b} type="button" className={"mp-tab" + (board === b ? " on" : "")} onClick={() => switchBoard(b)}>
        {b === "ssc" ? "SSC" : "Railway"}
      </button>
    ))}
  </div>;
  const crumb = <nav className="spca-crumb">
    <Link href="/maths-pyqs" className="spca-linkbtn">Maths PYQs</Link> ›{" "}
    {mode === "exam" || mode === "topic" ? (() => {
      const base = mode === "exam" ? "/maths-pyqs/exam" : "/maths-pyqs/topic";
      const label = mode === "exam" ? "Exam & Year-wise" : "Topic & Year-wise";
      if (!nodeName) return <b>{label}</b>;
      return <>
        <Link href={base + boardLink(board)} className="spca-linkbtn">{label}</Link> ›{" "}
        {year ? <><Link href={base + "/" + mpSlug(nodeName) + boardLink(board)} className="spca-linkbtn">{nodeName}</Link> › <b>{year}</b></> : <b>{nodeName}</b>}
      </>;
    })() : <b>Maths PYQs</b>}
  </nav>;

  if (mode === "exam" || mode === "topic") {
    const base = mode === "exam" ? "/maths-pyqs/exam" : "/maths-pyqs/topic";
    const nodes = ((mode === "exam" ? bd?.examTree : bd?.topicTree) || []);
    const list = nodes.filter(e => !nodeName && (!query.trim() || e.name.toLowerCase().includes(query.trim().toLowerCase())));
    const node = nodeName ? nodes.find(e => mpSlug(e.name) === mpSlug(nodeName)) : null;
    const yearNode = node && year ? node.years.find(y => mpSlug(y.year) === mpSlug(year)) : null;
    return <div className="spca">
      {crumb}
      <header className="spca-head">
        <div>
          <h1>{yearNode ? year : node ? node.name : mode === "exam" ? "Exam & Year-wise" : "Topic & Year-wise"}</h1>
          <p className="spca-sub">{yearNode ? `${yearNode.mocks.length} mock sets · ${yearNode.mocks.reduce((n, m) => n + m.ids.length, 0).toLocaleString()} PYQs`
            : node ? `${node.years.length} years · ${node.total.toLocaleString()} mock sets`
            : `${nodes.length} ${mode === "exam" ? "exams" : "topics"} · ${nodes.reduce((n, e) => n + e.total, 0).toLocaleString()} mock sets`}</p>
        </div>
        {yearNode && <div className="spca-ctrls">
          <button type="button" className="spca-btn gold" onClick={() => askTest(nodeName + " · " + year, nodeName, qsOf(yearNode.mocks.flatMap(m => m.ids)))}>
            Start year test (50 Qs) →
          </button>
        </div>}
      </header>
      {tabs}
      {!node && <div className="spca-searchbar"><input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder={mode === "exam" ? "Search exams…" : "Search topics…"} aria-label="Search" /></div>}
      {loading && <p className="spca-sub">Loading questions…</p>}
      {error && <p className="mp-err">{error}</p>}
      {yearNode ? (
        <div style={{ display: "grid", gap: 10 }}>
          {yearNode.mocks.map(m => (
            <div key={m.id} className="mmh-nav-card" role="button" tabIndex={0}
              onClick={() => askTest(m.title, nodeName, qsOf(m.ids))}
              onKeyDown={e => { if (e.key === "Enter") askTest(m.title, nodeName, qsOf(m.ids)); }}>
              <span className="mmh-ico-wrap mmh-ico-emerald"><BookOpen size={19} /></span>
              <span className="mmh-nc-body"><span className="mmh-nc-title"><span>{m.title}</span></span>
                <span className="mmh-nc-meta">{[m.exam, m.ids.length + " PYQs", Math.max(5, Math.round(m.ids.length * 0.72)) + " Min"].filter(Boolean).join(" · ")}</span></span>
              <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
            </div>
          ))}
        </div>
      ) : node ? (
        <div className="ga-hcards">
          {node.years.map(y => {
            const n = y.mocks.reduce((a, m) => a + m.ids.length, 0);
            return <Link key={y.year} href={base + "/" + mpSlug(node.name) + "/" + mpSlug(y.year) + boardLink(board)} className="mmh-nav-card">
              <span className="mmh-ico-wrap mmh-ico-amber"><CalendarDays size={19} /></span>
              <span className="mmh-nc-body"><span className="mmh-nc-title"><span>{y.year}</span></span>
                <span className="mmh-nc-meta">{y.mocks.length} mock sets · {n.toLocaleString()} PYQs</span></span>
              <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
            </Link>;
          })}
        </div>
      ) : (
        <div className="ga-hcards">
          {list.map(e => <Link key={e.name} href={base + "/" + mpSlug(e.name) + boardLink(board)} className="mmh-nav-card">
            <span className="mmh-ico-wrap mmh-ico-violet">{mode === "exam" ? <BookOpen size={19} /> : <Sparkles size={19} />}</span>
            <span className="mmh-nc-body"><span className="mmh-nc-title"><span>{e.name}</span><span className="mmh-nc-badge new">NEW</span></span>
              <span className="mmh-nc-meta">{e.years.length} years · {e.total.toLocaleString()} mock sets</span></span>
            <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
          </Link>)}
        </div>
      )}
      {pickerModal}
    </div>;
  }
}
