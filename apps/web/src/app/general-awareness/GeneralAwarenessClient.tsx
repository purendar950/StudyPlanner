"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ChevronRight, FlaskConical, Globe2, Landmark, Leaf, Palette, Scale, Search, Sprout, TrendingUp, Zap } from "lucide-react";
import "./general-awareness.css";

type Subject = { id: string; name: string; topics: number | null; tone: string; Icon: typeof Landmark };
type Question = { id: string; q: string; o: string[]; a: number; y?: number; e?: string[] };
type Topic = { id: string; title: string; group: string; questions: Question[] };
type SubjectData = { id: string; name: string; total_questions: number; topics: Topic[] };

const GROUPS: { title: string; cols: "five" | "four"; subjects: Subject[] }[] = [
  {
    title: "Social Science · 5 Subjects", cols: "five", subjects: [
      { id: "history", name: "History", topics: 44, tone: "rose", Icon: Landmark },
      { id: "culture", name: "Art and Culture", topics: 26, tone: "amber", Icon: Palette },
      { id: "polity", name: "Polity", topics: 44, tone: "blue", Icon: Scale },
      { id: "geography", name: "Geography", topics: 48, tone: "teal", Icon: Globe2 },
      { id: "economy", name: "Economics", topics: 23, tone: "gold", Icon: TrendingUp },
    ],
  },
  {
    title: "Science & Tech · 4 Subjects", cols: "four", subjects: [
      { id: "physics", name: "Physics", topics: 39, tone: "violet", Icon: Zap },
      { id: "chemistry", name: "Chemistry", topics: 33, tone: "pink", Icon: FlaskConical },
      { id: "biology", name: "Biology", topics: 31, tone: "green", Icon: Leaf },
      { id: "environment", name: "Environment", topics: 10, tone: "lime", Icon: Sprout },
    ],
  },
];

export function GeneralAwarenessClient() {
  const [subject, setSubject] = useState<SubjectData | null>(null);
  const [topic, setTopic] = useState<Topic | null>(null);
  const [qIdx, setQIdx] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const onPop = () => { if (topic) setTopic(null); else if (subject) setSubject(null); };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [topic, subject]);

  async function openSubject(id: string) {
    setLoading(true); setError(""); setQuery("");
    try {
      const res = await fetch("/general-awareness/" + id + ".json");
      if (!res.ok) throw new Error("Could not load questions.");
      setSubject(await res.json()); setTopic(null);
      window.history.pushState({ ga: id }, "", "/general-awareness?subject=" + id);
    } catch (e) { setError(e instanceof Error ? e.message : "Failed to load."); }
    finally { setLoading(false); }
  }
  function openTopic(t: Topic) { setTopic(t); setQIdx(0); setPicked(null); }
  function back() {
    if (topic) { setTopic(null); window.history.replaceState({ ga: subject?.id }, "", "/general-awareness?subject=" + subject?.id); }
    else { setSubject(null); window.history.replaceState({}, "", "/general-awareness"); }
  }
  const filtered = useMemo(() => {
    if (!subject || !query.trim()) return subject?.topics || [];
    const q = query.trim().toLowerCase();
    return subject.topics.filter(t => t.title.toLowerCase().includes(q) || t.group.toLowerCase().includes(q));
  }, [subject, query]);

  if (topic) {
    const qs = topic.questions; const q = qs[qIdx];
    return (
      <div className="ga-page">
        <button type="button" className="ga-back" onClick={back}><ArrowLeft size={16} /> {subject?.name}</button>
        <header className="ga-head">
          <h1>{topic.title}</h1>
          <p className="spca-sub">{topic.group} · {qs.length} questions · Question {qIdx + 1} of {qs.length}</p>
        </header>
        {q && (
          <div className="ga-tray ga-quiz">
            <div className="ga-qmeta">{q.y ? q.y : "PYQ"} {q.e?.length ? "· " + q.e[0] : ""}</div>
            <h2 className="ga-q">{q.q}</h2>
            <div className="ga-opts">
              {q.o.map((opt, i) => (
                <button key={i} type="button" className={"ga-opt" + (picked === null ? "" : i === q.a ? " ok" : picked === i ? " bad" : "")}
                  onClick={() => setPicked(i === picked ? null : i)}>
                  <b>{"ABCD"[i] || i + 1}</b><span>{opt}</span>
                </button>
              ))}
            </div>
            {picked !== null && <p className="ga-ans">Correct answer: <b>{"ABCD"[q.a] || q.a + 1}. {q.o[q.a]}</b></p>}
            <div className="ga-nav">
              <button type="button" className="ga-btn" disabled={qIdx === 0} onClick={() => { setQIdx(qIdx - 1); setPicked(null); }}>‹ Previous</button>
              <button type="button" className="ga-btn primary" disabled={qIdx >= qs.length - 1} onClick={() => { setQIdx(qIdx + 1); setPicked(null); }}>Next ›</button>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (subject) {
    return (
      <div className="ga-page">
        <button type="button" className="ga-back" onClick={back}><ArrowLeft size={16} /> All subjects</button>
        <header className="ga-head">
          <h1>{subject.name}</h1>
          <p className="spca-sub">{subject.topics.length} topics · {subject.total_questions.toLocaleString()} questions</p>
        </header>
        <div className="ga-search"><Search size={16} /><input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search topics…" aria-label="Search topics" /></div>
        {error && <p className="ga-err">{error}</p>}
        <div className="ga-topic-list">
          {filtered.map(t => (
            <button key={t.id} type="button" className="ga-topic" onClick={() => openTopic(t)}>
              <span><small>{t.group || "General Awareness"}</small><b>{t.title}</b></span>
              <span className="ga-topic-right">{t.questions.length} Qs <ChevronRight size={16} /></span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="ga-page">
      {loading && <p className="ga-loading">Loading questions…</p>}
      {error && <p className="ga-err">{error}</p>}
      {GROUPS.map((group, gi) => (
        <section className="ga-group" key={group.cols} aria-labelledby={"ga-" + group.cols}>
          <header className="ga-group-head">
            <h2 className="ga-group-title" id={"ga-" + group.cols}>{group.title}</h2>
            {gi === 0 && <span className="ga-dots" aria-hidden="true"><i className="on" /><i /></span>}
          </header>
          <div className={"ga-tray " + group.cols}>
            {group.subjects.map(({ id, name, topics, tone, Icon }) => (
              <button key={id} type="button" className="ga-subj" data-tone={tone}
                aria-label={name + (topics ? " — " + topics + " topics" : "")} onClick={() => openSubject(id)}>
                <span className="ga-subj-ico"><Icon size={34} strokeWidth={2} aria-hidden="true" /></span>
                <span className="ga-subj-name">{name}</span>
                {topics !== null && <span className="ga-subj-count">{topics} topics</span>}
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
