"use client";

import { catalog } from "./catalog";
import { apiFetch } from "@/lib/api";
import { useEffect, useMemo, useRef, useState } from "react";
import { Recap } from "./Recap";
import { OneLiners } from "./OneLiners";
import Link from "next/link";
import { PageSkeleton } from "@/components/PageSkeleton";
import { useRouter } from "next/navigation";
import { BookOpen, Calendar, ChevronRight, Clock, FlaskConical, Globe2, Landmark, Leaf, ListChecks, Palette, Scale, Share2, Sprout, Target, TrendingUp, Zap } from "lucide-react";
import type { AssembledQuiz, QuizQuestion } from "@/lib/types";
import "@/components/current-affairs/monthly.css";
import "./general-awareness.css";
import TOPIC_ORDER from "./topic-order.json";

export type Question = { id: string; q: string; o: string[]; a: number; y?: number; e?: string[]; gid?: string; es?: number };
export type Block = { t: string; text?: string; src?: string; id?: string; kind?: string; rows?: string[][]; note?: string; caption?: string; alt?: string; asked?: number };
export type Section = { id: string; title: string; blocks: Block[]; one_line?: string; freq?: number };
export type OneLiner = { lesson_id?: string; lesson_ids?: string[]; q: string; a: string; r?: number; asked?: number; note?: string; gid?: string };
export type Topic = { questionCount?: number; lessonCount?: number; factCount?: number; recapObserved?: Record<string, Record<string, number>>; recapLessons?: Record<string, string[]>; counts?: { lesson_facts?: number }; id: string; title: string; group: string; questions: Question[]; sections?: Section[]; one_liners?: OneLiner[] };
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

function lessonMinutes(sec: Section): number {
  const words = (sec.blocks || []).reduce((n, b) => n + (b.text || "").split(/\s+/).length, 0);
  return Math.max(1, Math.round(words / 180));
}

function cleanInline(text?: string): string {
  return (text || "").replace(/\*\*/g, "");
}

function formatted(text = "") {
  return text.split(/(\*\*.+?\*\*)/g).map((part, i) =>
    i % 2 ? <strong key={i}>{part.slice(2, -2)}</strong> : part
  );
}

function LessonImage({ src, alt }: { src: string; alt: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState("");
  const [error, setError] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = "";
    const load = async () => {
      try {
        const name = src.split("/").pop();
        if (!name || !/^[a-f0-9]{40}\.webp$/.test(name)) throw new Error();
        const response = await apiFetch("/general-awareness/images/" + name, {
          signal: controller.signal, cache: "no-store",
        });
        if (!response.ok) throw new Error();
        const blob = await response.blob();
        if (!controller.signal.aborted) {
          objectUrl = URL.createObjectURL(blob);
          setUrl(objectUrl);
        }
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    };
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        observer.disconnect();
        void load();
      }
    }, { rootMargin: "400px" });
    if (ref.current) observer.observe(ref.current);
    return () => {
      observer.disconnect();
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src, attempt]);
  return <span ref={ref} style={{ display: "block", minHeight: 48 }}>
    {error ? <button className="spca-linkbtn" onClick={() => {
      setError(false); setUrl(""); retry(n => n + 1);
    }}>Retry illustration</button> : url ? <img src={url} alt={alt} onError={() => setError(true)} /> : "Loading illustration…"}
  </span>;
}

function LessonContent({ blocks }: { blocks: Block[] }) {
  return <div className="ga-lesson-body">
    {(blocks || []).map((b, i) => {
      if (b.t === "h3") return <h3 key={i}>{cleanInline(b.text)}</h3>;
      if (b.t === "li") return <p key={i} className="ga-lesson-li">{formatted(b.text)}{!!b.asked && <small> {b.asked}×</small>}</p>;
      if (b.t === "callout") return <div key={i} className="ga-lesson-callout">{b.kind === "trap" && <strong>Trap · </strong>}{formatted(b.text)}</div>;
      if (b.t === "table" && b.rows?.length) return <table key={i} className="ga-lesson-table"><tbody>
        {b.rows.map((row, r) => <tr key={r}>{row.map((cell, c) => <td key={c}>{cleanInline(cell)}</td>)}</tr>)}
      </tbody></table>;
      if (b.t === "image" && b.src) return <figure key={i} className="ga-lesson-fig">
        <LessonImage key={b.src} src={b.src} alt={b.alt || b.caption || "Lesson illustration"} />
        {(b.caption || b.alt) && <figcaption>{cleanInline(b.caption || b.alt)}</figcaption>}
      </figure>;
      return <p key={i}>{formatted(b.text)}{b.note ? <small className="ga-block-note"> Note: {cleanInline(b.note)}</small> : null}</p>;
    })}
  </div>;
}

