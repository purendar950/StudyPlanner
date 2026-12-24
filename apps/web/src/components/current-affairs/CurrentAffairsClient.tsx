"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Award,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Globe,
  Lightbulb,
  Play,
  RotateCcw,
  Rocket,
  Shield,
  Sparkles,
  Target,
  Trophy,
  X,
  XCircle,
} from "lucide-react";
import {
  CURRENT_AFFAIRS_QUIZZES,
  CURRENT_AFFAIRS_TOTAL_QUESTIONS,
  getCurrentAffairsQuiz,
  type CurrentAffairsIcon,
  type CurrentAffairsQuestion,
  type CurrentAffairsQuiz,
} from "@/data/current-affairs";
import { recordRecentVisit } from "@/lib/recent-tracker";

const PROGRESS_KEY = "sp_ca_progress_v1";
const OPTION_LETTERS = ["A", "B", "C", "D"] as const;

const QUIZ_ICONS: Record<CurrentAffairsIcon, typeof Award> = {
  award: Award,
  trophy: Trophy,
  globe: Globe,
  shield: Shield,
  rocket: Rocket,
};

interface QuizProgress {
  attempts: number;
  bestCorrect: number;
  bestTotal: number;
  bestPct: number;
  lastPct: number;
  lastAt: number;
}

type ProgressMap = Record<string, QuizProgress>;

interface ResultInfo {
  quizId: string;
  correct: number;
  total: number;
  pct: number;
  elapsedSec: number;
}

type Screen = "hub" | "quiz" | "result" | "study";

function loadProgress(): ProgressMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(PROGRESS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as ProgressMap;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveProgress(next: ProgressMap) {
  try {
    window.localStorage.setItem(PROGRESS_KEY, JSON.stringify(next));
  } catch {}
}

function formatDuration(totalSeconds: number): string {
  const sec = Math.max(0, Math.round(totalSeconds));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m === 0) return `${s}s`;
  return `${m}m ${s}s`;
}

function resultMessage(pct: number): string {
  if (pct >= 90) return "Outstanding! You have mastered this topic. Revise the solutions once to lock in every fact.";
  if (pct >= 75) return "Great job! Read the detailed solutions for the questions you missed and try again for a perfect score.";
  if (pct >= 50) return "Good effort. Go through the detailed solutions below, then retry the quiz to improve your score.";
  return "Keep practising. Use Study Mode to read every question with its solution once, then attempt the quiz again.";
}

function ReviewCard({
  quiz,
  question,
  index,
  selected,
  study = false,
}: {
  quiz: CurrentAffairsQuiz;
  question: CurrentAffairsQuestion;
  index: number;
  selected?: number;
  study?: boolean;
}) {
  const isCorrect = selected !== undefined && selected === question.answer;
  const Icon = QUIZ_ICONS[quiz.icon];

  return (
    <article className="ca-review-item">
      <div className="ca-review-head">
        <span className="ca-review-num">
          <Icon size={14} /> Q{index + 1}
        </span>
        {study ? (
          <span className="ca-chip">Answer + Solution</span>
        ) : (
          <span className={`ca-chip ${isCorrect ? "ok" : "bad"}`}>
            {isCorrect ? "Correct" : "Incorrect"}
          </span>
        )}
      </div>
      <div className="ca-review-q">{question.q}</div>
      <div className="ca-review-opts">
        {question.options.map((opt, i) => {
          const isAnswer = i === question.answer;
          const isSelected = selected === i;
          const cls = isAnswer ? "is-correct" : isSelected ? "is-wrong" : "";
          return (
            <div key={i} className={`ca-review-opt ${cls}`}>
              <span className="ca-opt-letter">{OPTION_LETTERS[i]}</span>
              <span className="ca-review-opt-text">{opt}</span>
              {isAnswer && <Check size={16} aria-hidden="true" />}
              {isSelected && !isAnswer && <X size={16} aria-hidden="true" />}
            </div>
          );
        })}
      </div>
      {!study && (
        <div className="ca-review-answerline">
          {selected !== undefined ? (
            <>
              <span>
                Your answer: <b>{OPTION_LETTERS[selected]}. {question.options[selected]}</b>
              </span>
              <span>
                Correct answer: <b>{OPTION_LETTERS[question.answer]}. {question.options[question.answer]}</b>
              </span>
            </>
          ) : (
            <span>
              Correct answer: <b>{OPTION_LETTERS[question.answer]}. {question.options[question.answer]}</b>
            </span>
          )}
        </div>
      )}
      <div className="ca-solution">
        <div className="ca-sol-head">
          <Lightbulb size={15} /> Detailed Solution
        </div>
        <div className="ca-sol-body">{question.solution}</div>
      </div>
    </article>
  );
}

