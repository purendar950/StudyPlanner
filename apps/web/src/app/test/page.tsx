"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Bookmark, CheckCircle2, Clock, Flag, Globe, Send, Trophy } from "lucide-react";
import { apiFetch, apiJson } from "@/lib/api";
import { spStore } from "@/lib/sp-store";
import { computeQuizScores, decodeResponseStream, encodeResponseStream } from "@/lib/stream-codec";
import { getLocalProfile } from "@/lib/supabase";
import type {
  AssembledQuiz,
  QuizQuestion,
  RankSummary,
  StoredResultRecord,
  TopperEntry,
} from "@/lib/types";
import { MathText, pickLang } from "@/components/MathText";

function normalizeSections(quiz: AssembledQuiz): { names: string[]; map: Record<string, QuizQuestion[]> } {
  const names = Object.keys(quiz.sections || {});
  const map: Record<string, QuizQuestion[]> = {};
  for (const name of names) {
    const val = quiz.sections[name];
    map[name] = Array.isArray(val) ? val : val.questions || [];
  }
  return { names, map };
}

function fmtTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`
    : `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function TestEngineInner() {
  const sp = useSearchParams();
  const quizId = sp.get("id") || "";
  const sectionParam = sp.get("section") || "";
  const isTcs = (sp.get("interface") || "").toLowerCase() === "tcs";
  const isReattempt = sp.get("mode") === "reattempt";
  const effectiveQuizId = sectionParam ? `${quizId}-${sectionParam.replace(/\s+/g, "").toLowerCase()}` : quizId;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [quiz, setQuiz] = useState<AssembledQuiz | null>(null);
  const [sectionNames, setSectionNames] = useState<string[]>([]);
  const [sections, setSections] = useState<Record<string, QuizQuestion[]>>({});
  const [activeSection, setActiveSection] = useState("");
  const [qIdx, setQIdx] = useState(0);

  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [marked, setMarked] = useState<Record<string, boolean>>({});
  const [qTime, setQTime] = useState<Record<string, number>>({});
  const [secTime, setSecTime] = useState<Record<string, number>>({});
  const [secondsLeft, setSecondsLeft] = useState(0);

  const [viewMode, setViewMode] = useState<"quiz" | "result" | "solution">("quiz");
  const [lang, setLang] = useState<"en" | "hi" | "bilingual">("en");
  const [resultRecord, setResultRecord] = useState<StoredResultRecord | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [savedQuids, setSavedQuids] = useState<Set<string>>(new Set());
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState("Wrong Answer");
  const [reportDetails, setReportDetails] = useState("");
  const [reportFile, setReportFile] = useState<File | null>(null);
  const [toast, setToast] = useState("");

  const answersRef = useRef(answers);
  const markedRef = useRef(marked);
  const qTimeRef = useRef(qTime);
  const secTimeRef = useRef(secTime);
  const secondsLeftRef = useRef(secondsLeft);
  answersRef.current = answers;
  markedRef.current = marked;
  qTimeRef.current = qTime;
  secTimeRef.current = secTime;
  secondsLeftRef.current = secondsLeft;

  const profile = typeof window !== "undefined" ? getLocalProfile() : null;
  const username = profile?.username || "Guest";
  const stateKey = `state_${username}_${effectiveQuizId}`;
  const resultKey = `result_${username}_${effectiveQuizId}`;
  const qsumKey = `qsum_${username}_${effectiveQuizId}`;

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(""), 2600);
  };

  useEffect(() => {
    let active = true;
    async function boot() {
      if (!quizId) {
        setError("Missing quiz ID.");
        setLoading(false);
        return;
      }
      if (!getLocalProfile()) {
        window.dispatchEvent(new Event("spOpenAuth"));
        setError("Please login to start or review this test.");
        setLoading(false);
        return;
      }

      await spStore.ready;
      try {
        const qs = sectionParam ? `?section=${encodeURIComponent(sectionParam)}` : "";
        const res = await apiFetch(`/quizzes/${encodeURIComponent(quizId)}${qs}`);
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.detail || `HTTP ${res.status}`);
        }
        const loaded = (await res.json()) as AssembledQuiz;
        if (!active) return;

        const { names, map } = normalizeSections(loaded);
        setQuiz(loaded);
        setSectionNames(names);
        setSections(map);
        setActiveSection(names[0] || "");
        const totalSec = Number(loaded.meta.duration_seconds || 900);

        if (isReattempt) {
          spStore.remove(resultKey);
          spStore.remove(stateKey);
        }

        // 1. Check local result first
        let savedRaw = !isReattempt ? spStore.get(resultKey) : null;
        const localStateRaw = spStore.get(stateKey);

        // 2. Cloud recovery if no local result and no in-progress state
        if (!savedRaw && !isReattempt && !localStateRaw) {
          const xAttempt = res.headers.get("X-SP-Attempt");
          if (xAttempt !== "0") {
            interface CloudAttemptResponse {
              found: boolean;
              atNo?: number;
              score?: number;
              correct?: number;
              wrong?: number;
              timeTaken?: number;
              responseStream?: string;
              sections?: Record<string, never>;
              createdAt?: string;
            }
            const cloud = await apiJson<CloudAttemptResponse>(
              `/attempts/latest?quiz_id=${encodeURIComponent(effectiveQuizId)}`
            ).catch((): CloudAttemptResponse => ({ found: false }));

            if (cloud.found && cloud.responseStream) {
              const dec = decodeResponseStream(cloud.responseStream, names, map);
              const computed = computeQuizScores(
                names,
                map,
                dec.answers,
                {},
                loaded.meta.qualifying_sections || []
              );
              const rankRes = await apiJson<RankSummary & { toppers: TopperEntry[] }>(
                `/attempts/rank-and-toppers?quiz_id=${encodeURIComponent(effectiveQuizId)}&score=${computed.totalMarks}&time_taken=${cloud.timeTaken || 0}&total_marks=${computed.maxTotalMarks}`
              );
              const rec: StoredResultRecord = {
                submitted: true,
                payload: {
                  name: username,
                  score: computed.totalMarks,
                  total: computed.maxTotalMarks,
                  correct: computed.totalCorrect,
                  wrong: computed.totalWrong,
                  timeTaken: cloud.timeTaken || 0,
                  quizId: effectiveQuizId,
                  attemptsKey: loaded.meta.attemptsKey || "default",
                  sections: computed.sectionalData,
                  responseStream: cloud.responseStream,
                  submittedAt: Date.now(),
                  atNo: cloud.atNo || null,
                  createdAt: cloud.createdAt,
                },
                rankData: {
                  rank: rankRes.rank,
                  percentile: rankRes.percentile,
                  total: rankRes.total,
                  avgScore: rankRes.avgScore,
                },
                toppersList: rankRes.toppers || [],
              };
              savedRaw = JSON.stringify(rec);
              spStore.set(resultKey, savedRaw);
            }
          }
        }

        if (savedRaw) {
          const parsed = JSON.parse(savedRaw) as StoredResultRecord;
          const dec = decodeResponseStream(parsed.payload.responseStream, names, map);
          setAnswers(dec.answers);
          setMarked(dec.marked);
          setQTime(dec.questionTime);

          // Answer-key rescore check (updates DB in place if score drifted)
          const rescored = computeQuizScores(
            names,
            map,
            dec.answers,
            Object.fromEntries(Object.entries(parsed.payload.sections || {}).map(([k, v]) => [k, v.timeTaken || 0])),
            loaded.meta.qualifying_sections || []
          );
          if (parsed.payload.atNo && rescored.totalMarks !== parsed.payload.score) {
            const upd = await apiJson<RankSummary & { toppers: TopperEntry[] }>("/attempts/update", {
              method: "PUT",
              body: JSON.stringify({
                quizId: effectiveQuizId,
                atNo: parsed.payload.atNo,
                score: rescored.totalMarks,
                totalMarks: rescored.maxTotalMarks,
                correct: rescored.totalCorrect,
                wrong: rescored.totalWrong,
                sections: rescored.sectionalData,
              }),
            }).catch(() => null);
            if (upd) {
              parsed.payload.score = rescored.totalMarks;
              parsed.payload.sections = rescored.sectionalData;
              parsed.rankData = { rank: upd.rank, percentile: upd.percentile, total: upd.total, avgScore: upd.avgScore };
              parsed.toppersList = upd.toppers || [];
              spStore.set(resultKey, JSON.stringify(parsed));
            }
          }

          setResultRecord(parsed);
          setViewMode("result");
        } else if (localStateRaw) {
          const st = JSON.parse(localStateRaw);
          setAnswers(st.answers || {});
          setMarked(st.marked || {});
          setQTime(st.qTime || {});
          setSecTime(st.secTime || {});
          setSecondsLeft(typeof st.secondsLeft === "number" ? st.secondsLeft : totalSec);
          setViewMode("quiz");
        } else {
          setSecondsLeft(totalSec);
          setViewMode("quiz");
        }

        // Load saved quids status
        const allQuids = names.flatMap((n) => (map[n] || []).map((q) => q.quid)).filter(Boolean);
        apiJson<{ saved: Record<string, number> }>("/saved/status", {
          method: "POST",
          body: JSON.stringify({ quids: allQuids }),
        })
          .then((r) => setSavedQuids(new Set(Object.keys(r.saved || {}))))
          .catch(() => {});
      } catch (e: unknown) {
        if (active) setError(e instanceof Error ? e.message : "Failed to load quiz");
      } finally {
        if (active) setLoading(false);
      }
    }
    boot();
    return () => {
      active = false;
    };
  }, [quizId, sectionParam, effectiveQuizId, isReattempt, resultKey, stateKey, username]);

  const activeQuestions = useMemo(() => sections[activeSection] || [], [sections, activeSection]);
  const currentQ = activeQuestions[qIdx] || null;

  const submitQuiz = useCallback(async () => {
    if (!quiz || submitting) return;
    setSubmitting(true);
    try {
      const totalSec = Number(quiz.meta.duration_seconds || 900);
      const timeTaken = Math.max(0, totalSec - secondsLeftRef.current);
      const stream = encodeResponseStream(
        sectionNames,
        sections,
        answersRef.current,
        qTimeRef.current,
        markedRef.current
      );
      const scores = computeQuizScores(
        sectionNames,
        sections,
        answersRef.current,
        secTimeRef.current,
        quiz.meta.qualifying_sections || []
      );

      const saved = await apiJson<{
        atNo: number;
        createdAt: string;
        rank: number;
        percentile: string;
        total: number;
        avgScore: number | null;
        toppers: TopperEntry[];
        questionStats?: Record<string, { correct: number; wrong: number; skip: number }>;
      }>("/attempts/save", {
        method: "POST",
        body: JSON.stringify({
          quizId: effectiveQuizId,
          attemptsKey: quiz.meta.attemptsKey || "default",
          score: scores.totalMarks,
          totalMarks: scores.maxTotalMarks,
          correct: scores.totalCorrect,
          wrong: scores.totalWrong,
          timeTaken,
          responseStream: stream,
          sections: scores.sectionalData,
        }),
      });

      const record: StoredResultRecord = {
        submitted: true,
        payload: {
          name: username,
          score: scores.totalMarks,
          total: scores.maxTotalMarks,
          correct: scores.totalCorrect,
          wrong: scores.totalWrong,
          timeTaken,
          quizId: effectiveQuizId,
          attemptsKey: quiz.meta.attemptsKey || "default",
          sections: scores.sectionalData,
          responseStream: stream,
          submittedAt: Date.now(),
          atNo: saved.atNo,
          createdAt: saved.createdAt,
        },
        rankData: {
          rank: saved.rank,
          percentile: saved.percentile,
          total: saved.total,
          avgScore: saved.avgScore,
        },
        toppersList: saved.toppers || [],
        questionStats: saved.questionStats,
      };

      spStore.set(resultKey, JSON.stringify(record));
      spStore.set(qsumKey, JSON.stringify({ score: scores.totalMarks, submittedAt: Date.now() }));
      spStore.remove(stateKey);
      spStore.enforceMaxAttempts(username);

      setResultRecord(record);
      setViewMode("result");
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : "Failed to submit test");
    } finally {
      setSubmitting(false);
    }
  }, [quiz, submitting, sectionNames, sections, effectiveQuizId, username, resultKey, qsumKey, stateKey]);

  // Countdown + per-question timer while in active quiz
  useEffect(() => {
    if (viewMode !== "quiz" || !quiz || !currentQ) return;
    const timer = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          submitQuiz();
          return 0;
        }
        return prev - 1;
      });
      setQTime((prev) => ({ ...prev, [currentQ.id]: (prev[currentQ.id] || 0) + 1 }));
      setSecTime((prev) => ({ ...prev, [activeSection]: (prev[activeSection] || 0) + 1 }));
    }, 1000);
    return () => clearInterval(timer);
  }, [viewMode, quiz, currentQ, activeSection, submitQuiz]);

  // Persist local mid-test state
  useEffect(() => {
    if (viewMode !== "quiz" || !quiz) return;
    spStore.set(
      stateKey,
      JSON.stringify({ answers, marked, qTime, secTime, secondsLeft })
    );
  }, [viewMode, quiz, answers, marked, qTime, secTime, secondsLeft, stateKey]);

  const toggleSaveQuestion = async (q: QuizQuestion) => {
    if (savedQuids.has(q.quid)) {
      await apiJson("/saved/remove", { method: "POST", body: JSON.stringify({ quids: [q.quid] }) });
      setSavedQuids((prev) => {
        const next = new Set(prev);
        next.delete(q.quid);
        return next;
      });
      showToast("Removed from Saved Questions");
    } else {
      await apiJson("/saved/save", {
        method: "POST",
        body: JSON.stringify({ quid: q.quid, subject: q.subject || activeSection, topic: q.topic || "General" }),
      });
      setSavedQuids((prev) => new Set(prev).add(q.quid));
      showToast("Saved Question");
    }
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentQ) return;
    const fd = new FormData();
    fd.set(
      "report",
      JSON.stringify({
        quid: currentQ.quid,
        quiz_id: effectiveQuizId,
        section: activeSection,
        local_id: currentQ.id,
        reason: reportReason,
        details: reportDetails,
      })
    );
    if (reportFile) fd.set("file", reportFile, reportFile.name);
    const res = await apiFetch("/reports/create", { method: "POST", body: fd });
    if (res.ok) {
      setReportOpen(false);
      setReportDetails("");
      setReportFile(null);
      showToast("Report submitted!");
    } else {
      const d = await res.json().catch(() => ({}));
      alert(d.detail || "Failed to submit report");
    }
  };

  if (loading) return <div className="sp-container">Loading test engine...</div>;
  if (error) return <div className="sp-container"><div className="sp-card" style={{ color: "var(--rose)" }}>{error}</div></div>;
  if (!quiz) return null;

  if (viewMode === "result" && resultRecord) {
    const { payload, rankData, toppersList } = resultRecord;
    const acc = payload.correct + payload.wrong > 0
      ? ((payload.correct / (payload.correct + payload.wrong)) * 100).toFixed(2)
      : "0.00";
    return (
      <div className="sp-container" style={{ display: "grid", gap: 16 }}>
        <div className="sp-card" style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--muted)" }}>ATTEMPT #{payload.atNo || 1}</div>
            <h1 style={{ margin: "4px 0 0", fontSize: 22 }}>{quiz.meta.title}</h1>
          </div>
          <button type="button" className="sp-btn sp-btn-primary" onClick={() => setViewMode("solution")}>
            View Solutions
          </button>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12 }}>
          <div className="sp-card">
            <div style={{ fontSize: 12, color: "var(--muted)" }}>Rank</div>
            <div style={{ fontSize: 24, fontWeight: 800, color: "var(--primary)" }}>{rankData.rank}/{rankData.total}</div>
            <div style={{ fontSize: 12, color: "var(--muted)" }}>Percentile: {rankData.percentile}%</div>
          </div>
          <div className="sp-card">
            <div style={{ fontSize: 12, color: "var(--muted)" }}>Score</div>
            <div style={{ fontSize: 24, fontWeight: 800, color: "var(--emerald)" }}>{payload.score}/{payload.total}</div>
            <div style={{ fontSize: 12, color: "var(--muted)" }}>Avg: {rankData.avgScore ?? "--"}</div>
          </div>
          <div className="sp-card">
            <div style={{ fontSize: 12, color: "var(--muted)" }}>Accuracy</div>
            <div style={{ fontSize: 24, fontWeight: 800 }}>{acc}%</div>
            <div style={{ fontSize: 12, color: "var(--muted)" }}>{payload.correct} Right • {payload.wrong} Wrong</div>
          </div>
          <div className="sp-card">
            <div style={{ fontSize: 12, color: "var(--muted)" }}>Time Taken</div>
            <div style={{ fontSize: 24, fontWeight: 800 }}>{fmtTime(payload.timeTaken)}</div>
          </div>
        </div>

        <div className="sp-card" style={{ overflowX: "auto" }}>
          <h2 style={{ margin: "0 0 12px", fontSize: 16 }}>Sectional Analysis</h2>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
            <thead>
              <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border)" }}>
                <th style={{ padding: 8 }}>Section</th>
                <th style={{ padding: 8 }}>Score</th>
                <th style={{ padding: 8 }}>Correct</th>
                <th style={{ padding: 8 }}>Wrong</th>
                <th style={{ padding: 8 }}>Time</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(payload.sections).map(([name, s]) => (
                <tr key={name} style={{ borderBottom: "1px solid var(--border)" }}>
                  <td style={{ padding: 8, fontWeight: 600 }}>{name}</td>
                  <td style={{ padding: 8 }}>{s.score}/{s.total}</td>
                  <td style={{ padding: 8, color: "var(--emerald)" }}>{s.correct}</td>
                  <td style={{ padding: 8, color: "var(--rose)" }}>{s.wrong}</td>
                  <td style={{ padding: 8 }}>{fmtTime(s.timeTaken)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="sp-card">
          <h2 style={{ margin: "0 0 12px", fontSize: 16, display: "flex", alignItems: "center", gap: 8 }}>
            <Trophy size={17} color="var(--amber)" /> Toppers
          </h2>
          <div style={{ display: "grid", gap: 8 }}>
            {toppersList.map((t, i) => (
              <div key={`${t.name}-${i}`} style={{ display: "flex", justifyContent: "space-between", padding: "8px 12px", borderRadius: 10, background: "var(--surface-2)" }}>
                <span style={{ fontWeight: 700 }}>#{i + 1} {t.name}</span>
                <span>{t.score} pts • {fmtTime(t.timeTaken)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="sp-container">
      {/* Header bar */}
      <div className="sp-card" style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 14, padding: "12px 16px" }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: 16 }}>{quiz.meta.title}</div>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            Mode: {isTcs ? "TCS" : "EDIQUITY"} {viewMode === "solution" ? "• Solution Review" : ""}
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <button
            type="button"
            className="sp-btn"
            onClick={() => setLang((l) => (l === "en" ? "hi" : l === "hi" ? "bilingual" : "en"))}
          >
            <Globe size={15} /> {lang.toUpperCase()}
          </button>
          {viewMode === "quiz" ? (
            <>
              <span className="sp-btn" style={{ cursor: "default" }}>
                <Clock size={15} /> {fmtTime(secondsLeft)}
              </span>
              <button type="button" className="sp-btn sp-btn-emerald" disabled={submitting} onClick={submitQuiz}>
                <Send size={15} /> {submitting ? "Submitting..." : "Submit"}
              </button>
            </>
          ) : (
            <button type="button" className="sp-btn sp-btn-primary" onClick={() => setViewMode("result")}>
              Back to Analysis
            </button>
          )}
        </div>
      </div>

      {/* Section tabs */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
        {sectionNames.map((name) => (
          <button
            key={name}
            type="button"
            className={`sp-btn ${activeSection === name ? "sp-btn-primary" : ""}`}
            onClick={() => {
              setActiveSection(name);
              setQIdx(0);
            }}
          >
            {name}
          </button>
        ))}
      </div>

      {/* Main CBT Grid */}
      <div className={`cbt-layout ${isTcs ? "ui-tcs" : ""}`}>
        <div className="sp-card cbt-main" style={{ display: "grid", gap: 14 }}>
          {currentQ && (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid var(--border)", paddingBottom: 10 }}>
                <span style={{ fontWeight: 800 }}>
                  Question {qIdx + 1} of {activeQuestions.length}
                </span>
                <div style={{ display: "flex", gap: 8 }}>
                  <span className="sp-badge sp-badge-free">+{currentQ.correct_score} / -{currentQ.negative_score}</span>
                  <button type="button" className="sp-btn" style={{ padding: "6px 10px" }} onClick={() => toggleSaveQuestion(currentQ)}>
                    <Bookmark size={14} fill={savedQuids.has(currentQ.quid) ? "currentColor" : "none"} />
                  </button>
                  <button type="button" className="sp-btn" style={{ padding: "6px 10px" }} onClick={() => setReportOpen(true)}>
                    <Flag size={14} />
                  </button>
                </div>
              </div>

              <MathText html={pickLang(currentQ.question, lang)} />

              <div style={{ display: "grid", gap: 10 }}>
                {(["1", "2", "3", "4"] as const).map((opt) => {
                  const optData = currentQ[`option_${opt}` as keyof QuizQuestion] as { en: string; hi: string };
                  const selected = answers[currentQ.id] === opt;
                  const isCorrect = viewMode === "solution" && String(currentQ.answer) === opt;
                  const isWrongSelected = viewMode === "solution" && selected && !isCorrect;

                  return (
                    <button
                      key={opt}
                      type="button"
                      disabled={viewMode !== "quiz"}
                      onClick={() => setAnswers((prev) => ({ ...prev, [currentQ.id]: opt }))}
                      className="sp-card"
                      style={{
                        textAlign: "left",
                        cursor: viewMode === "quiz" ? "pointer" : "default",
                        display: "flex",
                        gap: 12,
                        alignItems: "flex-start",
                        padding: 12,
                        borderColor: isCorrect
                          ? "var(--emerald)"
                          : isWrongSelected
                          ? "var(--rose)"
                          : selected
                          ? "var(--primary)"
                          : "var(--border)",
                        background: isCorrect
                          ? "var(--emerald-soft)"
                          : isWrongSelected
                          ? "var(--rose-soft)"
                          : selected
                          ? "var(--primary-soft)"
                          : "var(--surface)",
                      }}
                    >
                      <span style={{ fontWeight: 800 }}>{opt}.</span>
                      <MathText html={pickLang(optData, lang)} />
                    </button>
                  );
                })}
              </div>

              {viewMode === "solution" && (
                <div className="sp-card" style={{ background: "var(--surface-2)" }}>
                  <div style={{ fontWeight: 800, marginBottom: 6, display: "flex", alignItems: "center", gap: 6, color: "var(--emerald)" }}>
                    <CheckCircle2 size={16} /> Correct Option: {currentQ.answer} (Your time: {qTime[currentQ.id] || 0}s)
                  </div>
                  <MathText html={pickLang(currentQ.solution_text, lang)} />
                </div>
              )}

              <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 8, paddingTop: 8 }}>
                <div style={{ display: "flex", gap: 8 }}>
                  {viewMode === "quiz" && (
                    <>
                      <button
                        type="button"
                        className="sp-btn"
                        onClick={() => setMarked((prev) => ({ ...prev, [currentQ.id]: !prev[currentQ.id] }))}
                      >
                        {marked[currentQ.id] ? "Unmark Review" : "Mark for Review"}
                      </button>
                      <button
                        type="button"
                        className="sp-btn"
                        onClick={() =>
                          setAnswers((prev) => {
                            const next = { ...prev };
                            delete next[currentQ.id];
                            return next;
                          })
                        }
                      >
                        Clear
                      </button>
                    </>
                  )}
                </div>

                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" className="sp-btn" disabled={qIdx === 0} onClick={() => setQIdx((i) => Math.max(0, i - 1))}>
                    Previous
                  </button>
                  <button
                    type="button"
                    className="sp-btn sp-btn-primary"
                    disabled={qIdx >= activeQuestions.length - 1}
                    onClick={() => setQIdx((i) => Math.min(activeQuestions.length - 1, i + 1))}
                  >
                    Next
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Question Palette */}
        <aside className="sp-card cbt-palette">
          <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 12 }}>Question Palette</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 8 }}>
            {activeQuestions.map((q, idx) => {
              const isAns = !!answers[q.id];
              const isMrk = !!marked[q.id];
              const bg = isMrk
                ? "var(--purple)"
                : isAns
                ? "var(--emerald)"
                : "var(--surface-2)";
              const color = isMrk || isAns ? "#fff" : "var(--text)";

              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => setQIdx(idx)}
                  style={{
                    height: 36,
                    borderRadius: 8,
                    border: idx === qIdx ? "2px solid var(--primary)" : "1px solid var(--border)",
                    background: bg,
                    color,
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>
        </aside>
      </div>

      {/* Report Modal */}
      {reportOpen && (
        <div style={{ position: "fixed", inset: 0, zIndex: 95, background: "rgba(15,23,42,0.55)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <form onSubmit={handleReportSubmit} className="sp-card" style={{ width: "100%", maxWidth: 420, display: "grid", gap: 10 }}>
            <h3 style={{ margin: 0 }}>Report Question</h3>
            <select
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              style={{ padding: 10, borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
            >
              <option>Wrong Answer</option>
              <option>Typo / Formatting Issue</option>
              <option>Incomplete Solution</option>
              <option>Translation Error</option>
            </select>
            <textarea
              required
              rows={3}
              placeholder="Describe the issue..."
              value={reportDetails}
              onChange={(e) => setReportDetails(e.target.value)}
              style={{ padding: 10, borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
            />
            <input type="file" accept="image/png,image/jpeg" onChange={(e) => setReportFile(e.target.files?.[0] || null)} />
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" className="sp-btn" onClick={() => setReportOpen(false)}>Cancel</button>
              <button type="submit" className="sp-btn sp-btn-primary">Submit Report</button>
            </div>
          </form>
        </div>
      )}

      {toast && (
        <div style={{ position: "fixed", bottom: 20, left: "50%", transform: "translateX(-50%)", background: "#0f172a", color: "#fff", padding: "10px 18px", borderRadius: 999, fontWeight: 600, fontSize: 13 }}>
          {toast}
        </div>
      )}
    </div>
  );
}

export default function TestPage() {
  return (
    <Suspense fallback={<div className="sp-container">Initializing CBT Engine...</div>}>
      <TestEngineInner />
    </Suspense>
  );
}
