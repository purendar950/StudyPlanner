"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, HelpCircle, Lock, RotateCw, XCircle } from "lucide-react";
import { generateCourseQuiz, type CourseQuizQuestion } from "@/lib/courses-client";

type QuizItem = CourseQuizQuestion & { userAnswer?: number };

export function CourseQuizTab({
  enrollmentId,
  videoId,
  videoTitle,
  videoDescription,
  activeChapter,
  isPaid,
}: {
  enrollmentId: string;
  videoId: string;
  videoTitle: string;
  videoDescription: string;
  activeChapter: string;
  isPaid: boolean;
}) {
  const [questions, setQuestions] = useState<QuizItem[]>([]);
  const [idx, setIdx] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [locked, setLocked] = useState(!isPaid);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    setLocked(!isPaid);
  }, [isPaid]);

  useEffect(() => {
    setQuestions([]);
    setIdx(0);
    setSubmitted(false);
    setErr("");
    try {
      const ts = Number(localStorage.getItem(`sp_course_quiz_${videoId}`) || 0);
      const rem = Math.max(0, Math.ceil((180000 - (Date.now() - ts)) / 1000));
      setCooldown(rem);
    } catch {
      setCooldown(0);
    }
  }, [videoId]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearInterval(t);
  }, [cooldown]);

  const generate = async () => {
    if (cooldown > 0 || loading) return;
    if (!isPaid) {
      setLocked(true);
      return;
    }
    setLoading(true);
    setErr("");
    try {
      const res = await generateCourseQuiz({
        enrollmentId,
        videoId,
        videoTitle,
        videoDescription,
        activeChapter,
      });
      setQuestions((res.questions || []).slice(0, 5));
      setIdx(0);
      setSubmitted(false);
      setCooldown(180);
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
    }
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
          <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--muted)", maxWidth: 300 }}>
            Generate instant 5-MCQ concept checks directly from any YouTube lecture or subchapter.
          </p>
        </div>
        <Link href="/my-passes" className="sp-btn sp-btn-primary">
          Unlock Pass
        </Link>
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
          <HelpCircle size={26} />
        </div>
        <div>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: "var(--text)" }}>Lecture Practice Quiz</h3>
          <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--muted)", maxWidth: 300 }}>
            Test yourself with 5 MCQs generated from <b>{activeChapter || videoTitle || "this lecture"}</b>.
          </p>
        </div>
        {err && <p style={{ margin: 0, fontSize: 12, color: "#f87171" }}>{err}</p>}
        <button
          type="button"
          onClick={() => void generate()}
          disabled={loading || cooldown > 0}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            padding: "10px 18px",
            borderRadius: 10,
            border: "none",
            background: "#9333ea",
            color: "#fff",
            fontWeight: 700,
            fontSize: 13,
            cursor: loading || cooldown > 0 ? "not-allowed" : "pointer",
            opacity: loading || cooldown > 0 ? 0.65 : 1,
          }}
        >
          <RotateCw size={14} className={loading ? "animate-spin" : ""} />
          {loading
            ? "Generating 5 Questions..."
            : cooldown > 0
              ? `Next quiz in ${Math.floor(cooldown / 60)}:${String(cooldown % 60).padStart(2, "0")}`
              : "Generate 5-Question Quiz"}
        </button>
      </div>
    );
  }

  if (submitted) {
    const score = questions.filter((q) => q.userAnswer === q.correctAnswer).length;
    return (
      <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0, overflowY: "auto", padding: 14, gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexShrink: 0 }}>
          <div>
            <div style={{ fontSize: 15, fontWeight: 800, color: "var(--text)" }}>
              Score: {score} / {questions.length}
            </div>
            <div style={{ fontSize: 11, color: "var(--muted)" }}>Review answers &amp; explanations</div>
          </div>
          <button
            type="button"
            disabled={cooldown > 0 || loading}
            onClick={() => void generate()}
            style={{
              padding: "6px 12px",
              borderRadius: 8,
              border: "1px solid var(--border)",
              background: "var(--surface-2)",
              color: "var(--text)",
              fontSize: 11,
              fontWeight: 700,
              cursor: cooldown > 0 ? "not-allowed" : "pointer",
            }}
          >
            {cooldown > 0 ? `${Math.floor(cooldown / 60)}:${String(cooldown % 60).padStart(2, "0")}` : "New Quiz"}
          </button>
        </div>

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
              <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
                {right ? <CheckCircle2 size={16} style={{ color: "#34d399", marginTop: 2 }} /> : <XCircle size={16} style={{ color: "#f87171", marginTop: 2 }} />}
                <div style={{ fontSize: 12.5, fontWeight: 700, color: "var(--text)" }}>
                  {qi + 1}. {q.question}
                </div>
              </div>
              <div style={{ fontSize: 11.5, color: "#34d399", marginTop: 6 }}>
                Correct: {q.options[q.correctAnswer]}
              </div>
              {!right && q.userAnswer !== undefined && (
                <div style={{ fontSize: 11.5, color: "#f87171", marginTop: 2 }}>
                  Your answer: {q.options[q.userAnswer]}
                </div>
              )}
              {q.explanation && (
                <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 6 }}>{q.explanation}</div>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  const cur = questions[idx];
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0, padding: 14, gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "var(--muted)", fontWeight: 700, flexShrink: 0 }}>
        <span>
          Question {idx + 1} of {questions.length}
        </span>
        <span>{questions.filter((q) => q.userAnswer !== undefined).length} answered</span>
      </div>
      <div style={{ fontSize: 13.5, fontWeight: 700, color: "var(--text)", lineHeight: 1.45, flexShrink: 0 }}>{cur.question}</div>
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
              }}
            >
              <b style={{ marginRight: 8 }}>{String.fromCharCode(65 + oi)}.</b>
              {opt}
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
  );
}
