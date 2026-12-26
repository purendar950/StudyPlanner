"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ChevronRight } from "lucide-react";
import type { AssembledQuiz, QuizQuestion } from "@/lib/types";
import "@/components/current-affairs/monthly.css";
import "./english-pyqs.css";

type Q = { id: string; q: string; o: string[]; a: number; s?: string; e?: string; y?: string; passage?: string };
type Sub = { id: string; title: string; questions: Q[]; parts?: { id: string; title: string; questions: Q[] }[] };
type Category = { id: string; name: string; subs: Sub[] };

// The question bank uses paired asterisks for the word under examination.
function withEmphasis(text: string) {
  return text.split(/(\*\*[^*]+?\*\*)/g).map((piece, index) =>
    index % 2 ? <strong key={index}>{piece.slice(2, -2)}</strong> : piece
  );
}

function buildQuiz(title: string, section: string, questions: Q[]): AssembledQuiz {
  const list: QuizQuestion[] = questions.map((q, idx) => ({
    id: `ep_${idx + 1}`,
    quid: q.id,
    subject: "English PYQs",
    topic: section,
    question: { en: q.passage ? q.passage + "\n\n" + q.q : q.q, hi: "" },
    option_1: { en: q.o[0] || "", hi: "" },
    option_2: { en: q.o[1] || "", hi: "" },
    option_3: { en: q.o[2] || "", hi: "" },
    option_4: { en: q.o[3] || "", hi: "" },
    answer: String(q.a + 1),
    solution_text: { en: [q.y, q.e, q.s].filter(Boolean).join(" · "), hi: "" },
    correct_score: 2,
    negative_score: 0.5,
  }));
  return {
    meta: {
      id: "saved-custom", title, attemptsKey: "english-pyqs", type: "free",
      duration_seconds: Math.max(5, Math.round(list.length * 0.72)) * 60,
      section_order: [section], qualifying_sections: [], optional_subject: "",
    },
    sections: { [section]: list },
  };
}

export function EnglishPyqsClient({ category, subcategory }: { category: string; subcategory: string }) {
  const router = useRouter();
  const [data, setData] = useState<Category | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [chapter, setChapter] = useState<string | null>(null);
  const lastChapter = useRef<string | null>(null);

  // A long chapter grid can leave the reader several screens down after a selection.
  useEffect(() => {
    const target = chapter ? document.getElementById("ep-chapter-back")
      : lastChapter.current ? document.getElementById("ep-chapter-" + lastChapter.current) : null;
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: chapter ? "start" : "center" });
    }
    lastChapter.current = chapter;
  }, [chapter]);

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    fetch("/english-pyqs/" + category + ".json", { signal: controller.signal })
      .then(r => { if (!r.ok) throw new Error("Could not load questions."); return r.json(); })
      .then(d => { if (!controller.signal.aborted) setData(d); })
      .catch(() => { if (!controller.signal.aborted) setError("Could not load questions."); });
    return () => controller.abort();
  }, [category]);

  function launchTest(title: string, section: string, questions: Q[]) {
    if (!questions.length) return;
    const picked = questions.length > 50 ? [...questions].sort(() => Math.random() - 0.5).slice(0, 50) : questions;
    sessionStorage.setItem("sp_saved_custom_quiz", JSON.stringify(buildQuiz(title, section, picked)));
    router.push("/test?id=saved-custom&run=practice_notimer&interface=tcs");
  }

  const sub = data?.subs.find(s => s.id === subcategory);
  if (error || !data || !sub) {
    const message = error || (data && !sub ? "Topic not found." : "");
    return (
      <div className="spca ep-bank">
        <Link href="/english-pyqs" className="spca-linkbtn">← English PYQs</Link>
        {message ? <p className="ep-err" role="alert">{message}</p> : <p className="spca-sub" role="status">Loading questions…</p>}
      </div>
    );
  }

  const part = sub.parts?.find(p => p.id === chapter);
  const questions = sub.parts?.length
    ? sub.parts.flatMap(p => p.questions).concat(sub.questions)
    : sub.questions;
  const term = query.trim().toLowerCase();
  const list = part?.questions ?? questions;
  const shown = term ? list.filter(q => q.q.toLowerCase().includes(term)) : list;
  return (
    <div className="spca ep-bank">
      {part ? (
        <button id="ep-chapter-back" type="button" className="spca-linkbtn ep-back"
          onClick={() => { setChapter(null); setQuery(""); }}>
          <ArrowLeft size={16} aria-hidden="true" /> {sub.title} chapters
        </button>
      ) : <nav className="spca-crumb" aria-label="Breadcrumb">
        <Link href="/english-pyqs" className="spca-linkbtn">English PYQs</Link> ›
        <Link href={"/english-pyqs/" + data.id} className="spca-linkbtn">{data.name}</Link> ›
        <b aria-current="page">{sub.title}</b>
      </nav>}
      <header className="spca-head">
        <div>
          <h1>{part?.title ?? sub.title}</h1>
          <p className="spca-sub">{list.length.toLocaleString("en-IN")} PYQs</p>
        </div>
        {questions.length > 0 && <div className="spca-ctrls">
          <button type="button" className="spca-btn gold" onClick={() => launchTest(sub.title + " · Practice", sub.title, questions)}>
            {part ? "Start topic test" : "Start test"} ({Math.min(50, questions.length)} Qs) →
          </button>
        </div>}
      </header>
      {!part && sub.parts?.length ? (
        <>
          <h2 className="mmh-rc-hdr ep-list-title" id="ep-chapters">Chapters ({sub.parts.length})</h2>
          <div className="mmh-nav-list ep-topics" role="group" aria-labelledby="ep-chapters">
            {sub.parts.map((p, i) => (
              <button key={p.id} id={"ep-chapter-" + p.id} type="button" className="mmh-nav-card" onClick={() => { setChapter(p.id); setQuery(""); }}>
                <span className="mmh-ico-wrap mmh-ico-blue ep-index">{i + 1}</span>
                <span className="mmh-nc-body">
                  <span className="mmh-nc-title">{p.title}</span>
                  <span className="mmh-nc-meta">{p.questions.length.toLocaleString("en-IN")} PYQs</span>
                </span>
                <ChevronRight className="mmh-nc-chev" size={18} aria-hidden="true" />
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="spca-searchbar"><input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search questions…" aria-label="Search questions" /></div>
          {!part && <button type="button" className="spca-btn" onClick={() => launchTest(sub.title + " · First 10", sub.title, questions.slice(0, 10))}>Practice 10 Qs</button>}
          <div className="ep-questions">
            {shown.slice(0, 100).map((q, i) => (
              <div className="spca-mcard" key={q.id + i}>
                {q.passage && <div className="ep-passage">{q.passage}</div>}
                <div className="ep-q"><b>{i + 1}.</b> {withEmphasis(q.q)}</div>
                <div className="ep-meta" style={{ marginTop: 6 }}>{q.o.map((o, k) => <div key={k}>{"ABCD"[k] || k + 1}. {o}</div>)}</div>
                <div className="ep-sol">Answer: <b>{"ABCD"[q.a] || q.a + 1}. {q.o[q.a]}</b>{q.s && <> — {withEmphasis(q.s)}</>}</div>
              </div>
            ))}
            {!shown.length && <p className="spca-sub">No questions found.</p>}
            {shown.length > 100 && <p className="spca-sub">Showing the first 100 of {shown.length.toLocaleString("en-IN")} questions. Search to narrow the list.</p>}
          </div>
        </>
      )}
    </div>
  );
}
