"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  BookmarkPlus,
  Check,
  CheckCircle2,
  HelpCircle,
  ListChecks,
  Loader2,
  Lock,
  Play,
  RotateCw,
  Sparkles,
  Square,
  XCircle,
} from "lucide-react";
import { MathText } from "@/components/MathText";
import {
  courseNoteCacheKey,
  generateCourseQuiz,
  getCourseNote,
  notifyCourseNoteUpdated,
  parseStoredCourseNote,
  saveCourseNote,
  type CourseQuizQuestion,
  type QuizMode,
} from "@/lib/courses-client";

type QuizItem = CourseQuizQuestion & { userAnswer?: number };

interface SavedQuizState {
  mode: QuizMode;
  questions: QuizItem[];
  idx: number;
  submitted: boolean;
  ts: number;
}

function quizStorageKey(videoId: string): string {
  return `sp_course_quiz_data_v1:${videoId}`;
}

function loadSavedQuiz(videoId: string): SavedQuizState | null {
  try {
    const raw = localStorage.getItem(quizStorageKey(videoId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedQuizState;
    if (!parsed || !Array.isArray(parsed.questions) || !parsed.questions.length) return null;
    return parsed;
  } catch {
    return null;
  }
}

function persistSavedQuiz(videoId: string, state: SavedQuizState): void {
  try {
    localStorage.setItem(quizStorageKey(videoId), JSON.stringify(state));
  } catch {}
}

export function CourseQuizTab({
  enrollmentId,
  videoId,
  videoTitle,
  videoDescription,
  activeChapter,
  onSeekTo,
  isPaid,
}: {
  enrollmentId: string;
  videoId: string;
  videoTitle: string;
  videoDescription: string;
  activeChapter: string;
  onSeekTo?: (seconds: number) => void;
  isPaid: boolean;
}) {
  const [mode, setMode] = useState<QuizMode>("solved");
  const [questions, setQuestions] = useState<QuizItem[]>([]);
  const [idx, setIdx] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [scanProgress, setScanProgress] = useState("");
  const [err, setErr] = useState("");
  const [notice, setNotice] = useState("");
  const [savedNotesDone, setSavedNotesDone] = useState(false);
  const [locked, setLocked] = useState(!isPaid);
  const [cooldown, setCooldown] = useState(0);

  const stopScanRef = useRef(false);

  useEffect(() => {
    setLocked(!isPaid);
  }, [isPaid]);

  useEffect(() => {
    stopScanRef.current = true;
    setLoading(false);
    setScanProgress("");
    setErr("");
    setNotice("");
    setSavedNotesDone(false);

    const saved = loadSavedQuiz(videoId);
    if (saved) {
      setMode(saved.mode || "solved");
      setQuestions(saved.questions);
      setIdx(Math.min(saved.idx || 0, Math.max(0, saved.questions.length - 1)));
      setSubmitted(Boolean(saved.submitted));
    } else {
      setQuestions([]);
      setIdx(0);
      setSubmitted(false);
    }

    try {
      const ts = Number(localStorage.getItem(`sp_course_quiz_${videoId}`) || 0);
      const rem = Math.max(0, Math.ceil((90000 - (Date.now() - ts)) / 1000));
      setCooldown(rem);
    } catch {
      setCooldown(0);
    }
  }, [videoId]);

  useEffect(() => {
    if (!questions.length) return;
    persistSavedQuiz(videoId, { mode, questions, idx, submitted, ts: Date.now() });
  }, [videoId, mode, questions, idx, submitted]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearInterval(t);
  }, [cooldown]);

  const generate = async (chosenMode: QuizMode = mode) => {
    if (cooldown > 0 || loading) return;
    if (!isPaid) {
      setLocked(true);
      return;
    }

    stopScanRef.current = false;
    setMode(chosenMode);
    setLoading(true);
    setErr("");
    setNotice("");
    setSavedNotesDone(false);

    if (chosenMode === "concept") {
      setScanProgress("Generating concept & chapter practice questions...");
      try {
        const res = await generateCourseQuiz({
          enrollmentId,
          videoId,
          videoTitle,
          videoDescription,
          activeChapter,
          mode: "concept",
          count: 8,
        });
        setQuestions(res.questions || []);
        setIdx(0);
        setSubmitted(false);
        setCooldown(90);
        try {
          localStorage.setItem(`sp_course_quiz_${videoId}`, String(Date.now()));
        } catch {}
      } catch (e) {
        const status = (e as { status?: number } | null)?.status;
        if (status === 403) {
          setLocked(true);
          return;
        }
        setErr(e instanceof Error ? e.message : "Could not generate quiz");
      } finally {
        setLoading(false);
        setScanProgress("");
      }
      return;
    }

    // "solved" mode: scan all lecture transcript windows sequentially with NO cap on questions
    const collected: QuizItem[] = [];
    const seenStems = new Set<string>();
    let chunkIdx: number | null = 0;

    try {
      while (chunkIdx !== null && !stopScanRef.current) {
        setScanProgress(
          chunkIdx === 0
            ? "Scanning lecture start for teacher-solved questions..."
            : `Scanning video batch ${Math.floor(chunkIdx / 2) + 1} · Found ${collected.length} questions so far...`
        );
        const res = await generateCourseQuiz({
          enrollmentId,
          videoId,
          videoTitle,
          videoDescription,
          activeChapter,
          mode: "solved",
          chunkIndex: chunkIdx,
        });

        for (const q of res.questions || []) {
          const stem = q.question.toLowerCase().replace(/\W+/g, "").slice(0, 64);
          if (stem && seenStems.has(stem)) continue;
          if (stem) seenStems.add(stem);
          collected.push(q);
        }

        if (collected.length > 0) {
          setQuestions(collected.slice());
        }

        if (res.transcriptUnavailable) {
          setNotice(
            "YouTube blocked full-video transcript for this cloud request, so StudyPlanner generated practice questions from the lecture topics instead."
          );
          break;
        }

        const total = res.totalChunks || 1;
        const doneChunks = res.nextChunkIndex ?? total;
        setScanProgress(
          res.nextChunkIndex != null
            ? `Scanned ${doneChunks} / ${total} windows (${res.coverageLabel || ""}) · Extracted ${collected.length} solved questions...`
            : `Finished scanning all ${total} windows · Extracted ${collected.length} questions.`
        );
        chunkIdx = res.nextChunkIndex ?? null;
      }

      if (collected.length === 0 && !stopScanRef.current) {
        setErr("No questions detected in this video transcript. Try 'Concept Quiz' mode for this lecture.");
      } else if (collected.length > 0) {
        setIdx(0);
        setSubmitted(false);
        setCooldown(90);
        try {
          localStorage.setItem(`sp_course_quiz_${videoId}`, String(Date.now()));
        } catch {}
      }
    } catch (e) {
      const status = (e as { status?: number } | null)?.status;
      if (status === 403) {
        setLocked(true);
        return;
      }
      if (collected.length > 0) {
        setNotice(`Stopped early (${collected.length} questions extracted).`);
      } else {
        setErr(e instanceof Error ? e.message : "Could not extract questions from video");
      }
    } finally {
      setLoading(false);
      setScanProgress("");
    }
  };

  const saveQuestionsToNotes = async (onlyWrong: boolean) => {
    const picked = onlyWrong
      ? questions.filter((q) => q.userAnswer !== q.correctAnswer)
      : questions;
    if (!picked.length) return;
    const rowsHtml = picked
      .map((q, qi) => {
        const tsTag = q.timeStr ? `<strong data-timestamp="[${q.timeStr}]" style="color:#34d399">[${q.timeStr}]</strong> ` : "";
        const ans = q.options[q.correctAnswer] || "";
        return (
          `<blockquote style="border-left:3px solid #c084fc;background-color:rgba(168,85,247,0.08);padding:10px 12px;border-radius:10px">` +
          `<p>${tsTag}<strong>Q${qi + 1}. ${q.question.replace(/</g, "&lt;")}</strong></p>` +
          `<p><span style="color:#34d399">Answer: ${ans.replace(/</g, "&lt;")}</span></p>` +
          (q.explanation ? `<p>${q.explanation.replace(/</g, "&lt;")}</p>` : "") +
          `</blockquote>`
        );
      })
      .join("");
    try {
      let existingHtml = "";
      let localOnlyNote = false;
      try {
        const stored = parseStoredCourseNote(
          localStorage.getItem(courseNoteCacheKey(enrollmentId, videoId))
        );
        existingHtml = stored.html;
        localOnlyNote = stored.localOnly === true;
      } catch {}
      if (!existingHtml && !localOnlyNote) {
        const remote = await getCourseNote(enrollmentId, videoId).catch(() => ({ contentHtml: "" }));
        existingHtml = remote.contentHtml || "";
      }
      const nextHtml = `${existingHtml}${rowsHtml}<p></p>`;
      if (localOnlyNote) {
        notifyCourseNoteUpdated(enrollmentId, videoId, nextHtml, { localOnly: true });
      } else {
        const saved = await saveCourseNote(enrollmentId, videoId, nextHtml);
        notifyCourseNoteUpdated(enrollmentId, videoId, saved.contentHtml || nextHtml, {
          ts: saved.updatedAt ? Date.parse(saved.updatedAt) : undefined,
        });
      }
      setSavedNotesDone(true);
    } catch {}
  };

  if (locked) {
    return (
      <div
        style={{
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          padding: 24,
          textAlign: "center",
          gap: 14,
        }}
      >
        <div
          style={{
            width: 56,
            height: 56,
            borderRadius: 16,
            background: "rgba(168,85,247,0.14)",
            color: "#c084fc",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Lock size={25} />
        </div>
        <div>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: "var(--text)" }}>
            Video Quiz — Paid Pass Feature
          </h3>
          <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--muted)", maxWidth: 310 }}>
            Extract every question solved by the teacher across the whole lecture (with solutions &amp; clickable timestamps) or generate chapter MCQs.
          </p>
        </div>
        <Link href="/my-passes" className="sp-btn sp-btn-primary">
          Unlock Pass
        </Link>
      </div>
    );
  }

  // Show live scanning banner if extracting solved questions
  if (loading) {
    return (
      <div
        style={{
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          padding: 24,
          textAlign: "center",
          gap: 14,
        }}
      >
        <div
          style={{
            width: 52,
            height: 52,
            borderRadius: 16,
            background: "rgba(168,85,247,0.16)",
            color: "#c084fc",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Loader2 size={24} className="animate-spin" />
        </div>
        <div>
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: "var(--text)" }}>
            {mode === "solved" ? "Extracting Teacher's Questions" : "Building Concept Quiz"}
          </h3>
          <p style={{ margin: "6px 0 0", fontSize: 12, color: "#c084fc", maxWidth: 310 }}>
            {scanProgress || "Reading lecture..."}
          </p>
        </div>
        {questions.length > 0 && (
          <button
            type="button"
            onClick={() => {
              stopScanRef.current = true;
              setLoading(false);
            }}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "8px 14px",
              borderRadius: 9,
              border: "1px solid rgba(16,185,129,0.4)",
              background: "rgba(16,185,129,0.15)",
              color: "#34d399",
              fontWeight: 700,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            <Square size={12} /> Stop &amp; Start Quiz ({questions.length} ready)
          </button>
        )}
      </div>
    );
  }

  if (!questions.length) {
    return (
      <div
        style={{
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          padding: 20,
          textAlign: "center",
          gap: 14,
        }}
      >
        <div
          style={{
            width: 54,
            height: 54,
            borderRadius: 16,
            background: "rgba(168,85,247,0.14)",
            color: "#c084fc",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <HelpCircle size={25} />
        </div>
        <div>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: "var(--text)" }}>Lecture Practice Quiz</h3>
          <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--muted)", maxWidth: 310 }}>
            Extract <b>all questions solved by the teacher</b> in <b>{videoTitle || "this video"}</b> (with solutions), or generate chapter MCQs.
          </p>
        </div>

        {/* Mode selector cards */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, width: "100%", maxWidth: 340 }}>
          <button
            type="button"
            onClick={() => setMode("solved")}
            style={{
              padding: "10px 8px",
              borderRadius: 10,
              border: mode === "solved" ? "1.5px solid #a855f7" : "1px solid var(--border)",
              background: mode === "solved" ? "rgba(168,85,247,0.16)" : "var(--surface-2)",
              color: "var(--text)",
              textAlign: "left",
              cursor: "pointer",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, fontWeight: 800, color: "#c084fc" }}>
              <ListChecks size={13} /> All Solved Qs
            </div>
            <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 3 }}>
              No cap · Full video PYQs + timestamps
            </div>
          </button>

          <button
            type="button"
            onClick={() => setMode("concept")}
            style={{
              padding: "10px 8px",
              borderRadius: 10,
              border: mode === "concept" ? "1.5px solid #10b981" : "1px solid var(--border)",
              background: mode === "concept" ? "rgba(16,185,129,0.14)" : "var(--surface-2)",
              color: "var(--text)",
              textAlign: "left",
              cursor: "pointer",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, fontWeight: 800, color: "#34d399" }}>
              <Sparkles size={13} /> Concept Quiz
            </div>
            <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 3 }}>
              8 MCQs from {activeChapter ? "chapter" : "theory"}
            </div>
          </button>
        </div>

        {err && <p style={{ margin: 0, fontSize: 12, color: "#f87171" }}>{err}</p>}
        <button
          type="button"
          onClick={() => void generate(mode)}
          disabled={loading || cooldown > 0}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            padding: "10px 18px",
            borderRadius: 10,
            border: "none",
            background: mode === "solved" ? "#9333ea" : "#10b981",
            color: "#fff",
            fontWeight: 700,
            fontSize: 13,
            cursor: loading || cooldown > 0 ? "not-allowed" : "pointer",
            opacity: loading || cooldown > 0 ? 0.65 : 1,
          }}
        >
          <RotateCw size={14} />
          {cooldown > 0
            ? `Wait ${Math.floor(cooldown / 60)}:${String(cooldown % 60).padStart(2, "0")}`
            : mode === "solved"
              ? "Extract All Solved Questions"
              : "Generate 8 Concept Questions"}
        </button>
      </div>
    );
  }

  if (submitted) {
    const score = questions.filter((q) => q.userAnswer === q.correctAnswer).length;
    const wrongCount = questions.length - score;
    return (
      <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0, overflowY: "auto", padding: 14, gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexShrink: 0, flexWrap: "wrap" }}>
          <div>
            <div style={{ fontSize: 15, fontWeight: 800, color: "var(--text)" }}>
              Score: {score} / {questions.length}
            </div>
            <div style={{ fontSize: 11, color: "var(--muted)" }}>
              {mode === "solved" ? "All teacher-solved questions" : "Concept quiz"} · Review solutions &amp; timestamps
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => void saveQuestionsToNotes(wrongCount > 0)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "5px 9px",
                borderRadius: 8,
                border: "1px solid rgba(59,130,246,0.35)",
                background: "rgba(59,130,246,0.12)",
                color: "#60a5fa",
                fontSize: 11,
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              {savedNotesDone ? <Check size={12} /> : <BookmarkPlus size={12} />}
              {savedNotesDone ? "Saved to Notes" : wrongCount > 0 ? `Save ${wrongCount} Missed to Notes` : "Save All to Notes"}
            </button>
            <button
              type="button"
              onClick={() => {
                setQuestions([]);
                setSubmitted(false);
                try {
                  localStorage.removeItem(quizStorageKey(videoId));
                } catch {}
              }}
              style={{
                padding: "5px 9px",
                borderRadius: 8,
                border: "1px solid var(--border)",
                background: "var(--surface-2)",
                color: "var(--text)",
                fontSize: 11,
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              New Quiz
            </button>
          </div>
        </div>

        {notice && (
          <div style={{ fontSize: 11, padding: "7px 10px", borderRadius: 8, background: "rgba(251,191,36,0.12)", color: "#fbbf24", flexShrink: 0 }}>
            {notice}
          </div>
        )}

        {questions.map((q, qi) => {
          const right = q.userAnswer === q.correctAnswer;
          return (
            <div
              key={qi}
              style={{
                flexShrink: 0,
                padding: 12,
                borderRadius: 12,
                border: `1px solid ${right ? "rgba(16,185,129,0.35)" : "rgba(244,63,94,0.35)"}`,
                background: "var(--surface-2)",
              }}
            >
              <div style={{ display: "flex", gap: 8, alignItems: "flex-start", justifyContent: "space-between" }}>
                <div style={{ display: "flex", gap: 8, alignItems: "flex-start", flex: 1 }}>
                  {right ? <CheckCircle2 size={16} style={{ color: "#34d399", marginTop: 2, flexShrink: 0 }} /> : <XCircle size={16} style={{ color: "#f87171", marginTop: 2, flexShrink: 0 }} />}
                  <div style={{ fontSize: 12.5, fontWeight: 700, color: "var(--text)" }}>
                    {qi + 1}. <MathText html={q.question} />
                  </div>
                </div>
                {q.time !== undefined && q.timeStr && onSeekTo && (
                  <button
                    type="button"
                    onClick={() => onSeekTo(q.time!)}
                    title="Jump to where teacher solved this question"
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      padding: "2px 7px",
                      borderRadius: 6,
                      border: "1px solid rgba(16,185,129,0.35)",
                      background: "rgba(16,185,129,0.14)",
                      color: "#34d399",
                      fontFamily: "monospace",
                      fontSize: 10.5,
                      fontWeight: 700,
                      cursor: "pointer",
                      flexShrink: 0,
                    }}
                  >
                    <Play size={9} /> {q.timeStr}
                  </button>
                )}
              </div>
              <div style={{ fontSize: 11.5, color: "#34d399", marginTop: 6 }}>
                Correct: <MathText html={q.options[q.correctAnswer] || ""} />
              </div>
              {!right && q.userAnswer !== undefined && (
                <div style={{ fontSize: 11.5, color: "#f87171", marginTop: 2 }}>
                  Your answer: <MathText html={q.options[q.userAnswer] || ""} />
                </div>
              )}
              {q.explanation && (
                <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 6, lineHeight: 1.5 }}>
                  <MathText html={q.explanation} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  const cur = questions[idx];
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0, padding: 14, gap: 10 }}>
      {notice && (
        <div style={{ fontSize: 11, padding: "6px 9px", borderRadius: 8, background: "rgba(251,191,36,0.12)", color: "#fbbf24", flexShrink: 0 }}>
          {notice}
        </div>
      )}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11, color: "var(--muted)", fontWeight: 700, flexShrink: 0 }}>
        <span>
          Question {idx + 1} of {questions.length}
        </span>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {cur.time !== undefined && cur.timeStr && onSeekTo && (
            <button
              type="button"
              onClick={() => onSeekTo(cur.time!)}
              title="Jump to teacher explanation in video"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "2px 7px",
                borderRadius: 6,
                border: "1px solid rgba(16,185,129,0.35)",
                background: "rgba(16,185,129,0.14)",
                color: "#34d399",
                fontFamily: "monospace",
                fontSize: 10.5,
                cursor: "pointer",
              }}
            >
              <Play size={9} /> {cur.timeStr}
            </button>
          )}
          <span>{questions.filter((q) => q.userAnswer !== undefined).length} answered</span>
          <button
            type="button"
            onClick={() => {
              setQuestions([]);
              try {
                localStorage.removeItem(quizStorageKey(videoId));
              } catch {}
            }}
            style={{ border: "none", background: "transparent", color: "var(--muted)", fontSize: 10.5, cursor: "pointer", textDecoration: "underline", padding: 0 }}
          >
            Reset
          </button>
        </div>
      </div>

      {/* Question palette strip when extracted set is large */}
      {questions.length > 5 && (
        <div style={{ display: "flex", gap: 4, overflowX: "auto", paddingBottom: 2, flexShrink: 0 }}>
          {questions.map((q, qi) => {
            const active = qi === idx;
            const answered = q.userAnswer !== undefined;
            return (
              <button
                key={qi}
                type="button"
                onClick={() => setIdx(qi)}
                style={{
                  minWidth: 26,
                  height: 24,
                  borderRadius: 6,
                  border: active ? "1.5px solid #a855f7" : "1px solid var(--border)",
                  background: active
                    ? "rgba(168,85,247,0.22)"
                    : answered
                      ? "rgba(16,185,129,0.18)"
                      : "var(--surface-2)",
                  color: active ? "#c084fc" : answered ? "#34d399" : "var(--muted)",
                  fontSize: 10.5,
                  fontWeight: 700,
                  cursor: "pointer",
                  flexShrink: 0,
                }}
              >
                {qi + 1}
              </button>
            );
          })}
        </div>
      )}

      <div style={{ fontSize: 13.5, fontWeight: 700, color: "var(--text)", lineHeight: 1.45, flexShrink: 0 }}>
        <MathText html={cur.question} />
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 8, flex: 1, minHeight: 0, overflowY: "auto" }}>
        {cur.options.map((opt, oi) => {
          const picked = cur.userAnswer === oi;
          return (
            <button
              key={oi}
              type="button"
              onClick={() =>
                setQuestions((all) => all.map((item, i) => (i === idx ? { ...item, userAnswer: oi } : item)))
              }
              style={{
                flexShrink: 0,
                textAlign: "left",
                padding: "10px 12px",
                borderRadius: 10,
                border: picked ? "1px solid #a855f7" : "1px solid var(--border)",
                background: picked ? "rgba(168,85,247,0.16)" : "var(--surface-2)",
                color: "var(--text)",
                fontSize: 12.5,
                cursor: "pointer",
                display: "flex",
                gap: 6,
              }}
            >
              <b>{String.fromCharCode(65 + oi)}.</b>
              <span style={{ flex: 1 }}>
                <MathText html={opt} />
              </span>
            </button>
          );
        })}
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexShrink: 0 }}>
        <button
          type="button"
          disabled={idx === 0}
          onClick={() => setIdx((n) => Math.max(0, n - 1))}
          className="sp-btn"
          style={{ opacity: idx === 0 ? 0.4 : 1 }}
        >
          Previous
        </button>
        <div style={{ display: "flex", gap: 6 }}>
          {idx < questions.length - 1 && (
            <button type="button" onClick={() => setSubmitted(true)} className="sp-btn">
              Submit Now
            </button>
          )}
          {idx < questions.length - 1 ? (
            <button type="button" onClick={() => setIdx((n) => n + 1)} className="sp-btn sp-btn-primary">
              Next
            </button>
          ) : (
            <button type="button" onClick={() => setSubmitted(true)} className="sp-btn sp-btn-primary">
              Submit Quiz
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
