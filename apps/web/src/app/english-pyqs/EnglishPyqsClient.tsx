"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BookOpen, ChevronRight, FileText, PenLine, Sparkles } from "lucide-react";
import type { AssembledQuiz, QuizQuestion } from "@/lib/types";
import "@/components/current-affairs/monthly.css";
import "./english-pyqs.css";

type Q = { id: string; q: string; o: string[]; a: number; s?: string; e?: string; y?: string; passage?: string };
type Sub = { id: string; title: string; questions: Q[]; parts?: { id: string; title: string; questions: Q[] }[] };
type Category = { id: string; name: string; subs: Sub[] };
type Manifest = { total: number; categories: { id: string; name: string; subtitle: string; count: number; subs: { id: string; title: string; count: number }[] }[] };

export function epSlug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

const ICONS: Record<string, typeof BookOpen> = { vocabulary: BookOpen, grammar: PenLine, comprehension: FileText };
const TONES: Record<string, string> = { vocabulary: "violet", grammar: "blue", comprehension: "emerald" };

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

export function EnglishPyqsClient({ category, subcategory }: { category?: string; subcategory?: string } = {}) {
  const router = useRouter();
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [data, setData] = useState<Category | null>(null);
  const [loading, setLoading] = useState(Boolean(category));
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [chapter, setChapter] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/english-pyqs/manifest.json").then(r => r.json()).then(d => { if (active) setManifest(d); }).catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    if (!category) { setData(null); setLoading(false); return; }
    setLoading(true); setError(""); setQuery(""); setChapter(null);
    fetch("/english-pyqs/" + category + ".json")
      .then(r => { if (!r.ok) throw new Error("Could not load questions."); return r.json(); })
      .then(d => { if (active) setData(d); })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : "Failed to load."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [category]);

  function launchTest(title: string, section: string, questions: Q[]) {
    if (!questions.length) return;
    const picked = questions.length > 50 ? [...questions].sort(() => Math.random() - 0.5).slice(0, 50) : questions;
    sessionStorage.setItem("sp_saved_custom_quiz", JSON.stringify(buildQuiz(title, section, picked)));
    router.push("/test?id=saved-custom&run=practice_notimer&interface=tcs");
  }

  if (category && data) {
    const sub = subcategory ? data.subs.find(s => s.id === subcategory) : null;
    const questions = sub ? (sub.parts || []).flatMap(p => p.questions).concat(sub.questions || []) : [];
    const shown = query.trim() ? questions.filter(q => q.q.toLowerCase().includes(query.trim().toLowerCase())) : questions;
    return (
      <div className="spca">
        <nav className="spca-crumb">
          <Link href="/english-pyqs" className="spca-linkbtn">English PYQs</Link> ›{" "}
          {sub ? <><Link href={"/english-pyqs/" + data.id} className="spca-linkbtn">{data.name}</Link> › <b>{sub.title}</b></> : <b>{data.name}</b>}
        </nav>
        <header className="spca-head">
          <div>
            <h1>{sub ? sub.title : data.name}</h1>
            <p className="spca-sub">{(sub ? questions.length : data.subs.reduce((n, s) => n + s.questions.length + (s.parts || []).reduce((m, p) => m + p.questions.length, 0), 0)).toLocaleString()} PYQs</p>
          </div>
          {questions.length > 0 && <div className="spca-ctrls">
            <button type="button" className="spca-btn gold" onClick={() => launchTest((sub ? sub.title : data.name) + " · Practice", sub ? sub.title : data.name, questions)}>
              Start test (50 Qs) →
            </button>
          </div>}
        </header>
        {sub ? (chapter && sub.parts?.length ? (() => {
          const part = sub.parts.find(p => p.id === chapter) || sub.parts[0];
          const list = query.trim() ? part.questions.filter(q => q.q.toLowerCase().includes(query.trim().toLowerCase())) : part.questions;
          return <>
            <button type="button" className="spca-linkbtn" style={{ marginBottom: 10 }} onClick={() => setChapter(null)}>← {sub.title} chapters</button>
            <div className="spca-searchbar"><input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search questions…" aria-label="Search questions" /></div>
            <div style={{ display: "grid", gap: 10 }}>
              {list.slice(0, 100).map((q, i) => (
                <div className="spca-mcard" key={q.id + i}>
                  {q.passage && <div className="ep-passage">{q.passage}</div>}
                  <div className="ep-q"><b>{i + 1}.</b> {q.q}</div>
                  <div className="ep-meta" style={{ marginTop: 6 }}>{q.o.map((o, k) => <div key={k}>{"ABCD"[k] || k + 1}. {o}</div>)}</div>
                  <div className="ep-sol">Answer: <b>{"ABCD"[q.a] || q.a + 1}. {q.o[q.a]}</b>{q.s ? " — " + q.s : ""}</div>
                </div>
              ))}
              {list.length > 100 && <p className="spca-sub">Showing first 100 of {list.length} questions. Use Start test for the full chapter.</p>}
            </div>
          </>;
        })() : sub.parts?.length ? (
          <div className="ga-hcards">
            {sub.parts.map(p => (
              <button key={p.id} type="button" className="mmh-nav-card" onClick={() => { setChapter(p.id); setQuery(""); }}>
                <span className="mmh-ico-wrap mmh-ico-blue"><BookOpen size={19} /></span>
                <span className="mmh-nc-body"><span className="mmh-nc-title"><span>{p.title}</span></span>
                  <span className="mmh-nc-meta">{p.questions.length} PYQs</span></span>
                <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
              </button>
            ))}
          </div>
        ) : (
          <>
            <div className="spca-searchbar"><input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search questions…" aria-label="Search questions" /></div>
            <div className="ga-topic-actions" style={{ marginTop: 0 }}>
              <button type="button" className="spca-btn" onClick={() => launchTest(sub.title + " · First 10", sub.title, questions.slice(0, 10))}>Practice 10 Qs</button>
            </div>
            <div style={{ display: "grid", gap: 10, marginTop: 12 }}>
              {shown.slice(0, 100).map((q, i) => (
                <div className="spca-mcard" key={q.id + i}>
                  {q.passage && <div className="ep-passage">{q.passage}</div>}
                  <div className="ep-q"><b>{i + 1}.</b> {q.q}</div>
                  <div className="ep-meta" style={{ marginTop: 6 }}>{q.o.map((o, k) => <div key={k}>{"ABCD"[k] || k + 1}. {o}</div>)}</div>
                  <div className="ep-sol">Answer: <b>{"ABCD"[q.a] || q.a + 1}. {q.o[q.a]}</b>{q.s ? " — " + q.s : ""}</div>
                </div>
              ))}
              {shown.length > 100 && <p className="spca-sub">Showing first 100 of {shown.length} matching questions. Use Start test for the full bank.</p>}
            </div>
          </>
        )
        ) : (
          <div className="ga-hcards">
            {data.subs.map(s => (
              <Link key={s.id} href={"/english-pyqs/" + data.id + "/" + s.id} className="mmh-nav-card">
                <span className="mmh-ico-wrap mmh-ico-violet"><BookOpen size={19} /></span>
                <span className="mmh-nc-body">
                  <span className="mmh-nc-title"><span>{s.title}</span></span>
                  <span className="mmh-nc-meta">{s.questions.length + (s.parts || []).reduce((m, p) => m + p.questions.length, 0)} PYQs</span>
                </span>
                <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
              </Link>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="spca">
      <nav className="spca-crumb"><b>English PYQs Question Bank</b></nav>
      <header className="spca-head">
        <div>
          <h1>English PYQs Question Bank</h1>
          <p className="spca-sub">{(manifest?.total || 0).toLocaleString()} PYQs · Vocabulary · Grammar · Comprehension · With answers & solutions</p>
        </div>
      </header>
      {loading && <p className="spca-sub">Loading questions…</p>}
      {error && <p className="ep-err">{error}</p>}
      <div className="ga-hcards">
        {(manifest?.categories || [
          { id: "vocabulary", name: "Vocabulary", subtitle: "OWS, idioms & more", count: 54634, subs: [] },
          { id: "grammar", name: "Grammar", subtitle: "Rules & PYQs", count: 18705, subs: [] },
          { id: "comprehension", name: "Comprehension", subtitle: "RC, cloze, PJ", count: 14857, subs: [] },
        ]).map(c => {
          const Icon = ICONS[c.id] || BookOpen;
          return <Link key={c.id} href={"/english-pyqs/" + c.id} className="mmh-nav-card">
            <span className={"mmh-ico-wrap mmh-ico-" + (TONES[c.id] || "violet")}><Icon size={20} /></span>
            <span className="mmh-nc-body">
              <span className="mmh-nc-title"><span>{c.name.toUpperCase()}</span><span className="mmh-nc-badge new">NEW</span></span>
              <span className="mmh-nc-meta">{c.subtitle} · {c.count.toLocaleString()} PYQs</span>
            </span>
            <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
          </Link>;
        })}
      </div>
    </div>
  );
}
