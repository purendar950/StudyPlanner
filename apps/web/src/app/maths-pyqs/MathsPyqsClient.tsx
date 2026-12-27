"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BookOpen, CalendarDays, ChevronRight, Layers, Sparkles } from "lucide-react";
import type { AssembledQuiz, QuizQuestion } from "@/lib/types";
import "@/components/current-affairs/monthly.css";
import "./maths-pyqs.css";

type Q = { id: string; q: string; o: string[]; a: number; s?: string; e?: string; y?: string; chap?: string; topic?: string };
type Mock = { id: string; title: string; ids: string[] };
type ExamNode = { name: string; total: number; years: { year: string; mocks: Mock[] }[] };
type TopicGroup = { name: string; year: string; ids: string[] };
type BoardData = { examTree: ExamNode[]; exam: TopicGroup[]; topic: TopicGroup[]; questions: Record<string, Q> };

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

export function MathsPyqsClient({ mode, examName, year }: { mode?: "exam" | "topic"; examName?: string; year?: string } = {}) {
  const router = useRouter();
  const [board, setBoard] = useState<"ssc" | "railway">("ssc");
  const [data, setData] = useState<Record<string, BoardData>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    const b = new URLSearchParams(window.location.search).get("board");
    if (b === "railway") setBoard("railway");
  }, []);

  function switchBoard(b: "ssc" | "railway") {
    setBoard(b); setOpen(null);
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

  function launchTest(title: string, section: string, questions: Q[], limit = 50) {
    if (!questions.length) return;
    const picked = questions.length > limit ? [...questions].sort(() => Math.random() - 0.5).slice(0, limit) : questions;
    sessionStorage.setItem("sp_saved_custom_quiz", JSON.stringify(buildQuiz(title, section, picked)));
    router.push("/test?id=saved-custom&run=practice_notimer&interface=tcs");
  }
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
    {mode === "exam" ? (
      examName ? <>
        <Link href={"/maths-pyqs/exam" + boardLink(board)} className="spca-linkbtn">Exam &amp; Year-wise</Link> ›{" "}
        {year ? <><Link href={"/maths-pyqs/exam/" + mpSlug(examName) + boardLink(board)} className="spca-linkbtn">{examName}</Link> › <b>{year}</b></> : <b>{examName}</b>}
      </> : <b>Exam &amp; Year-wise</b>
    ) : <b>Topic &amp; Year-wise</b>}
  </nav>;

  if (mode === "exam") {
    const exams = (bd?.examTree || []).filter(e => !query.trim() || e.name.toLowerCase().includes(query.trim().toLowerCase()));
    const examNode = examName ? bd?.examTree.find(e => mpSlug(e.name) === mpSlug(examName)) : null;
    const yearNode = examNode && year ? examNode.years.find(y => mpSlug(y.year) === mpSlug(year)) : null;
    const qList = (s: string) => <div style={{ margin: "10px 0 4px" }}>
      {qsOf(s.split(",")).slice(0, 50).map((q, i) => <div className="mp-q" key={q.id + i}>
        <div className="mp-qmeta">{[q.e, q.y, q.chap, q.topic].filter(Boolean).join(" · ")}</div>
        <div className="mp-qtext"><b>{i + 1}.</b> {q.q}</div>
        <div className="mp-opts">{q.o.map((o, k) => <div key={k}>{"ABCD"[k] || k + 1}. {o}</div>)}</div>
        <div className="mp-sol">Answer: <b>{"ABCD"[q.a] || q.a + 1}. {q.o[q.a]}</b>{q.s ? " — " + q.s : ""}</div>
      </div>)}
    </div>;
    return <div className="spca">
      {crumb}
      <header className="spca-head">
        <div>
          <h1>{yearNode ? year : examNode ? examName : "Exam & Year-wise"}</h1>
          <p className="spca-sub">{yearNode ? `${yearNode.mocks.length} mocks · ${yearNode.mocks.reduce((n, m) => n + m.ids.length, 0).toLocaleString()} PYQs`
            : examNode ? `${examNode.years.length} years · ${examNode.total.toLocaleString()} mocks`
            : `${bd?.examTree.length || 0} exams · ${bd?.examTree.reduce((n, e) => n + e.total, 0).toLocaleString()} mocks`}</p>
        </div>
        {yearNode && <div className="spca-ctrls">
          <button type="button" className="spca-btn gold" onClick={() => launchTest(examName + " · " + year, examName || "Maths", qsOf(yearNode.mocks.flatMap(m => m.ids)))}>
            Start year test (50 Qs) →
          </button>
        </div>}
      </header>
      {tabs}
      {!examNode && <div className="spca-searchbar"><input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search exams…" aria-label="Search exams" /></div>}
      {loading && <p className="spca-sub">Loading questions…</p>}
      {error && <p className="mp-err">{error}</p>}
      {yearNode ? (
        <div style={{ display: "grid", gap: 10 }}>
          {yearNode.mocks.map(m => {
            const key = m.id; const isOpen = open === key;
            return <div key={key}>
              <div className="mmh-nav-card" style={{ cursor: "pointer" }} onClick={() => setOpen(isOpen ? null : key)}>
                <span className="mmh-ico-wrap mmh-ico-emerald"><BookOpen size={19} /></span>
                <span className="mmh-nc-body"><span className="mmh-nc-title"><span>{m.title}</span></span>
                  <span className="mmh-nc-meta">{m.ids.length} PYQs</span></span>
                <button type="button" className="spca-btn" onClick={e => { e.stopPropagation(); launchTest(m.title, examName || "Maths", qsOf(m.ids)); }}>Start test →</button>
                <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
              </div>
              {isOpen && qList(m.ids.join(","))}
            </div>;
          })}
        </div>
      ) : examNode ? (
        <div className="ga-hcards">
          {examNode.years.map(y => {
            const n = y.mocks.reduce((a, m) => a + m.ids.length, 0);
            return <Link key={y.year} href={"/maths-pyqs/exam/" + mpSlug(examNode.name) + "/" + mpSlug(y.year) + boardLink(board)} className="mmh-nav-card">
              <span className="mmh-ico-wrap mmh-ico-amber"><CalendarDays size={19} /></span>
              <span className="mmh-nc-body"><span className="mmh-nc-title"><span>{y.year}</span></span>
                <span className="mmh-nc-meta">{y.mocks.length} mocks · {n.toLocaleString()} PYQs</span></span>
              <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
            </Link>;
          })}
        </div>
      ) : (
        <div className="ga-hcards">
          {exams.map(e => <Link key={e.name} href={"/maths-pyqs/exam/" + mpSlug(e.name) + boardLink(board)} className="mmh-nav-card">
            <span className="mmh-ico-wrap mmh-ico-violet"><BookOpen size={19} /></span>
            <span className="mmh-nc-body"><span className="mmh-nc-title"><span>{e.name}</span><span className="mmh-nc-badge new">NEW</span></span>
              <span className="mmh-nc-meta">{e.years.length} years · {e.total.toLocaleString()} mocks</span></span>
            <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
          </Link>)}
        </div>
      )}
    </div>;
  }

  const groups = useMemo(() => {
    const list = bd?.topic || [];
    const q = query.trim().toLowerCase();
    const filtered = q ? list.filter(g => g.name.toLowerCase().includes(q) || g.year.toLowerCase().includes(q)) : list;
    return filtered.map(g => ({ name: g.name, year: g.year, questions: qsOf(g.ids) }));
  }, [bd, query, board]);
  const allQs = groups.flatMap(g => g.questions);
  return <div className="spca">
    {crumb}
    <header className="spca-head">
      <div><h1>Topic &amp; Year-wise</h1>
        <p className="spca-sub">{bd?.topic?.reduce((n, g) => n + g.ids.length, 0).toLocaleString()} PYQs · {groups.length} groups</p></div>
      {allQs.length > 0 && <div className="spca-ctrls">
        <button type="button" className="spca-btn gold" onClick={() => launchTest("Maths PYQs · Mixed 25", "Mixed PYQs", allQs, 25)}>Mixed 25 Qs →</button>
      </div>}
    </header>
    {tabs}
    {loading && <p className="spca-sub">Loading questions…</p>}
    {error && <p className="mp-err">{error}</p>}
    <div className="spca-searchbar"><input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search topic or year…" aria-label="Search groups" /></div>
    <div style={{ display: "grid", gap: 10 }}>
      {groups.map(g => {
        const key = board + ":" + g.name + ":" + g.year; const isOpen = open === key;
        return <div key={key}>
          <div className="mmh-nav-card" style={{ cursor: "pointer" }} onClick={() => setOpen(isOpen ? null : key)}>
            <span className="mmh-ico-wrap mmh-ico-emerald"><Sparkles size={19} /></span>
            <span className="mmh-nc-body"><span className="mmh-nc-title"><span>{g.name}</span></span>
              <span className="mmh-nc-meta">{g.year} · {g.questions.length.toLocaleString()} PYQs</span></span>
            <button type="button" className="spca-btn" onClick={e => { e.stopPropagation(); launchTest(g.name + " · " + g.year, g.name, g.questions); }}>Start test →</button>
            <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
          </div>
          {isOpen && <div style={{ margin: "10px 0 4px" }}>
            {g.questions.slice(0, 50).map((q, i) => <div className="mp-q" key={q.id + i}>
              <div className="mp-qmeta">{[q.e, q.y, q.chap, q.topic].filter(Boolean).join(" · ")}</div>
              <div className="mp-qtext"><b>{i + 1}.</b> {q.q}</div>
              <div className="mp-opts">{q.o.map((o, k) => <div key={k}>{"ABCD"[k] || k + 1}. {o}</div>)}</div>
              <div className="mp-sol">Answer: <b>{"ABCD"[q.a] || q.a + 1}. {q.o[q.a]}</b>{q.s ? " — " + q.s : ""}</div>
            </div>)}
            {g.questions.length > 50 && <p className="spca-sub">Showing first 50 of {g.questions.length}. Use Start test for the full group.</p>}
          </div>}
        </div>;
      })}
    </div>
  </div>;
}
