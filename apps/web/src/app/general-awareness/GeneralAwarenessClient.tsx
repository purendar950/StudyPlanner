"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { BookOpen, ChevronRight, FlaskConical, Globe2, Landmark, Leaf, Palette, Scale, Sprout, TrendingUp, Zap } from "lucide-react";
import type { AssembledQuiz, QuizQuestion } from "@/lib/types";
import "@/components/current-affairs/monthly.css";
import "./general-awareness.css";

type Subject = { id: string; name: string; topics: number; questions: number; ico: string; Icon: typeof Landmark };
type Question = { id: string; q: string; o: string[]; a: number; y?: number; e?: string[] };
type Topic = { id: string; title: string; group: string; questions: Question[] };
type SubjectData = { id: string; name: string; total_questions: number; topics: Topic[] };

const SUBJECTS: Subject[] = [
  { id: "history", name: "History", topics: 44, questions: 13139, ico: "amber", Icon: Landmark },
  { id: "culture", name: "Art and Culture", topics: 26, questions: 8127, ico: "violet", Icon: Palette },
  { id: "polity", name: "Polity", topics: 44, questions: 11337, ico: "blue", Icon: Scale },
  { id: "geography", name: "Geography", topics: 48, questions: 12499, ico: "teal", Icon: Globe2 },
  { id: "economy", name: "Economics", topics: 23, questions: 6480, ico: "emerald", Icon: TrendingUp },
  { id: "physics", name: "Physics", topics: 39, questions: 8764, ico: "violet", Icon: Zap },
  { id: "chemistry", name: "Chemistry", topics: 33, questions: 6729, ico: "amber", Icon: FlaskConical },
  { id: "biology", name: "Biology", topics: 31, questions: 7855, ico: "emerald", Icon: Leaf },
  { id: "environment", name: "Environment", topics: 10, questions: 2773, ico: "teal", Icon: Sprout },
];

function buildQuiz(title: string, section: string, subject: string, questions: Question[]): AssembledQuiz {
  const list: QuizQuestion[] = questions.map((q, idx) => ({
    id: `ga_${idx + 1}`,
    quid: q.id,
    subject,
    topic: section,
    question: { en: q.q, hi: q.q },
    option_1: { en: q.o[0] || "", hi: q.o[0] || "" },
    option_2: { en: q.o[1] || "", hi: q.o[1] || "" },
    option_3: { en: q.o[2] || "", hi: q.o[2] || "" },
    option_4: { en: q.o[3] || "", hi: q.o[3] || "" },
    answer: String(q.a + 1),
    solution_text: { en: [q.y, ...(q.e || [])].filter(Boolean).join(" · "), hi: "" },
    correct_score: 2,
    negative_score: 0.5,
  }));
  return {
    meta: {
      id: "saved-custom", title, attemptsKey: "general-awareness", type: "free",
      duration_seconds: Math.max(5, Math.round(list.length * 0.72)) * 60,
      section_order: [section], qualifying_sections: [], optional_subject: "",
    },
    sections: { [section]: list },
  };
}

export function GeneralAwarenessClient() {
  const router = useRouter();
  const [subject, setSubject] = useState<SubjectData | null>(null);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const onPop = () => { if (subject) setSubject(null); };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [subject]);

  async function openSubject(id: string) {
    setLoading(true); setError(""); setQuery("");
    try {
      const res = await fetch("/general-awareness/" + id + ".json");
      if (!res.ok) throw new Error("Could not load questions.");
      setSubject(await res.json());
      window.history.pushState({ ga: id }, "", "/general-awareness?subject=" + id);
    } catch (e) { setError(e instanceof Error ? e.message : "Failed to load."); }
    finally { setLoading(false); }
  }
  function back() { setSubject(null); window.history.replaceState({}, "", "/general-awareness"); }
  function launchTest(title: string, section: string, questions: Question[], limit?: number) {
    if (!questions.length) return;
    const picked = limit && questions.length > limit
      ? [...questions].sort(() => Math.random() - 0.5).slice(0, limit) : questions;
    sessionStorage.setItem("sp_saved_custom_quiz", JSON.stringify(buildQuiz(title, section, subject?.name || "General Awareness", picked)));
    router.push("/test?id=saved-custom&run=practice_notimer&interface=tcs");
  }
  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (subject?.topics || []).filter(t => !q || t.title.toLowerCase().includes(q) || t.group.toLowerCase().includes(q));
    const map = new Map<string, Topic[]>();
    for (const t of list) {
      const key = t.group || "General Awareness";
      map.set(key, [...(map.get(key) || []), t]);
    }
    return Array.from(map.entries());
  }, [subject, query]);

  if (subject) {
    const allQuestions = subject.topics.flatMap(t => t.questions);
    return (
      <div className="spca">
        <nav className="spca-crumb">
          <button type="button" className="spca-linkbtn" onClick={back}>General Awareness</button> › <b>{subject.name}</b>
        </nav>
        <header className="spca-head">
          <div>
            <h1>{subject.name}</h1>
            <p className="spca-sub">{subject.topics.length} topics · {subject.total_questions.toLocaleString()} PYQs</p>
          </div>
          <div className="spca-ctrls">
            <button type="button" className="spca-btn gold" onClick={() => launchTest(subject.name + " · Mixed 25 PYQs", subject.name, allQuestions, 25)}>
              Mixed 25 Qs →
            </button>
          </div>
        </header>
        <div className="spca-searchbar">
          <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search topics…" aria-label="Search topics" />
        </div>
        {error && <p className="ga-err">{error}</p>}
        {grouped.map(([group, topics]) => (
          <section className="ga-group-sec" key={group}>
            <div className="mmh-rc-hdr">{group} · {topics.length} {topics.length === 1 ? "TOPIC" : "TOPICS"}</div>
            <div className="ga-hcards">
              {topics.map(t => (
                <button key={t.id} type="button" className="mmh-nav-card" onClick={() => launchTest(t.title, t.title, t.questions)}>
                  <span className="mmh-ico-wrap mmh-ico-emerald"><BookOpen size={19} /></span>
                  <span className="mmh-nc-body">
                    <span className="mmh-nc-title"><span>{t.title}</span></span>
                    <span className="mmh-nc-meta">{t.questions.length} PYQs · Start quiz</span>
                  </span>
                  <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    );
  }

  return (
    <div className="spca">
      <nav className="spca-crumb"><b>General Awareness</b></nav>
      <header className="spca-head">
        <div>
          <h1>General Awareness</h1>
          <p className="spca-sub">9 subjects · 298 topics · 77,703 PYQ MCQs · Topic-wise tests in the StudyPlanner test engine</p>
        </div>
      </header>
      {loading && <p className="spca-sub">Loading questions…</p>}
      {error && <p className="ga-err">{error}</p>}
      <div className="ga-hcards">
        {SUBJECTS.map(({ id, name, topics, questions, ico, Icon }) => (
          <button key={id} type="button" className="mmh-nav-card" onClick={() => openSubject(id)}>
            <span className={"mmh-ico-wrap mmh-ico-" + ico}><Icon size={20} /></span>
            <span className="mmh-nc-body">
              <span className="mmh-nc-title"><span>{name.toUpperCase()}</span><span className="mmh-nc-badge new">NEW</span></span>
              <span className="mmh-nc-meta">{topics} topics · {questions.toLocaleString()} PYQs</span>
            </span>
            <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
          </button>
        ))}
      </div>
    </div>
  );
}
