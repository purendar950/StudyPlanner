"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { BookOpenCheck, Check, ListChecks, Loader2, Lock, Play, RotateCw, Sparkles } from "lucide-react";
import { MathText } from "@/components/MathText";
import {
  findCoursePyqs, formatHms, generateCourseQuiz, type CourseChapter, type QuizMode,
} from "@/lib/courses-client";
import {
  appendPracticeNote, escapeText, fromPyq, timeTag, type PracticeQuestion, type TutorQuestion,
} from "@/lib/course-practice";
import "./course-practice.css";

type Mode = QuizMode | "pyq";
const modes = [
  { id: "solved", label: "Lecture questions", hint: "Extract problems discussed in the transcript", Icon: ListChecks },
  { id: "concept", label: "AI practice", hint: "Generate concept questions with solutions", Icon: Sparkles },
  { id: "pyq", label: "Exam PYQs", hint: "Find matching questions in your exam bank", Icon: BookOpenCheck },
] as const;
const sources = {
  solved: "From lecture transcript", concept: "AI practice", pyq: "Exam bank PYQs", legacy: "Saved practice",
};
type Session = {
  mode: Mode;
  source: keyof typeof sources;
  topic: string;
  notice: string;
  questions: PracticeQuestion[];
  idx: number;
  submitted: boolean;
};

function loadSession(key: string, videoId: string): Session | null {
  try {
    const raw = localStorage.getItem(key) ?? localStorage.getItem("sp_course_quiz_data_v1:" + videoId);
    if (!raw) return null;
    const saved: Session = JSON.parse(raw);
    if (!Array.isArray(saved?.questions) || !saved.questions.length ||
      !saved.questions.every(q => typeof q.question === "string" && Array.isArray(q.options) &&
        Number.isInteger(q.correctAnswer) && q.options[q.correctAnswer])) return null;
    return {
      ...saved, source: Object.hasOwn(sources, saved.source) ? saved.source : "legacy",
      topic: saved.topic || "", notice: saved.notice || "",
      idx: Math.max(0, Math.min(Math.floor(saved.idx || 0), saved.questions.length - 1)),
    };
  } catch { return null; }
}

function LectureJump({ q, onSeek }: { q: PracticeQuestion; onSeek?: (sec: number) => void }) {
  if (q.time === undefined || !Number.isFinite(q.time) || !onSeek) return null;
  return <button type="button" className="practice-time" onClick={() => onSeek(q.time!)}
    title="Jump to this part of the lecture"><Play size={12} /> {formatHms(q.time)}</button>;
}

type Props = {
  enrollmentId: string;
  videoId: string;
  videoTitle: string;
  videoDescription: string;
  activeChapter: string;
  currentTimeSec?: number;
  chapters?: CourseChapter[];
  onSeekTo?: (seconds: number) => void;
  onExplain?: (request: TutorQuestion) => void;
  isPaid: boolean;
};

export function CourseQuizTab(props: Props) {
  if (!props.isPaid) {
    return <div className="sp-practice practice-center">
      <Lock size={24} />
      <h3>Lecture quizzes</h3>
      <p>Unlock lecture questions, AI practice and exam PYQs with a paid pass.</p>
      <Link href="/my-passes" className="sp-btn sp-btn-primary">Unlock Pass</Link>
    </div>;
  }
  return <QuizWorkspace key={props.enrollmentId + ":" + props.videoId} {...props} />;
}

