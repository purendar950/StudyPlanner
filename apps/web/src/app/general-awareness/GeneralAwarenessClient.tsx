"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { FlaskConical, Globe2, Landmark, Leaf, Palette, Scale, Sprout, TrendingUp, Zap } from "lucide-react";
import type { AssembledQuiz, QuizQuestion } from "@/lib/types";
import "@/components/current-affairs/monthly.css";
import "./general-awareness.css";

type Subject = { id: string; name: string; topics: number; tone: string; Icon: typeof Landmark };
type Question = { id: string; q: string; o: string[]; a: number; y?: number; e?: string[] };
type Topic = { id: string; title: string; group: string; questions: Question[] };
type SubjectData = { id: string; name: string; total_questions: number; topics: Topic[] };

const GROUPS: { title: string; cols: "five" | "four"; subjects: Subject[] }[] = [
  { title: "Social Science · 5 Subjects", cols: "five", subjects: [
    { id: "history", name: "History", topics: 44, tone: "rose", Icon: Landmark },
    { id: "culture", name: "Art and Culture", topics: 26, tone: "amber", Icon: Palette },
    { id: "polity", name: "Polity", topics: 44, tone: "blue", Icon: Scale },
    { id: "geography", name: "Geography", topics: 48, tone: "teal", Icon: Globe2 },
    { id: "economy", name: "Economics", topics: 23, tone: "gold", Icon: TrendingUp },
  ]},
  { title: "Science & Tech · 4 Subjects", cols: "four", subjects: [
    { id: "physics", name: "Physics", topics: 39, tone: "violet", Icon: Zap },
    { id: "chemistry", name: "Chemistry", topics: 33, tone: "pink", Icon: FlaskConical },
    { id: "biology", name: "Biology", topics: 31, tone: "green", Icon: Leaf },
    { id: "environment", name: "Environment", topics: 10, tone: "lime", Icon: Sprout },
  ]},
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
      id: "saved-custom",
      title,
      attemptsKey: "general-awareness",
      type: "free",
      duration_seconds: Math.max(5, Math.round(list.length * 0.72)) * 60,
      section_order: [section],
      qualifying_sections: [],
      optional_subject: "",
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
  function back() {
    setSubject(null);
    window.history.replaceState({}, "", "/general-awareness");
  }
  function launchTest(title: string, section: string, questions: Question[], limit?: number) {
    if (!questions.length) return;
    const picked = limit && questions.length > limit
      ? [...questions].sort(() => Math.random() - 0.5).slice(0, limit)
      : questions;
    const quiz = buildQuiz(title, section, subject?.name || "General Awareness", picked);
    sessionStorage.setItem("sp_saved_custom_quiz", JSON.stringify(quiz));
    router.push("/test?id=saved-custom&run=practice_notimer&interface=tcs");
  }
  const filtered = useMemo(() => {
    if (!subject) return [];
    const q = query.trim().toLowerCase();
    return q ? subject.topics.filter(t => t.title.toLowerCase().includes(q) || t.group.toLowerCase().includes(q)) : subject.topics;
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
            <h1>{subject.name} PYQs</h1>
            <p className="spca-sub">{subject.topics.length} topics · {subject.total_questions.toLocaleString()} questions</p>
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
        <section className="ga-topics">
          {filtered.map(t => (
            <div className="ga-topic" key={t.id}>
              <span><small>{t.group || subject.name}</small><b>{t.title}</b></span>
              <span className="ga-topic-right">
                {t.questions.length} Qs
                <button type="button" className="spca-btn" onClick={() => launchTest(t.title, t.title, t.questions)}>Start test →</button>
              </span>
            </div>
          ))}
        </section>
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
      <div className="ga-groups">
        {GROUPS.map(g => (
          <section key={g.cols}>
            <h2 className="ga-group-title">{g.title}</h2>
            <div className={"ga-subjects " + g.cols}>
              {g.subjects.map(({ id, name, topics, tone, Icon }) => (
                <button key={id} type="button" className="ga-subj" data-tone={tone}
                  aria-label={name + " — " + topics + " topics"} onClick={() => openSubject(id)}>
                  <span className="ga-subj-ico"><Icon size={28} strokeWidth={2} aria-hidden="true" /></span>
                  <span className="ga-subj-name">{name}</span>
                  <span className="ga-subj-count">{topics} topics</span>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