export function CurrentAffairsClient() {
  const [screen, setScreen] = useState<Screen>("hub");
  const [activeQuizId, setActiveQuizId] = useState<string | null>(null);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [progress, setProgress] = useState<ProgressMap>({});
  const [resultInfo, setResultInfo] = useState<ResultInfo | null>(null);
  const startedAtRef = useRef<number>(0);

  const activeQuiz = activeQuizId ? getCurrentAffairsQuiz(activeQuizId) || null : null;

  useEffect(() => {
    setProgress(loadProgress());
    recordRecentVisit({
      id: "current-affairs",
      title: "CURRENT AFFAIRS 2026 (5 QUIZZES)",
      subtitle: "Current Affairs",
      href: "/current-affairs",
      board: "ssc",
      kind: "tool",
      icon: "globe",
    });
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") window.scrollTo(0, 0);
  }, [screen]);

  const startQuiz = useCallback((quizId: string) => {
    const quiz = getCurrentAffairsQuiz(quizId);
    if (!quiz) return;
    setActiveQuizId(quizId);
    setAnswers({});
    setQuestionIndex(0);
    setResultInfo(null);
    startedAtRef.current = Date.now();
    setScreen("quiz");
    window.scrollTo(0, 0);
  }, []);

  const openStudy = useCallback((quizId: string) => {
    setActiveQuizId(quizId);
    setScreen("study");
    window.scrollTo(0, 0);
  }, []);

  const goToHub = useCallback(() => {
    setScreen("hub");
    setActiveQuizId(null);
    setAnswers({});
    setQuestionIndex(0);
    setResultInfo(null);
    window.scrollTo(0, 0);
  }, []);

  const exitFromQuiz = useCallback(() => {
    if (Object.keys(answers).length > 0) {
      const ok = window.confirm("Exit this quiz? Your current attempt will be lost.");
      if (!ok) return;
    }
    goToHub();
  }, [answers, goToHub]);

  const selectOption = useCallback(
    (optionIndex: number) => {
      if (!activeQuiz) return;
      if (answers[questionIndex] !== undefined) return;
      setAnswers((prev) => ({ ...prev, [questionIndex]: optionIndex }));
    },
    [activeQuiz, answers, questionIndex]
  );

  const finishQuiz = useCallback(() => {
    if (!activeQuiz) return;
    const total = activeQuiz.questions.length;
    const correct = activeQuiz.questions.reduce(
      (count, q, i) => count + (answers[i] === q.answer ? 1 : 0),
      0
    );
    const pct = Math.round((correct / total) * 100);
    const elapsedSec = Math.max(1, Math.round((Date.now() - (startedAtRef.current || Date.now())) / 1000));

    setProgress((prev) => {
      const old = prev[activeQuiz.id];
      const oldBestPct = old?.bestPct ?? -1;
      const isNewBest = pct > oldBestPct;
      const next: ProgressMap = {
        ...prev,
        [activeQuiz.id]: {
          attempts: (old?.attempts ?? 0) + 1,
          bestCorrect: isNewBest ? correct : old?.bestCorrect ?? correct,
          bestTotal: total,
          bestPct: isNewBest ? pct : old?.bestPct ?? pct,
          lastPct: pct,
          lastAt: Date.now(),
        },
      };
      saveProgress(next);
      return next;
    });

    setResultInfo({ quizId: activeQuiz.id, correct, total, pct, elapsedSec });
    setScreen("result");
    window.scrollTo(0, 0);
  }, [activeQuiz, answers]);

  const nextQuestion = useCallback(() => {
    if (!activeQuiz) return;
    if (answers[questionIndex] === undefined) return;
    if (questionIndex < activeQuiz.questions.length - 1) {
      setQuestionIndex((i) => i + 1);
      window.scrollTo(0, 0);
    } else {
      finishQuiz();
    }
  }, [activeQuiz, answers, finishQuiz, questionIndex]);

  const resetAllProgress = useCallback(() => {
    if (!window.confirm("Reset all Current Affairs quiz progress on this device?")) return;
    setProgress({});
    try {
      window.localStorage.removeItem(PROGRESS_KEY);
    } catch {}
  }, []);

  const attemptedCount = useMemo(
    () => CURRENT_AFFAIRS_QUIZZES.filter((q) => (progress[q.id]?.attempts ?? 0) > 0).length,
    [progress]
  );

  const avgBestPct = useMemo(() => {
    const attempted = CURRENT_AFFAIRS_QUIZZES.map((q) => progress[q.id]).filter(
      (p): p is QuizProgress => Boolean(p && p.attempts > 0)
    );
    if (attempted.length === 0) return null;
    return Math.round(attempted.reduce((sum, p) => sum + p.bestPct, 0) / attempted.length);
  }, [progress]);

  // ───────────────────────────── HUB ─────────────────────────────
  if (screen === "hub") {
    return (
      <div className="sp-container ca-page">
        <div className="ca-topbar">
          <div className="ca-topbar-left">
            <Link href="/" className="sp-btn ca-back-btn">
              <ArrowLeft size={15} /> Home
            </Link>
            <div className="ca-brand">
              <span className="ca-brand-ico" aria-hidden="true">
                <Globe size={19} />
              </span>
              <div>
                <h1>Current Affairs 2026</h1>
                <p>5 Topic Quizzes · {CURRENT_AFFAIRS_TOTAL_QUESTIONS} MCQs with Detailed Solutions</p>
              </div>
            </div>
          </div>
          <div className="ca-topbar-actions">
            <span className="ca-chip ok">
              <Sparkles size={13} /> RRB NTPC · SSC · Railway
            </span>
          </div>
        </div>

        <section className="ca-hero">
          <div className="ca-hero-ico" aria-hidden="true">
            <Globe size={30} />
          </div>
          <div className="ca-hero-text">
            <div className="ca-hero-kicker">GK · CURRENT AFFAIRS (TOPICS 01–05)</div>
            <h2>Awards, Sports, Summits, Defence &amp; Space — complete quiz pack</h2>
            <p>
              Every fact from the five Current Affairs topics is covered with 4-option MCQs, instant
              feedback and a detailed solution. Choose a quiz below, or open Study Mode to read all
              questions with answers first.
            </p>
            <div className="ca-hero-badges">
              <span className="ca-chip">
                <Target size={13} /> {CURRENT_AFFAIRS_QUIZZES.length} topic quizzes
              </span>
              <span className="ca-chip">
                <BookOpen size={13} /> {CURRENT_AFFAIRS_TOTAL_QUESTIONS} questions
              </span>
              <span className="ca-chip">
                <Lightbulb size={13} /> Detailed solution for every question
              </span>
            </div>
          </div>
        </section>

        <div className="ca-stats-grid">
          <div className="ca-stat">
            <span className="ca-stat-ico">
              <Target size={18} />
            </span>
            <div>
              <b>{CURRENT_AFFAIRS_QUIZZES.length}</b>
              <small>Topic Quizzes</small>
            </div>
          </div>
          <div className="ca-stat">
            <span className="ca-stat-ico">
              <BookOpen size={18} />
            </span>
            <div>
              <b>{CURRENT_AFFAIRS_TOTAL_QUESTIONS}</b>
              <small>MCQs + Solutions</small>
            </div>
          </div>
          <div className="ca-stat">
            <span className="ca-stat-ico">
              <CheckCircle2 size={18} />
            </span>
            <div>
              <b>
                {attemptedCount}/{CURRENT_AFFAIRS_QUIZZES.length}
              </b>
              <small>Quizzes Attempted</small>
            </div>
          </div>
          <div className="ca-stat">
            <span className="ca-stat-ico">
              <Trophy size={18} />
            </span>
            <div>
              <b>{avgBestPct === null ? "—" : `${avgBestPct}%`}</b>
              <small>Average Best Score</small>
            </div>
          </div>
        </div>

        <div className="ca-sec-head">
          <div>
            <h2>Choose a Quiz</h2>
            <p>Each quiz is self-paced with instant answers and detailed explanations.</p>
          </div>
          {attemptedCount > 0 && (
            <button type="button" className="sp-btn ca-btn-sm" onClick={resetAllProgress}>
              <RotateCcw size={14} /> Reset Progress
            </button>
          )}
        </div>

        <div className="ca-quiz-list">
          {CURRENT_AFFAIRS_QUIZZES.map((quiz) => {
            const Icon = QUIZ_ICONS[quiz.icon];
            const p = progress[quiz.id];
            const attempts = p?.attempts ?? 0;
            return (
              <div key={quiz.id} className={`ca-quiz-card ca-tone-border-${quiz.tone}`}>
                <div className={`ca-quiz-icon ca-tone-${quiz.tone}`} aria-hidden="true">
                  <Icon size={23} />
                </div>
                <div className="ca-quiz-body">
                  <div className="ca-quiz-top">
                    <span className="ca-quiz-num">Quiz {quiz.number}</span>
                    <span className="ca-chip">{quiz.questions.length} MCQs</span>
                    <span className="ca-chip">Detailed Solutions</span>
                    {attempts > 0 && (
                      <span className="ca-chip ok">
                        <Trophy size={12} /> Best {p.bestPct}%
                      </span>
                    )}
                  </div>
                  <h3>{quiz.title}</h3>
                  <p>{quiz.subtitle}</p>
                  {attempts > 0 && p && (
                    <div className="ca-quiz-progress">
                      <div className="ca-bar">
                        <span style={{ width: `${p.bestPct}%` }} />
                      </div>
                      <small>
                        Last score {p.lastPct}% · {attempts} {attempts === 1 ? "attempt" : "attempts"}
                      </small>
                    </div>
                  )}
                  <div className="ca-quiz-actions">
                    <button
                      type="button"
                      className="sp-btn sp-btn-primary ca-btn-sm"
                      onClick={() => startQuiz(quiz.id)}
                    >
                      <Play size={14} /> {attempts > 0 ? "Retry Quiz" : "Start Quiz"}
                    </button>
                    <button type="button" className="sp-btn ca-btn-sm" onClick={() => openStudy(quiz.id)}>
                      <BookOpen size={14} /> Study All Q&amp;A
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <p className="ca-source-note">
          Based on <b>MATHS MANIA GK 27 Topics — Current Affairs (Topics 01–05)</b>. Every fact is
          covered: Awards 2026 · Sports 2026 · Summits, Reports &amp; Days · Defence &amp;
          Appointments · Space, Missiles &amp; Technology.
        </p>
      </div>
    );
  }

  if (!activeQuiz) {
    // Safety fallback if the active quiz id is missing.
    return (
      <div className="sp-container ca-page">
        <div className="sp-card" style={{ textAlign: "center", padding: 28 }}>
          <p style={{ marginTop: 0 }}>Quiz not found.</p>
          <button type="button" className="sp-btn sp-btn-primary" onClick={goToHub}>
            <ArrowLeft size={15} /> All Quizzes
          </button>
        </div>
      </div>
    );
  }

  const QuizIcon = QUIZ_ICONS[activeQuiz.icon];
  const total = activeQuiz.questions.length;

  // ───────────────────────────── QUIZ ─────────────────────────────
  if (screen === "quiz") {
    const currentQ = activeQuiz.questions[questionIndex];
    const currentAnswer = answers[questionIndex];
    const hasAnswered = currentAnswer !== undefined;
    const isCorrect = hasAnswered && currentAnswer === currentQ.answer;
    const isLast = questionIndex === total - 1;
    const answeredCount = Object.keys(answers).length;
    const correctCount = activeQuiz.questions.reduce(
      (count, q, i) => count + (answers[i] === q.answer ? 1 : 0),
      0
    );
    const progressPct = Math.round(((questionIndex + (hasAnswered ? 1 : 0)) / total) * 100);

    return (
      <div className="sp-container ca-page">
        <div className="ca-topbar">
          <div className="ca-topbar-left">
            <button type="button" className="sp-btn ca-back-btn" onClick={exitFromQuiz}>
              <ArrowLeft size={15} /> All Quizzes
            </button>
            <div className="ca-brand">
              <span className={`ca-brand-ico ca-tone-${activeQuiz.tone}`} aria-hidden="true">
                <QuizIcon size={19} />
              </span>
              <div>
                <h1>{activeQuiz.title}</h1>
                <p>
                  Quiz {activeQuiz.number} of {CURRENT_AFFAIRS_QUIZZES.length} · Self-paced · Instant
                  solutions
                </p>
              </div>
            </div>
          </div>
          <div className="ca-topbar-actions">
            <span className="ca-chip ok">
              <CheckCircle2 size={13} /> {correctCount} correct
            </span>
            <span className="ca-chip bad">
              <XCircle size={13} /> {Math.max(0, answeredCount - correctCount)} wrong
            </span>
          </div>
        </div>

        <div className="ca-quiz-shell">
          <div className="ca-progress-row">
            <span>
              Question <b>{questionIndex + 1}</b> of <b>{total}</b>
            </span>
            <span>{answeredCount} answered</span>
          </div>
          <div
            className="ca-bar ca-bar-lg"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progressPct}
            aria-label="Quiz progress"
          >
            <span style={{ width: `${progressPct}%` }} />
          </div>

          <div className="sp-card ca-question-card">
            <div className="ca-q-kicker">
              <span>{activeQuiz.shortTitle}</span>
              <span className="ca-q-dot">•</span>
              <span>Question {questionIndex + 1}</span>
            </div>
            <h2 className="ca-q-text">{currentQ.q}</h2>

            <div className="ca-options" role="group" aria-label="Answer options">
              {currentQ.options.map((opt, i) => {
                const isSelected = currentAnswer === i;
                const isAnswer = i === currentQ.answer;
                let cls = "";
                if (hasAnswered) {
                  if (isAnswer) cls = "is-correct";
                  else if (isSelected) cls = "is-wrong";
                  else cls = "is-dim";
                }
                return (
                  <button
                    key={i}
                    type="button"
                    className={`ca-option ${cls}`}
                    disabled={hasAnswered}
                    onClick={() => selectOption(i)}
                    aria-pressed={isSelected}
                  >
                    <span className="ca-opt-letter">{OPTION_LETTERS[i]}</span>
                    <span className="ca-opt-text">{opt}</span>
                    {hasAnswered && isAnswer && <CheckCircle2 size={18} className="ca-opt-mark" />}
                    {hasAnswered && isSelected && !isAnswer && <XCircle size={18} className="ca-opt-mark" />}
                  </button>
                );
              })}
            </div>

            {hasAnswered && (
              <div className={`ca-solution ${isCorrect ? "ok" : "bad"}`} aria-live="polite">
                <div className="ca-sol-head">
                  {isCorrect ? (
                    <>
                      <CheckCircle2 size={16} /> Correct!
                    </>
                  ) : (
                    <>
                      <XCircle size={16} /> Incorrect — correct answer: {OPTION_LETTERS[currentQ.answer]}.{" "}
                      {currentQ.options[currentQ.answer]}
                    </>
                  )}
                </div>
                <div className="ca-sol-body">
                  <b>Detailed solution: </b>
                  {currentQ.solution}
                </div>
              </div>
            )}

            <div className="ca-question-foot">
              <span className="ca-foot-hint">
                {hasAnswered
                  ? isLast
                    ? "You have reached the last question. View your result and detailed review."
                    : "Read the solution above, then move on to the next question."
                  : "Select one option to check your answer and see the detailed solution."}
              </span>
              <button
                type="button"
                className="sp-btn sp-btn-primary"
                disabled={!hasAnswered}
                onClick={nextQuestion}
              >
                {isLast ? "View Result" : "Next Question"} <ArrowRight size={15} />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ───────────────────────────── RESULT ─────────────────────────────
  if (screen === "result" && resultInfo) {
    const bestPct = progress[activeQuiz.id]?.bestPct ?? resultInfo.pct;
    const wrong = resultInfo.total - resultInfo.correct;
    return (
      <div className="sp-container ca-page">
        <div className="ca-topbar">
          <div className="ca-topbar-left">
            <button type="button" className="sp-btn ca-back-btn" onClick={goToHub}>
              <ArrowLeft size={15} /> All Quizzes
            </button>
            <div className="ca-brand">
              <span className={`ca-brand-ico ca-tone-${activeQuiz.tone}`} aria-hidden="true">
                <QuizIcon size={19} />
              </span>
              <div>
                <h1>{activeQuiz.title}</h1>
                <p>Quiz complete · Score, time and detailed review</p>
              </div>
            </div>
          </div>
        </div>

        <div className="ca-quiz-shell">
          <div className="sp-card ca-result-card">
            <div className={`ca-result-medal ca-tone-${activeQuiz.tone}`} aria-hidden="true">
              <Trophy size={30} />
            </div>
            <div className="ca-result-kicker">QUIZ COMPLETE</div>
            <h2>{activeQuiz.title}</h2>
            <div className="ca-result-score">
              {resultInfo.correct}
              <span> / {resultInfo.total}</span>
            </div>
            <div className="ca-result-pct">{resultInfo.pct}% accuracy</div>
            <p className="ca-result-msg">{resultMessage(resultInfo.pct)}</p>

            <div className="ca-result-stats">
              <div>
                <small>Correct</small>
                <b>{resultInfo.correct}</b>
              </div>
              <div>
                <small>Incorrect</small>
                <b>{wrong}</b>
              </div>
              <div>
                <small>
                  <Clock size={12} /> Time Taken
                </small>
                <b>{formatDuration(resultInfo.elapsedSec)}</b>
              </div>
              <div>
                <small>Best Score</small>
                <b>{bestPct}%</b>
              </div>
            </div>

            <div className="ca-result-actions">
              <button type="button" className="sp-btn sp-btn-primary" onClick={() => startQuiz(activeQuiz.id)}>
                <RotateCcw size={15} /> Retry Quiz
              </button>
              <button type="button" className="sp-btn" onClick={() => openStudy(activeQuiz.id)}>
                <BookOpen size={15} /> Study All Q&amp;A
              </button>
              <button type="button" className="sp-btn" onClick={goToHub}>
                <ArrowLeft size={15} /> All Quizzes
              </button>
            </div>
          </div>

          <div className="ca-sec-head" id="ca-review-start">
            <div>
              <h2>Answer Review &amp; Detailed Solutions</h2>
              <p>Every question with the correct option and a full explanation.</p>
            </div>
          </div>

          <div className="ca-review-list">
            {activeQuiz.questions.map((q, i) => (
              <ReviewCard
                key={q.id}
                quiz={activeQuiz}
                question={q}
                index={i}
                selected={answers[i]}
              />
            ))}
          </div>
        </div>
      </div>
    );
  }

  // ───────────────────────────── STUDY MODE ─────────────────────────────
  return (
    <div className="sp-container ca-page">
      <div className="ca-topbar">
        <div className="ca-topbar-left">
          <button type="button" className="sp-btn ca-back-btn" onClick={goToHub}>
            <ArrowLeft size={15} /> All Quizzes
          </button>
          <div className="ca-brand">
            <span className={`ca-brand-ico ca-tone-${activeQuiz.tone}`} aria-hidden="true">
              <QuizIcon size={19} />
            </span>
            <div>
              <h1>Study Mode — {activeQuiz.shortTitle}</h1>
              <p>{activeQuiz.title} · {total} questions with answers &amp; detailed solutions</p>
            </div>
          </div>
        </div>
        <div className="ca-topbar-actions">
          <button type="button" className="sp-btn sp-btn-primary ca-btn-sm" onClick={() => startQuiz(activeQuiz.id)}>
            <Play size={14} /> Take Quiz
          </button>
        </div>
      </div>

      <div className="ca-quiz-shell">
        <div className="ca-study-banner">
          <BookOpen size={18} />
          <span>
            Read each question, the highlighted correct option and the detailed solution. When you
            are ready, attempt the quiz to test yourself.
          </span>
        </div>

        <div className="ca-review-list">
          {activeQuiz.questions.map((q, i) => (
            <ReviewCard key={q.id} quiz={activeQuiz} question={q} index={i} study />
          ))}
        </div>

        <div className="ca-study-footer">
          <button type="button" className="sp-btn sp-btn-primary" onClick={() => startQuiz(activeQuiz.id)}>
            <Play size={15} /> Start Quiz — {total} Questions
          </button>
          <button type="button" className="sp-btn" onClick={goToHub}>
            <ArrowLeft size={15} /> All Quizzes
          </button>
        </div>
      </div>
    </div>
  );
}
