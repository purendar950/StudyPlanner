"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BookOpen, ChevronRight, FlaskConical, Globe2, Landmark, Leaf, Palette, Scale, Sprout, TrendingUp, Zap } from "lucide-react";
import type { AssembledQuiz, QuizQuestion } from "@/lib/types";
import "@/components/current-affairs/monthly.css";
import "./general-awareness.css";

export type Question = { id: string; q: string; o: string[]; a: number; y?: number; e?: string[] };
export type Topic = { id: string; title: string; group: string; questions: Question[] };
export type SubjectData = { id: string; name: string; total_questions: number; topics: Topic[] };

export function gaSlug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export const SUBJECTS: { id: string; name: string; topics: number; questions: number; ico: string; Icon: typeof Landmark }[] = [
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

export function GeneralAwarenessClient({ subjectKey, groupSlug }: { subjectKey?: string; groupSlug?: string } = {}) {
  const router = useRouter();
  const [subject, setSubject] = useState<SubjectData | null>(null);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(Boolean(subjectKey));
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    if (!subjectKey) { setSubject(null); setLoading(false); return; }
    setLoading(true); setError(""); setQuery("");
    fetch("/general-awareness-data/" + subjectKey + ".json")
      .then(res => { if (!res.ok) throw new Error("Could not load questions."); return res.json(); })
      .then(data => { if (active) setSubject(data as SubjectData); })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : "Failed to load."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [subjectKey]);

  const groupTitle = useMemo(() => {
    if (!groupSlug) return "";
    return (subject?.topics || []).find(t => gaSlug(t.group) === groupSlug)?.group || "";
  }, [subject, groupSlug]);

  function launchTest(title: string, section: string, questions: Question[], limit?: number) {
    if (!questions.length) return;
    const picked = limit && questions.length > limit
      ? [...questions].sort(() => Math.random() - 0.5).slice(0, limit) : questions;
    sessionStorage.setItem("sp_saved_custom_quiz", JSON.stringify(buildQuiz(title, section, subject?.name || "General Awareness", picked)));
    router.push("/test?id=saved-custom&run=practice_notimer&interface=tcs");
  }
  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (subject?.topics || []).filter(t =>
      (!groupTitle || t.group === groupTitle) &&
      (!q || t.title.toLowerCase().includes(q) || t.group.toLowerCase().includes(q))
    );
    const map = new Map<string, Topic[]>();
    for (const t of list) {
      const key = t.group || "General Awareness";
      map.set(key, [...(map.get(key) || []), t]);
    }
    return Array.from(map.entries());
  }, [subject, query, groupTitle]);

  if (subject) {
    const allQuestions = (groupTitle ? grouped.flatMap(([, ts]) => ts.flatMap(t => t.questions)) : subject.topics.flatMap(t => t.questions));
    return (
      <div className="spca">
        <nav className="spca-crumb">
          <Link href="/general-awareness" className="spca-linkbtn">General Awareness</Link> ›{" "}
          {groupTitle ? <><Link href={"/general-awareness/" + subject.id} className="spca-linkbtn">{subject.name}</Link> › <b>{groupTitle}</b></> : <b>{subject.name}</b>}
        </nav>
        <header className="spca-head">
          <div>
            <h1>{groupTitle || subject.name}</h1>
            <p className="spca-sub">{(groupTitle ? grouped.reduce((n, [, ts]) => n + ts.length, 0) : subject.topics.length)} topics ·{" "}
              {(groupTitle ? grouped.reduce((n, [, ts]) => n + ts.reduce((m, t) => m + t.questions.length, 0), 0) : subject.total_questions).toLocaleString()} PYQs</p>
          </div>
          <div className="spca-ctrls">
            <button type="button" className="spca-btn gold" onClick={() => launchTest(subject.name + " · Mixed 25 PYQs", subject.name, allQuestions, 25)}>
              Mixed 25 Qs →
            </button>
          </div>
        </header>
        {groupTitle && <div className="spca-searchbar">
          <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search topics…" aria-label="Search topics" />
        </div>}
        {error && <p className="ga-err">{error}</p>}
        {groupTitle ? (
          <div className="ga-hcards">
            {grouped.flatMap(([, topics]) => topics).map(t => (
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
        ) : (
          <div className="ga-hcards">
            {grouped.map(([group, topics]) => {
              const qs = topics.reduce((n, t) => n + t.questions.length, 0);
              return (
                <Link key={group} href={"/general-awareness/" + subject.id + "/" + gaSlug(group)} className="mmh-nav-card">
                  <span className="mmh-ico-wrap mmh-ico-emerald"><BookOpen size={19} /></span>
                  <span className="mmh-nc-body">
                    <span className="mmh-nc-title"><span>{group.toUpperCase()}</span><span className="mmh-nc-badge new">NEW</span></span>
                    <span className="mmh-nc-meta">{topics.length} topics · {qs.toLocaleString()} PYQs</span>
                  </span>
                  <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
                </Link>
              );
            })}
          </div>
        )}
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
          <Link key={id} href={"/general-awareness/" + id} className="mmh-nav-card">
            <span className={"mmh-ico-wrap mmh-ico-" + ico}><Icon size={20} /></span>
            <span className="mmh-nc-body">
              <span className="mmh-nc-title"><span>{name.toUpperCase()}</span><span className="mmh-nc-badge new">NEW</span></span>
              <span className="mmh-nc-meta">{topics} topics · {questions.toLocaleString()} PYQs</span>
            </span>
            <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
          </Link>
        ))}
      </div>
    </div>
  );
}