export function GeneralAwarenessClient({ subjectKey, groupSlug, topicSlug }: { subjectKey?: string; groupSlug?: string; topicSlug?: string } = {}) {
  const router = useRouter();
  const [subject, setSubject] = useState<SubjectData | null>(null);
  const [tab, setTab] = useState<"Theory" | "One-liners" | "Quiz" | "Recap">("Theory");
  const [lessonIdx, setLessonIdx] = useState(-1);
  const [askedOnly, setAskedOnly] = useState(false);
  const [copied, setCopied] = useState("");
  const [query, setQuery] = useState("");
  const [mixing, setMixing] = useState(false);
  const [mixError, setMixError] = useState("");
  const [locked, setLocked] = useState(false);
  const [attempt, retry] = useState(0);
  const [loading, setLoading] = useState(Boolean(subjectKey));
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    if (!subjectKey) {
      setSubject(null); setLoading(false);
      const timer = window.setTimeout(warmCatalog, 250);
      return () => window.clearTimeout(timer);
    }
    setSubject(null); setLocked(false); setLoading(true); setError(""); setQuery("");
    const controller = new AbortController();
    async function load() {
      if (!topicSlug) return (await catalog())[subjectKey!];
      const path = [subjectKey!, groupSlug || "", topicSlug].map(encodeURIComponent).join("/");
      const res = await apiFetch("/general-awareness/topics/" + path, {
        cache: "no-store", signal: controller.signal,
      });
      if (!res.ok) throw Object.assign(new Error(res.status === 401 ?
        "Sign in to access General Awareness." : "Could not load topic."), { status: res.status });
      return await res.json() as SubjectData;
    }
    load().then(data => {
      if (!data) throw new Error("Unknown subject.");
      if (Array.isArray(data.topics)) {
        data.topics = [...data.topics].sort((a, b) =>
          (TOPIC_ORDER[a.id as keyof typeof TOPIC_ORDER] ?? 99999) -
          (TOPIC_ORDER[b.id as keyof typeof TOPIC_ORDER] ?? 99999)
        );
      }
      if (active) setSubject(data);
    }).catch(e => {
      if (!active) return;
      if (e.status === 402 || e.status === 403) setLocked(true);
      else setError(e.message || "Could not load catalogue.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [subjectKey, groupSlug, topicSlug, attempt]);

  function warmCatalog() {
    void catalog().catch(() => {});
  }

  const groupTitle = useMemo(() => {
    if (!groupSlug) return "";
    return (subject?.topics || []).find(t => gaSlug(t.group) === groupSlug)?.group || "";
  }, [subject, groupSlug]);

  const activeTopic = useMemo(() => {
    if (!topicSlug) return null;
    return (subject?.topics || []).find(t => gaSlug(t.title) === topicSlug && (!groupTitle || t.group === groupTitle)) || null;
  }, [subject, topicSlug, groupTitle]);

  useEffect(() => {
    if (!activeTopic) return;
    function syncLesson() {
      setTab(/^#fact-\d+$/.test(window.location.hash) ? "One-liners" : "Theory");
      const match = /^#lesson-(\d+)$/.exec(window.location.hash);
      const index = match ? Number(match[1]) - 1 : -1;
      setLessonIdx(activeTopic?.sections?.[index] ? index : -1);
      setAskedOnly(false);
    }
    syncLesson();
    window.addEventListener("hashchange", syncLesson);
    return () => window.removeEventListener("hashchange", syncLesson);
  }, [activeTopic]);

  useEffect(() => {
    if (tab === "Recap") document.querySelector(".ga-recap")?.scrollIntoView();
  }, [tab]);

  function launchTest(title: string, section: string, questions: Question[], limit?: number) {
    if (!questions.length) return;
    const picked = limit && questions.length > limit
      ? [...questions].sort(() => Math.random() - 0.5).slice(0, limit) : questions;
    sessionStorage.setItem("sp_saved_custom_quiz", JSON.stringify(buildQuiz(title, section, subject?.name || "General Awareness", picked)));
    router.push("/test?id=saved-custom&run=practice_notimer&interface=tcs");
  }
  function shareSet(tag: string) {
    const url = window.location.href.split("?")[0] + "?quiz=" + tag;
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopied(tag);
    window.setTimeout(() => setCopied(""), 1800);
  }
  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (subject?.topics || []).filter(t =>
      (!groupTitle || t.group === groupTitle) &&
      (!q || t.title.toLowerCase().includes(q) || t.group.toLowerCase().includes(q))
    ).sort((a, b) =>
      (TOPIC_ORDER[a.id as keyof typeof TOPIC_ORDER] ?? 99999) -
      (TOPIC_ORDER[b.id as keyof typeof TOPIC_ORDER] ?? 99999)
    );
    const map = new Map<string, Topic[]>();
    for (const t of list) {
      const key = t.group || "General Awareness";
      map.set(key, [...(map.get(key) || []), t]);
    }
    return Array.from(map.entries());
  }, [subject, query, groupTitle]);

  if (subjectKey && (locked || loading || error || subject?.id !== subjectKey)) {
    return <div className="spca ga-reader">
      <h1>General Awareness</h1>
      {locked ? <>
        <p>A paid pass unlocks all nine subjects, lessons, illustrations, one-liners, quizzes and Recap.</p>
        <Link href="/my-passes#explore" className="spca-btn gold">Explore passes</Link>
      </> : error ? <p className="ga-err" role="alert">
        {error} <button type="button" className="sp-btn" onClick={() => retry(n => n + 1)}>Retry</button>
      </p> : <PageSkeleton inline title="questions" />}
    </div>;
  }

  if (subject && activeTopic) {
    const sections = activeTopic.sections || [];
    const oneLiners = activeTopic.one_liners || [];
    const activeSection = sections[lessonIdx];
    if (activeSection) {
      const facts = activeSection.blocks.filter(b => b.t === "li");
      const asked = facts.filter(b => b.asked);
      const questions = activeTopic.questions.filter(q => (q.es || 0) >= 6);
      return (
        <article className="spca ga-reader" key={lessonIdx} ref={node => {
          if (node && !node.dataset.opened) {
            node.dataset.opened = "true";
            node.scrollIntoView({ block: "start" });
          }
        }}>
          <header className="ga-tools">
            <button className="spca-btn" onClick={() => {
              history.replaceState(history.state, "", location.pathname + location.search);
              setLessonIdx(-1);
              requestAnimationFrame(() => document.querySelectorAll<HTMLButtonElement>(".ga-lessons button")[lessonIdx]?.focus());
            }}>← Lessons</button>
            <b>Lesson {lessonIdx + 1}/{sections.length}</b>
            {!!asked.length && <button className="spca-btn" aria-pressed={askedOnly}
              onClick={() => setAskedOnly(!askedOnly)}>Asked only</button>}
          </header>
          <progress value={lessonIdx + 1} max={sections.length} aria-label="Lesson position" />
          <p className="spca-sub">{activeTopic.title}</p>
          <h1>{activeSection.title || "Lesson " + (lessonIdx + 1)}</h1>
          <div className="ga-stats">
            <span>{asked.length} asked facts</span>
            <span>{lessonMinutes(activeSection)} min</span>
            <span>{facts.length} facts</span>
          </div>
          {activeSection.one_line && <p className="spca-sub">{formatted(activeSection.one_line)}</p>}
          <LessonContent blocks={askedOnly ? asked : activeSection.blocks} />
          <footer className="ga-lesson-actions">
            {lessonIdx > 0 && <a className="spca-btn" href={"#lesson-" + lessonIdx}>← Previous</a>}
            {!!questions.length && <button className="spca-btn" onClick={() => launchTest(activeTopic.title + " · Practice", activeTopic.title, questions, 10)}>
              Topic practice · {Math.min(10, questions.length)} questions
            </button>}
            {lessonIdx + 1 < sections.length && <a className="spca-btn gold" href={"#lesson-" + (lessonIdx + 2)}>Next lesson →</a>}
          </footer>
        </article>
      );
    }
    if (tab === "Recap") return <Recap topic={activeTopic} back={() => setTab("Theory")}
      test={questions => launchTest(activeTopic.title + " · Recap test", activeTopic.title, questions, 10)} />;
    const totalMin = sections.reduce((n, s) => n + lessonMinutes(s), 0);
    return (
      <div className={tab === "One-liners" ? "spca ga-revision" : "spca"}>
        <nav className="spca-crumb">
          <Link href="/general-awareness" className="spca-linkbtn">General Awareness</Link> ›{" "}
          <Link href={"/general-awareness/" + subject.id} className="spca-linkbtn">{subject.name}</Link> ›{" "}
          <Link href={"/general-awareness/" + subject.id + "/" + gaSlug(activeTopic.group)} className="spca-linkbtn">{activeTopic.group}</Link> › <b>{activeTopic.title}</b>
        </nav>
        <header className="spca-head">
          <div>
            <h1>{activeTopic.title}</h1>
            <p className="spca-sub">{sections.length} lessons · {totalMin} min · {oneLiners.length} one-liners · {activeTopic.questions.length} PYQs</p>
          </div>
        </header>
        <div className="spca-subnav">
          {(["Theory", "One-liners", "Quiz", "Recap"] as const).map(t => (
            <button key={t} type="button" className={"spca-tab" + (tab === t ? " on" : "")} onClick={() => setTab(t)}>{t}</button>
          ))}
        </div>
        {tab === "Theory" && <>
          <p className="spca-sub">{sections.length} lessons · {totalMin} min</p>
          <div className="ga-lessons">
            {sections.map((s, i) => (
              <button key={s.id || i} type="button" className="mmh-nav-card" onClick={() => { window.location.hash = "lesson-" + (i + 1); }}>
                <span className="ga-lesson-no">{i + 1}</span>
                <span className="mmh-nc-body">
                  <span className="mmh-nc-title"><span>{s.title || "Lesson " + (i + 1)}</span></span>
                  <span className="mmh-nc-meta">{lessonMinutes(s)} min · {s.freq || 0}×</span>
                </span>
                <span className="ga-lesson-play">▶</span>
              </button>
            ))}
          </div>
          <div className="ga-topic-actions">
            <Link href="/mistakes" className="mmh-nav-card ga-act-row">
              <span className="ga-act-ico err">✗</span>
              <span className="mmh-nc-body"><span className="mmh-nc-title"><span>My mistakes</span></span></span>
              <span className="mmh-nc-chev"><ChevronRight size={16} /></span>
            </Link>
            <div className="ga-act-pair">
              <button type="button" className="mmh-nav-card" onClick={() => launchTest(activeTopic.title + " · Practice", activeTopic.title, activeTopic.questions.filter(q => (q.es || 0) >= 6))}>
                <span className="ga-act-ico">⚡</span>
                <span className="mmh-nc-body"><span className="mmh-nc-title"><span>Practice</span></span>
                  <span className="mmh-nc-meta">{activeTopic.questions.filter(q => (q.es || 0) >= 6).length} PYQs</span></span>
              </button>
              <button type="button" className="mmh-nav-card" onClick={() => launchTest(activeTopic.title + " · Topic test", activeTopic.title, activeTopic.questions)}>
                <span className="ga-act-ico">⏱</span>
                <span className="mmh-nc-body"><span className="mmh-nc-title"><span>Topic test</span></span>
                  <span className="mmh-nc-meta">Test 1 of 3 · {activeTopic.questions.length} PYQs</span></span>
              </button>
            </div>
            <button type="button" className="mmh-nav-card ga-act-row" onClick={() => setTab("Recap")}>
              <span className="ga-act-ico">▦</span>
              <span className="mmh-nc-body"><span className="mmh-nc-title"><span>Recap</span></span></span>
              <span className="mmh-nc-chev"><ChevronRight size={16} /></span>
            </button>
          </div>
          <button type="button" className="spca-btn gold ga-continue" onClick={() => { window.location.hash = "lesson-1"; }}>
            ▶ Continue lesson 1
          </button>
        </>}
        {tab === "One-liners" && <OneLiners key={activeTopic.id} topic={activeTopic}
          onTest={questions => launchTest(activeTopic.title + " · One-liners", activeTopic.title, questions, 10)} />}
        {tab === "Quiz" && (() => {
          const essential = activeTopic.questions.filter(q => (q.es || 0) >= 6);
          const sets = [
            { tag: "essential", title: activeTopic.title + " · Essential MCQs", badge: "HIGH YIELD", qs: essential.length,
              questions: essential, accent: "#f59e0b", tint: "rgba(251,191,36,0.09)" },
            { tag: "all", title: activeTopic.title + " · All PYQs", badge: "UNLOCKED", qs: activeTopic.questions.length,
              questions: activeTopic.questions, accent: "var(--emerald)", tint: "rgba(52,211,153,0.08)" },
          ];
          return <div className="ga-quiz-sets">
            <div className="mmh-divider"><span>QUIZ SETS · {sets.length}</span></div>
            {sets.map(s => {
              const mins = Math.max(1, Math.round(s.qs * 0.72));
              return <div key={s.tag} className="mmh-mock-card" style={{ borderLeft: "4px solid " + s.accent, backgroundImage: "linear-gradient(90deg," + s.tint + " 0%,transparent 25%)" }}>
                <div className="mmh-mc-top">
                  <div className="mmh-mc-info">
                    <div className="mmh-mc-title-row">
                      <span className="mmh-mc-title">{s.title}</span>
                      <span className={"mmh-type-pill " + (s.tag === "all" ? "free" : "")}
                        style={s.tag === "essential" ? { background: "rgba(245,158,11,0.16)", color: "#fbbf24", border: "1px solid rgba(245,158,11,0.35)" } : undefined}>
                        {s.badge}
                      </span>
                    </div>
                    <div className="mmh-mc-meta">
                      <span><ListChecks size={13} /> {s.qs} Qs</span>
                      <span><Clock size={13} /> {mins} Min</span>
                      <span><Target size={13} /> {s.qs * 2} Marks</span>
                    </div>
                  </div>
                  <button type="button" className="mmh-start-btn" disabled={!s.qs} onClick={() => launchTest(s.title, activeTopic.title, s.questions)}>START TEST</button>
                </div>
                <div className="mmh-mc-foot">
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><Calendar size={12} /> Not Attempted</span>
                  <button type="button" className="mmh-share-btn" onClick={() => shareSet(s.tag)}>
                    <Share2 size={12} /> {copied === s.tag ? "COPIED" : "SHARE"}
                  </button>
                </div>
              </div>;
            })}
          </div>;
        })()}

      </div>
    );
  }

  if (subject) {
    const startMixed = async () => {
      setMixing(true);
      setMixError("");
      try {
        const res = await apiFetch("/general-awareness/mixed/" + encodeURIComponent(subject.id) +
          "?group=" + encodeURIComponent(groupSlug || ""), { cache: "no-store" });
        if (res.status === 402 || res.status === 403) { setLocked(true); return; }
        if (!res.ok) throw new Error();
        const questions = await res.json() as Question[];
        launchTest((groupTitle || subject.name) + " · Mixed PYQs", subject.name, questions, 25);
      } catch {
        setMixError("Could not start practice. Please try again.");
      } finally { setMixing(false); }
    };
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
              {(groupTitle ? grouped.reduce((n, [, ts]) => n + ts.reduce((m, t) => m + (t.questionCount ?? t.questions.length), 0), 0) : subject.total_questions).toLocaleString()} PYQs</p>
          </div>
          <div className="spca-ctrls">
            <button type="button" className="spca-btn gold" disabled={mixing} onClick={startMixed}>
              {mixing ? "Loading…" : "Mixed 25 Qs →"}
            </button>
          </div>
        </header>
        {mixError && <p role="alert">{mixError}</p>}
        {groupTitle && <div className="spca-searchbar">
          <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search topics…" aria-label="Search topics" />
        </div>}
        {error && <p className="ga-err">{error}</p>}
        {groupTitle ? (
          <div className="ga-hcards">
            {grouped.flatMap(([, topics]) => topics).map(t => (
              <Link key={t.id} href={"/general-awareness/" + subject.id + "/" + gaSlug(groupTitle) + "/" + gaSlug(t.title)} className="mmh-nav-card">
                <span className="mmh-ico-wrap mmh-ico-emerald"><BookOpen size={19} /></span>
                <span className="mmh-nc-body">
                  <span className="mmh-nc-title"><span>{t.title}</span></span>
                  <span className="mmh-nc-meta">{t.lessonCount} lessons · {t.factCount} one-liners · {t.questionCount} PYQs</span>
                </span>
                <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
              </Link>
            ))}
          </div>
        ) : (
          <div className="ga-hcards">
            {grouped.map(([group, topics]) => {
              const qs = topics.reduce((n, t) => n + (t.questionCount ?? t.questions.length), 0);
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
          <p className="spca-sub">Paid pass · 9 subjects · 298 topics · 77,703 PYQ MCQs · Topic-wise tests in the StudyPlanner test engine</p>
        </div>
      </header>
      <div className="ga-hcards">
        {SUBJECTS.map(({ id, name, topics, questions, ico, Icon }) => (
          <Link key={id} onPointerEnter={warmCatalog} onFocus={warmCatalog} href={"/general-awareness/" + id} className="mmh-nav-card">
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