function QuizWorkspace({
  enrollmentId, videoId, videoTitle, videoDescription, activeChapter, chapters = [],
  currentTimeSec = 0, onSeekTo, onExplain,
}: Props) {
  const key = `sp_course_quiz_v2:${enrollmentId}:${videoId}`;
  const [session, setSession] = useState<Session | null>(() => loadSession(key, videoId));
  const [mode, setMode] = useState<Mode>(session?.mode || "solved");
  const [limit, setLimit] = useState(10);
  const [allSolved, setAllSolved] = useState(true);
  const [scope, setScope] = useState<"full" | "chapter">("full");
  const [topicQuery, setTopicQuery] = useState("");
  const [error, setError] = useState("");
  const [scan, setScan] = useState("");
  const [partial, setPartial] = useState<Session | null>(null);
  const [confirmation, setConfirmation] = useState<"reset" | "submit" | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const [filter, setFilter] = useState<"All" | "Wrong" | "Skipped">("All");
  const request = useRef<AbortController | null>(null);
  const review = useRef<HTMLDivElement>(null);
  const reviewedQuestion = useRef<HTMLElement>(null);
  const questionPane = useRef<HTMLDivElement>(null);
  const selectedNumber = useRef<HTMLButtonElement>(null);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!session) return;
    try {
      localStorage.setItem(key, JSON.stringify(session));
      setStorageError(false);
    } catch { setStorageError(true); }
  }, [key, session]);

  useEffect(() => {
    if (questionPane.current) questionPane.current.scrollTop = 0;
    const button = selectedNumber.current;
    if (button?.parentElement) {
      const strip = button.parentElement;
      strip.scrollLeft = button.offsetLeft - strip.clientWidth / 2 + button.clientWidth / 2;
    }
  }, [session?.idx, session?.submitted]);

  useEffect(() => {
    if (review.current) review.current.scrollTop = reviewedQuestion.current?.offsetTop ?? 0;
  }, [filter, session?.submitted]);

  let chapterIndex = -1;
  for (let i = 0; i < chapters.length; i++) {
    if (chapters[i].time <= currentTimeSec) chapterIndex = i;
  }
  const chapter = chapters[chapterIndex];
  const useChapter = scope === "chapter" && !!chapter;
  const all = mode === "solved" && allSolved;

  function start(next: Session | null) {
    setSession(next);
    setConfirmation(null);
    setSaved(false);
    setError("");
    setFilter("All");
    setPartial(null);
    setScan("");
    if (!next) {
      // A tombstone prevents an old, unscoped session reappearing after Reset.
      try { localStorage.setItem(key, "null"); } catch { setStorageError(true); }
    }
  }

  async function generate() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setError("");
    setPartial(null);
    const focus = useChapter ? chapter.title : "";
    const topic = (mode === "pyq" && topicQuery.trim()) || focus || videoTitle;
    const next: Session = { mode, source: mode, topic, notice: "", questions: [], idx: 0, submitted: false };
    const seen = new Set<string>();
    const notices = new Set<string>();
    try {
      if (mode === "pyq") {
        setScan("Finding matching exam questions…");
        const result = await findCoursePyqs({ videoTitle, activeChapter: focus, topicQuery: topic, limit });
        if (signal.aborted) return;
        for (const item of result.items) {
          const q = fromPyq(item);
          if (q && !seen.has(item.quid)) {
            seen.add(item.quid);
            next.questions.push(q);
          }
        }
      } else {
        let chunk: number | null = 0;
        while (chunk !== null) {
          setScan(mode === "concept" ? "Generating practice questions…" :
            `Scanning the lecture · ${next.questions.length} questions ready`);
          const result: Awaited<ReturnType<typeof generateCourseQuiz>> = await generateCourseQuiz({
            enrollmentId, videoId, videoTitle, videoDescription, activeChapter: focus, mode,
            ...(useChapter ? {chapterStartSec: chapter.time, chapterEndSec: chapters[chapterIndex + 1]?.time} : {}),
            count: limit, chunkIndex: chunk,
          }, signal);
          if (signal.aborted) return;
          if (mode === "solved" && (result.transcriptUnavailable || result.mode === "concept")) {
            if (next.questions.length) {
              notices.add("The transcript ended early. Only the scanned sections are included.");
              break;
            }
            next.source = "concept";
            notices.add("No usable transcript was available. These are AI practice questions based on the topic.");
          }
          if (result.partial) notices.add("Some sections could not be scanned. Coverage is partial.");
          for (const q of result.questions) {
            const stem = q.question.trim().replace(/\s+/g, " ").toLowerCase();
            if (!stem || seen.has(stem) || !Number.isInteger(q.correctAnswer) || !q.options[q.correctAnswer]) continue;
            seen.add(stem);
            next.questions.push(q);
            if (!all && next.questions.length >= limit) break;
          }
          if (mode !== "solved" || next.source !== "solved" || (!all && next.questions.length >= limit)) break;
          if (result.nextChunkIndex == null) break;
          if (result.nextChunkIndex <= chunk) throw new Error("The scan stopped progressing.");
          chunk = result.nextChunkIndex;
          if (next.questions.length) setPartial({ ...next, questions: next.questions.slice() });
        }
      }
      if (!next.questions.length) {
        setError(mode === "pyq" ? "No matching exam questions. Try a more specific topic." :
          "No questions with valid answers were found. Try another topic or AI practice.");
        return;
      }
      if (!all && next.questions.length < limit) notices.add(`Found ${next.questions.length} of ${limit} requested questions.`);
      start({ ...next, notice: Array.from(notices).join(" ") });
    } catch (e) {
      if (signal.aborted) return;
      if (next.questions.length) {
        start({ ...next, notice: "Scan interrupted. Only questions from completed sections are shown." });
      } else setError(e instanceof Error ? e.message : "Could not generate the quiz. Try again.");
    } finally {
      if (request.current === controller) {
        request.current = null;
        setScan("");
        setPartial(null);
      }
    }
  }

  if (scan) {
    return <div className="sp-practice practice-center">
      <Loader2 className="animate-spin" size={24}/>
      <strong role="status">{scan}</strong>
      <p>{topicQuery && mode === "pyq" ? topicQuery : useChapter ? chapter.title : "Full lecture"}</p>
      {partial && <button className="practice-primary" onClick={() => {
        request.current?.abort();
        request.current = null;
        start({ ...partial, notice: "You stopped the scan early. Only scanned sections are included." });
      }}>Start with {partial.questions.length} questions</button>}
      <button onClick={() => {
        request.current?.abort();
        request.current = null;
        setScan("");
        setPartial(null);
      }}>Cancel</button>
    </div>;
  }

  if (!session) {
    return <div className="sp-practice practice-start">
      <div className="practice-scroll">
        <div className="practice-row">
          <h3>Lecture practice</h3>
          {activeChapter && <span className="practice-time">{formatHms(currentTimeSec)}</span>}
        </div>
        <p className="practice-subtitle">{activeChapter || videoTitle}</p>
        <div className="practice-label">Question source</div>
        {modes.map(({ id, label, hint, Icon }) => (
          <button className="practice-source" key={id} aria-pressed={mode === id} onClick={() => setMode(id)}>
            <Icon size={18}/><span>{label}<small>{hint}</small></span>
            {mode === id && <Check size={18}/>}
          </button>
        ))}
        {chapter && <div className="practice-row practice-modes">
          <button aria-pressed={!useChapter} onClick={() => setScope("full")}>Full lecture</button>
          <button aria-pressed={useChapter} onClick={() => setScope("chapter")}>Current chapter</button>
        </div>}
        {mode === "pyq" && <input aria-label="PYQ topic" placeholder={useChapter ? chapter.title : "Optional exam topic"}
          value={topicQuery} onChange={e => setTopicQuery(e.target.value)} maxLength={180}/>}
        <div className="practice-label">Questions</div>
        <div className="practice-row practice-modes">
          {[5,10,15].map(n => <button key={n} aria-pressed={!all && limit === n}
            onClick={() => { setLimit(n); setAllSolved(false); }}>{n}</button>)}
          {mode === "solved" && <button aria-pressed={all} onClick={() => setAllSolved(true)}>All</button>}
        </div>
        {mode === "solved" && <small>If captions are unavailable, you’ll get up to {limit} AI practice questions.</small>}
        {error && <div role="alert" className="practice-error">{error}</div>}
      </div>
      <div className="practice-actions">
        <button className="practice-primary" onClick={() => void generate()}>
          {mode === "pyq" ? "Find exam PYQs" : mode === "solved" ? "Extract lecture questions" : "Generate practice quiz"}
        </button>
      </div>
    </div>;
  }
  const { questions, submitted, source, idx } = session;
  const wrong = questions.filter(q => q.userAnswer !== undefined && q.userAnswer !== q.correctAnswer);
  const skipped = questions.filter(q => q.userAnswer === undefined);
  const score = questions.length - wrong.length - skipped.length;
  const cur = questions[idx];

  async function save(items: PracticeQuestion[]) {
    if (saving || saved) return;
    setSaving(true);
    setError("");
    const fragment = items.map(q => {
      const info = escapeText(q.examTitle || sources[source]);
      const picked = q.userAnswer !== undefined && q.userAnswer !== q.correctAnswer
        ? "<p>Your choice · " + escapeText(q.options[q.userAnswer]) + "</p>" : "";
      return `<blockquote><p>${timeTag(q.time)}${info}</p><p><strong>${escapeText(q.question)}</strong></p>${picked}` +
        `<p>Answer · ${escapeText(q.options[q.correctAnswer])}</p>` +
        (q.explanation ? `<p>${escapeText(q.explanation)}</p>` : "") + "</blockquote>";
    }).join("") + "<p></p>";
    try {
      await appendPracticeNote(enrollmentId, videoId, fragment);
      setSaved(true);
    } catch {
      setError("Could not save to Notes. Check your connection or storage, then retry.");
    } finally { setSaving(false); }
  }

  function retry(items: PracticeQuestion[]) {
    start({ ...session!, questions: items.map(q => ({ ...q, userAnswer: undefined })), idx: 0, submitted: false });
  }
  function submit() {
    setConfirmation(null);
    setSession({ ...session!, idx: 0, submitted: true });
  }

  const status = <>
    {storageError && <div className="practice-error" role="alert">Device storage is unavailable. This quiz may not resume.</div>}
    {session.notice && <div className="practice-notice">{session.notice}</div>}
    {error && <div className="practice-error" role="alert">{error}</div>}
  </>;

  if (submitted) {
    const missed = questions.filter(q => q.userAnswer !== q.correctAnswer);
    return <div className="sp-practice">
      <div className="practice-review-head">
        <div className="practice-row"><h3 className="answer-good">{score} / {questions.length} correct</h3>
          <button disabled={saving} onClick={() => start(null)}>New quiz</button></div>
        <small>{sources[source]} · {session.topic || videoTitle}</small>
        <div className="practice-row practice-modes">
          <button aria-pressed={filter === "All"} onClick={() => setFilter("All")}>All {questions.length}</button>
          <button aria-pressed={filter === "Wrong"} disabled={!wrong.length} onClick={() => setFilter("Wrong")}>Wrong {wrong.length}</button>
          <button aria-pressed={filter === "Skipped"} disabled={!skipped.length} onClick={() => setFilter("Skipped")}>Skipped {skipped.length}</button>
        </div>
      </div>
      <div className="practice-scroll" ref={review} style={{position: "relative"}}>
        {status}
        {questions.map((q, i) => {
          const right = q.userAnswer === q.correctAnswer;
          const skip = q.userAnswer === undefined;
          if (filter === "Wrong" && (skip || right) || filter === "Skipped" && !skip) return null;
          const label = skip ? "Skipped" : right ? "Correct" : "Wrong";
          return <section key={i} className="practice-result" ref={i === idx && i > 0 ? reviewedQuestion : undefined}>
            <div className="practice-row">
              <strong className={skip ? "" : right ? "answer-good" : "answer-wrong"}>Q{i + 1} · {label}</strong>
              <LectureJump q={q} onSeek={onSeekTo}/>
            </div>
            {q.examTitle && <small>{q.examTitle}</small>}
            <div className="practice-question"><MathText html={q.question}/></div>
            {q.options.map((option, n) => {
              const chosen = q.userAnswer === n;
              const correct = q.correctAnswer === n;
              return <div key={n} className={"practice-option " + (correct ? "right" : chosen ? "incorrect" : "")}>
                <strong>{String.fromCharCode(65+n)}</strong>
                <div><MathText html={option}/></div>
                {correct ? <small>{chosen ? "Correct ✓" : "Answer"}</small> : chosen ? <small>Your choice</small> : null}
              </div>;
            })}
            {q.explanation && <details>
              <summary>View solution</summary><MathText html={q.explanation}/>
            </details>}
            {onExplain && <button className="practice-explain" onClick={() => {
              setSession({ ...session, idx: i });
              const timestamp = q.time;
              const fromChapter = timestamp === undefined ? undefined :
                chapters.filter(ch => ch.time <= timestamp).pop();
              onExplain({ videoId, chapter: fromChapter?.title || session.topic, question: q });
            }}>
              <Sparkles size={15}/> {right || skip ? "Explain solution" : "Explain my mistake"}
            </button>}
          </section>;
        })}
      </div>
      <div className="practice-actions">
        <button disabled={saving || saved} onClick={() => void save(missed.length ? missed : questions)}>
          {saved ? "Saved to Notes" : saving ? "Saving…" : missed.length ? "Save missed to Notes" : "Save all to Notes"}
        </button>
        <button className="practice-primary" disabled={saving} onClick={() => retry(
          filter === "Wrong" ? wrong : filter === "Skipped" ? skipped : missed.length ? missed : questions
        )}>
          <RotateCw size={14}/>{filter === "Wrong" ? "Retry wrong" : filter === "Skipped" ? "Retry skipped" : missed.length ? "Retry missed" : "Try again"}
        </button>
      </div>
    </div>;
  }

  return <div className="sp-practice">
    <div className="practice-review-head">
      <div className="practice-row">
        <strong>Question {idx + 1} of {questions.length}</strong>
        <small>{questions.length - skipped.length} answered</small>
        <button onClick={() => setConfirmation("reset")}>Reset</button>
      </div>
      <small>{sources[source]} · {session.topic || videoTitle}</small>
      <div className="practice-palette">
        {questions.map((item, n) => <button key={n} aria-current={n === idx ? "step" : undefined}
          ref={n === idx ? selectedNumber : undefined}
          aria-label={`Question ${n+1}, ${item.userAnswer === undefined ? "unanswered" : "answered"}`}
          className={item.userAnswer === undefined ? "" : "answered"}
          onClick={() => {setSession({ ...session, idx: n }); setConfirmation(null);}}>{n+1}</button>)}
      </div>
    </div>
    <div className="practice-scroll" ref={questionPane}>
      {status}
      <div className="practice-row">
        {cur.examTitle && <small>{cur.examTitle}</small>}
        <LectureJump q={cur} onSeek={onSeekTo}/>
      </div>
      <div className="practice-question"><MathText html={cur.question}/></div>
      {cur.options.map((option, n) => <button key={n} className="practice-option"
        aria-pressed={cur.userAnswer === n}
        onClick={() => {
          setConfirmation(null);
          setSession({...session, questions: questions.map((q, j) => j === idx ?
            {...q, userAnswer: q.userAnswer === n ? undefined : n} : q)});
        }}><strong>{String.fromCharCode(65+n)}</strong><div><MathText html={option}/></div>
      </button>)}
      <small>Tap a selected option again to clear it.</small>
    </div>
    {confirmation ? <div className="practice-confirm">
      <strong>{confirmation === "reset" ? "Discard this quiz and your answers?" :
        `${skipped.length} unanswered. Submit them as skipped?`}</strong>
      <div className="practice-actions">
        <button onClick={() => setConfirmation(null)}>Keep practising</button>
        <button className="practice-primary" onClick={() => confirmation === "reset" ? start(null) : submit()}>
          {confirmation === "reset" ? "Discard quiz" : "Submit quiz"}
        </button>
      </div>
    </div> : <div className="practice-actions">
      <button disabled={idx === 0} onClick={() => setSession({...session,idx:idx-1})}>Previous</button>
      <button disabled={questions.length === skipped.length} className={idx === questions.length - 1 ? "practice-primary" : ""}
        onClick={() => skipped.length ? setConfirmation("submit") : submit()}>Submit</button>
      {idx < questions.length - 1 && <button className="practice-primary" onClick={() => setSession({...session,idx:idx+1})}>Next</button>}
    </div>}
  </div>;
}
