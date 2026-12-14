"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Bookmark, CheckCircle2, Flag, Globe, Maximize2, Pause, Play, Trophy, X } from "lucide-react";
import { apiFetch, apiJson } from "@/lib/api";
import { spStore } from "@/lib/sp-store";
import { computeQuizScores, decodeResponseStream, encodeResponseStream } from "@/lib/stream-codec";
import { getLocalProfile } from "@/lib/supabase";
import type {
  AssembledQuiz,
  QuizQuestion,
  RankSummary,
  StoredResultRecord,
  TestInterfaceMode,
  TestRunMode,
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
  const router = useRouter();
  const sp = useSearchParams();
  const quizId = sp.get("id") || "";
  const sectionParam = sp.get("section") || "";
  const initialIface: TestInterfaceMode = (sp.get("interface") || "").toLowerCase() === "tcs" ? "tcs" : "ediquity";
  const rawRun = sp.get("run");
  const runMode: TestRunMode =
    rawRun === "practice" || rawRun === "practice_notimer" ? rawRun : "cbt";
  const customMins = Number(sp.get("mins") || 0);
  const isReattempt = sp.get("mode") === "reattempt";
  const effectiveQuizId = sectionParam ? `${quizId}-${sectionParam.replace(/\s+/g, "").toLowerCase()}` : quizId;

  const [iface, setIface] = useState<TestInterfaceMode>(initialIface);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [quiz, setQuiz] = useState<AssembledQuiz | null>(null);
  const [sectionNames, setSectionNames] = useState<string[]>([]);
  const [sections, setSections] = useState<Record<string, QuizQuestion[]>>({});
  const [activeSection, setActiveSection] = useState("");
  const [qIdx, setQIdx] = useState(0);

  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [marked, setMarked] = useState<Record<string, boolean>>({});
  const [visited, setVisited] = useState<Record<string, boolean>>({});
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [qTime, setQTime] = useState<Record<string, number>>({});
  const [secTime, setSecTime] = useState<Record<string, number>>({});
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [elapsed, setElapsed] = useState(0);

  const [viewMode, setViewMode] = useState<"quiz" | "result" | "solution">("quiz");
  const [paused, setPaused] = useState(false);
  const [reattemptToggle, setReattemptToggle] = useState(false);
  const [palCollapsed, setPalCollapsed] = useState(false);
  const [mobPalOpen, setMobPalOpen] = useState(false);
  const [palFilter, setPalFilter] = useState<"all" | "answered" | "unanswered" | "marked" | "saved">("all");
  const [qScale, setQScale] = useState(1);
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
  const elapsedRef = useRef(elapsed);
  answersRef.current = answers;
  markedRef.current = marked;
  qTimeRef.current = qTime;
  secTimeRef.current = secTime;
  secondsLeftRef.current = secondsLeft;
  elapsedRef.current = elapsed;

  const isPractice = runMode === "practice" || runMode === "practice_notimer";
  const isNoTimer = runMode === "practice_notimer";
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
    setIface(initialIface);
  }, [initialIface]);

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
        const totalSec = customMins > 0 ? customMins * 60 : Number(loaded.meta.duration_seconds || 900);

        if (isReattempt) {
          spStore.remove(resultKey);
          spStore.remove(stateKey);
        }

        let savedRaw = !isReattempt ? spStore.get(resultKey) : null;
        const localStateRaw = spStore.get(stateKey);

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
              const computed = computeQuizScores(names, map, dec.answers, {}, loaded.meta.qualifying_sections || []);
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

        if (savedRaw && !isPractice) {
          const parsed = JSON.parse(savedRaw) as StoredResultRecord;
          const dec = decodeResponseStream(parsed.payload.responseStream, names, map);
          setAnswers(dec.answers);
          setMarked(dec.marked);
          setQTime(dec.questionTime);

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
          setVisited(st.visited || {});
          setChecked(st.checked || {});
          setQTime(st.qTime || {});
          setSecTime(st.secTime || {});
          setSecondsLeft(typeof st.secondsLeft === "number" ? st.secondsLeft : totalSec);
          setElapsed(typeof st.elapsed === "number" ? st.elapsed : 0);
          setViewMode("quiz");
        } else {
          setSecondsLeft(totalSec);
          setElapsed(0);
          setViewMode("quiz");
        }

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
  }, [quizId, sectionParam, effectiveQuizId, isReattempt, isPractice, customMins, resultKey, stateKey, username]);

  const activeQuestions = useMemo(() => sections[activeSection] || [], [sections, activeSection]);
  const currentQ = activeQuestions[qIdx] || null;

  // Mark active question visited
  useEffect(() => {
    if (currentQ && viewMode === "quiz") {
      setVisited((prev) => (prev[currentQ.id] ? prev : { ...prev, [currentQ.id]: true }));
    }
  }, [currentQ, viewMode]);

  const submitQuiz = useCallback(async () => {
    if (!quiz || submitting) return;
    setSubmitting(true);
    try {
      const totalSec = customMins > 0 ? customMins * 60 : Number(quiz.meta.duration_seconds || 900);
      const timeTaken = isNoTimer ? elapsedRef.current : Math.max(0, totalSec - secondsLeftRef.current);
      const stream = encodeResponseStream(sectionNames, sections, answersRef.current, qTimeRef.current, markedRef.current);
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
  }, [quiz, submitting, customMins, isNoTimer, sectionNames, sections, effectiveQuizId, username, resultKey, qsumKey, stateKey]);

  // Timer tick (countdown in cbt/practice, count-up in practice_notimer)
  useEffect(() => {
    if (viewMode !== "quiz" || !quiz || !currentQ || paused) return;
    const timer = setInterval(() => {
      if (isNoTimer) {
        setElapsed((prev) => prev + 1);
      } else {
        setSecondsLeft((prev) => {
          if (prev <= 1) {
            clearInterval(timer);
            submitQuiz();
            return 0;
          }
          return prev - 1;
        });
      }
      setQTime((prev) => ({ ...prev, [currentQ.id]: (prev[currentQ.id] || 0) + 1 }));
      setSecTime((prev) => ({ ...prev, [activeSection]: (prev[activeSection] || 0) + 1 }));
    }, 1000);
    return () => clearInterval(timer);
  }, [viewMode, quiz, currentQ, activeSection, paused, isNoTimer, submitQuiz]);

  // Persist mid-test state
  useEffect(() => {
    if (viewMode !== "quiz" || !quiz) return;
    spStore.set(stateKey, JSON.stringify({ answers, marked, visited, checked, qTime, secTime, secondsLeft, elapsed }));
  }, [viewMode, quiz, answers, marked, visited, checked, qTime, secTime, secondsLeft, elapsed, stateKey]);

  const moveNext = () => {
    if (qIdx < activeQuestions.length - 1) {
      setQIdx(qIdx + 1);
    } else {
      const sIdx = sectionNames.indexOf(activeSection);
      if (sIdx >= 0 && sIdx < sectionNames.length - 1) {
        setActiveSection(sectionNames[sIdx + 1]);
        setQIdx(0);
      }
    }
  };

  const movePrev = () => {
    if (qIdx > 0) {
      setQIdx(qIdx - 1);
    } else {
      const sIdx = sectionNames.indexOf(activeSection);
      if (sIdx > 0) {
        const prevSec = sectionNames[sIdx - 1];
        setActiveSection(prevSec);
        setQIdx(Math.max(0, (sections[prevSec] || []).length - 1));
      }
    }
  };

  const getQuestionState = (q: QuizQuestion) => {
    const hasAns = answers[q.id] != null;
    if (viewMode === "solution") {
      if (!hasAns) return "skip";
      return answers[q.id] === String(q.answer) ? "right" : "wrong";
    }
    const isMarked = !!marked[q.id];
    const isVis = !!visited[q.id];
    if (hasAns && isMarked) return "amr";
    if (isMarked) return "mr";
    if (hasAns) return "ans";
    if (isVis) return "na";
    return "nv";
  };

  const counts = useMemo(() => {
    const c = { nv: 0, na: 0, ans: 0, mr: 0, amr: 0, right: 0, wrong: 0, skip: 0 };
    for (const q of activeQuestions) c[getQuestionState(q)]++;
    return c;
  }, [activeQuestions, answers, marked, visited, viewMode]);

  const totalAnsweredAll = useMemo(() => Object.keys(answers).length, [answers]);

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
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="sp-btn" onClick={() => router.push("/exams/mocks?exam=cgl&b=ssc")}>
              Back to Mocks
            </button>
            <button type="button" className="sp-btn sp-btn-primary" onClick={() => setViewMode("solution")}>
              View Solutions
            </button>
          </div>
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

  const showSolutionNow =
    viewMode === "solution" || (isPractice && !!currentQ && !!checked[currentQ.id]);
  const answerLocked =
    viewMode === "quiz" && isPractice && !!currentQ && !!checked[currentQ.id] && answers[currentQ.id] != null && !reattemptToggle;

  return (
    <div className={`cbt-shell ${iface === "tcs" ? "ui-tcs" : ""}`} style={{ ["--qscale" as string]: qScale }}>
      {/* Top Wrap: Header Row 1 + EDIQUITY Action Row 2 */}
      <div className="cbt-top-wrap">
        <div className="cbt-hdr">
          <div className="cbt-sp-brand">
            <div className="cbt-sp-logo">SP</div>
            <span>STUDYPLANNER</span>
          </div>

          <button type="button" className="sp-btn" style={{ padding: "5px 9px", fontSize: 12 }} onClick={() => setQScale((s) => Math.max(0.8, +(s - 0.1).toFixed(1)))}>A−</button>
          <button type="button" className="sp-btn" style={{ padding: "5px 9px", fontSize: 12 }} onClick={() => setQScale(1)}>{Math.round(qScale * 100)}%</button>
          <button type="button" className="sp-btn" style={{ padding: "5px 9px", fontSize: 12 }} onClick={() => setQScale((s) => Math.min(1.4, +(s + 0.1).toFixed(1)))}>A+</button>

          <button
            type="button"
            className="sp-btn"
            style={{ padding: "5px 10px", fontSize: 12 }}
            onClick={() => setIface((i) => (i === "ediquity" ? "tcs" : "ediquity"))}
            title="Switch between EDIQUITY and TCS interface"
          >
            Engine: {iface.toUpperCase()}
          </button>

          <button
            type="button"
            className="sp-btn"
            style={{ padding: "5px 9px", fontSize: 12 }}
            onClick={() => {
              if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
              else document.exitFullscreen?.().catch(() => {});
            }}
            aria-label="Fullscreen"
          >
            <Maximize2 size={14} />
          </button>

          <div className="cbt-center-title">
            <strong>{quiz.meta.title}</strong>
            <span>{runMode === "practice" ? "Practice Mode" : runMode === "practice_notimer" ? "No-Timer Practice" : "Timed CBT"}</span>
          </div>

          {viewMode === "quiz" ? (
            <>
              <button type="button" className="pause-pill" onClick={() => setPaused((p) => !p)}>
                {paused ? <Play size={13} /> : <Pause size={13} />} {paused ? "Resume" : "Pause"}
              </button>
              <div className="timer-pill">
                <small>{isNoTimer ? "Time Used" : "Time Left"}</small>
                <strong>{fmtTime(isNoTimer ? elapsed : secondsLeft)}</strong>
              </div>
            </>
          ) : (
            <button type="button" className="sp-btn sp-btn-primary" onClick={() => setViewMode("result")}>
              Analysis
            </button>
          )}

          <button type="button" className="sp-btn mob-pal-btn" onClick={() => setMobPalOpen(true)}>
            ☰
          </button>
        </div>

        {/* EDIQUITY Row 2 Action Bar */}
        <div className="ed-action-row">
          <div className="ed-action-btns">
            <button type="button" onClick={movePrev}>Previous</button>
            {viewMode === "quiz" && currentQ && (
              <>
                <button
                  type="button"
                  className={marked[currentQ.id] ? "active-mark" : ""}
                  onClick={() => setMarked((prev) => ({ ...prev, [currentQ.id]: !prev[currentQ.id] }))}
                >
                  {marked[currentQ.id] ? "Unmark Review" : "Mark for Review"}
                </button>
                {isPractice && (
                  <label className="reattempt-sw" style={{ color: "var(--text)" }}>
                    <input type="checkbox" checked={reattemptToggle} onChange={(e) => setReattemptToggle(e.target.checked)} />
                    Reattempt
                  </label>
                )}
              </>
            )}
            <button type="button" onClick={moveNext}>{isPractice || viewMode === "solution" ? "Next" : "Save & Next"}</button>
            {viewMode === "quiz" && (
              <button type="button" disabled={submitting} onClick={submitQuiz}>
                {submitting ? "Submitting..." : isPractice ? "Summary" : "Submit Test"}
              </button>
            )}
          </div>
          <div className="ed-ans-count">
            Total Questions answered: <b>{totalAnsweredAll}</b>
          </div>
        </div>
      </div>

      {/* Main Content + Right Palette */}
      <div className={`cbt-main-wrap ${palCollapsed ? "pal-collapsed" : ""}`}>
        <main className="cbt-main">
          <div className="sec-row">
            <div className="sec-pills">
              {sectionNames.map((name) => (
                <button
                  key={name}
                  type="button"
                  className={`sec-pill ${activeSection === name ? "active" : ""}`}
                  onClick={() => {
                    setActiveSection(name);
                    setQIdx(0);
                  }}
                >
                  {name.toUpperCase()}
                </button>
              ))}
            </div>
            {viewMode === "quiz" && !isNoTimer && (
              <div className="last-mins">Last {Math.max(1, Math.ceil(secondsLeft / 60))} Minutes</div>
            )}
          </div>

          {currentQ && (
            <div className="qbox">
              <div className="qbox-head">
                <strong>Question: {qIdx + 1}</strong>
                <span className="qtimer-badge">: {fmtTime(qTime[currentQ.id] || 0)}</span>
                <span className="sp-badge sp-badge-free">+{currentQ.correct_score} / -{currentQ.negative_score}</span>
                <div className="qbox-acts">
                  <button
                    type="button"
                    className="sp-btn"
                    style={{ padding: "5px 10px", fontSize: 12 }}
                    onClick={() => setLang((l) => (l === "en" ? "hi" : l === "hi" ? "bilingual" : "en"))}
                  >
                    <Globe size={13} /> {lang.toUpperCase()}
                  </button>
                  <button
                    type="button"
                    className="sp-btn"
                    style={{ padding: "5px 10px", fontSize: 12 }}
                    onClick={() => toggleSaveQuestion(currentQ)}
                  >
                    <Bookmark size={13} fill={savedQuids.has(currentQ.quid) ? "currentColor" : "none"} />
                    {savedQuids.has(currentQ.quid) ? "Saved" : "Save"}
                  </button>
                  <button
                    type="button"
                    className="sp-btn"
                    style={{ padding: "5px 10px", fontSize: 12, color: "var(--rose)" }}
                    onClick={() => setReportOpen(true)}
                  >
                    <Flag size={13} /> Report
                  </button>
                </div>
              </div>

              <div className="qbox-body">
                <MathText html={pickLang(currentQ.question, lang)} />
              </div>

              <div className="cbt-opts">
                {(["1", "2", "3", "4"] as const).map((opt) => {
                  const optData = currentQ[`option_${opt}` as keyof QuizQuestion] as { en: string; hi: string };
                  const selected = answers[currentQ.id] === opt;
                  const isCorrect = showSolutionNow && String(currentQ.answer) === opt;
                  const isWrongSelected = showSolutionNow && selected && !isCorrect;
                  const cls = [
                    "cbt-opt",
                    isCorrect ? "correct" : isWrongSelected ? "wrong" : selected ? "selected" : "",
                  ]
                    .filter(Boolean)
                    .join(" ");

                  return (
                    <button
                      key={opt}
                      type="button"
                      disabled={viewMode !== "quiz" || answerLocked}
                      onClick={() => {
                        setAnswers((prev) => ({ ...prev, [currentQ.id]: opt }));
                        if (isPractice) setChecked((prev) => ({ ...prev, [currentQ.id]: true }));
                      }}
                      className={cls}
                    >
                      <span className="radio" />
                      <span style={{ flex: 1 }}>
                        <MathText html={pickLang(optData, lang)} />
                      </span>
                    </button>
                  );
                })}
              </div>

              {viewMode === "quiz" && (
                <div className="ed-clear-wrap">
                  <button
                    type="button"
                    className="btn-clear-red"
                    disabled={answerLocked}
                    onClick={() => {
                      setAnswers((prev) => {
                        const n = { ...prev };
                        delete n[currentQ.id];
                        return n;
                      });
                      setChecked((prev) => {
                        const n = { ...prev };
                        delete n[currentQ.id];
                        return n;
                      });
                    }}
                  >
                    Clear Response
                  </button>
                </div>
              )}

              {showSolutionNow && (
                <div className="sol-box">
                  <div style={{ fontWeight: 800, marginBottom: 8, display: "flex", alignItems: "center", gap: 6, color: "var(--emerald)" }}>
                    <CheckCircle2 size={16} /> Correct Option: {currentQ.answer} (Time spent: {qTime[currentQ.id] || 0}s)
                  </div>
                  <MathText html={pickLang(currentQ.solution_text, lang)} />
                </div>
              )}
            </div>
          )}
        </main>

        {/* Right Question Palette */}
        {!palCollapsed && (
          <aside className={`cbt-pal ${mobPalOpen ? "mob-open" : ""}`}>
            {mobPalOpen && (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 14px", borderBottom: "1px solid var(--border)", fontWeight: 800 }}>
                <span>Question Palette</span>
                <button type="button" onClick={() => setMobPalOpen(false)} style={{ border: 0, background: "transparent", cursor: "pointer", color: "var(--text)" }}>
                  <X size={18} />
                </button>
              </div>
            )}

            {/* TCS 5-State Legend */}
            <div className="pal-legend">
              {viewMode === "solution" ? (
                <>
                  <div className="lg"><span className="tcs-ico s-ans" style={{ width: 34, height: 29, fontSize: 12 }}>{counts.right}</span><span>Correct</span></div>
                  <div className="lg"><span className="tcs-ico s-na" style={{ width: 34, height: 29, fontSize: 12 }}>{counts.wrong}</span><span>Incorrect</span></div>
                  <div className="lg full"><span className="tcs-ico s-nv" style={{ width: 30, height: 29, fontSize: 12 }}>{counts.skip}</span><span>Not Attempted</span></div>
                </>
              ) : (
                <>
                  <div className="lg"><span className="tcs-ico s-ans" style={{ width: 34, height: 29, fontSize: 12 }}>{counts.ans}</span><span>Answered</span></div>
                  <div className="lg"><span className="tcs-ico s-na" style={{ width: 34, height: 29, fontSize: 12 }}>{counts.na}</span><span>Not Answered</span></div>
                  <div className="lg"><span className="tcs-ico s-nv" style={{ width: 30, height: 29, fontSize: 12 }}>{counts.nv}</span><span>Not Visited</span></div>
                  <div className="lg"><span className="tcs-ico s-mr" style={{ width: 30, height: 29, fontSize: 12 }}>{counts.mr}</span><span>Marked for Review</span></div>
                  <div className="lg full"><span className="tcs-ico s-amr" style={{ width: 30, height: 29, fontSize: 12 }}>{counts.amr}</span><span>Answered &amp; Marked for Review</span></div>
                </>
              )}
            </div>

            <div className="pal-sec-lbl">
              <span>{iface === "tcs" ? `SECTION: ${activeSection}` : activeSection.toUpperCase()}</span>
            </div>

            {viewMode === "quiz" && (
              <div className="pal-filters">
                {(["all", "answered", "unanswered", "marked", "saved"] as const).map((f) => (
                  <button key={f} type="button" className={palFilter === f ? "on" : ""} onClick={() => setPalFilter(f)}>
                    {f[0].toUpperCase() + f.slice(1)}
                  </button>
                ))}
              </div>
            )}

            <div className="tcs-choose">Choose a Question</div>

            <div className="pal-grid">
              {activeQuestions.map((q, idx) => {
                if (viewMode === "quiz" && palFilter !== "all") {
                  if (palFilter === "answered" && !answers[q.id]) return null;
                  if (palFilter === "unanswered" && !!answers[q.id]) return null;
                  if (palFilter === "marked" && !marked[q.id]) return null;
                  if (palFilter === "saved" && !savedQuids.has(q.quid)) return null;
                }
                const st = getQuestionState(q);
                const curCls = idx === qIdx ? "current" : "";

                if (iface === "tcs") {
                  const tcsCls =
                    st === "right" || st === "ans"
                      ? "s-ans"
                      : st === "wrong" || st === "na"
                      ? "s-na"
                      : st === "mr"
                      ? "s-mr"
                      : st === "amr"
                      ? "s-amr"
                      : "s-nv";
                  return (
                    <button
                      key={q.id}
                      type="button"
                      className={`tcs-ico ${tcsCls} ${curCls}`}
                      onClick={() => {
                        setQIdx(idx);
                        setMobPalOpen(false);
                      }}
                    >
                      {idx + 1}
                    </button>
                  );
                }

                const edCls =
                  st === "right"
                    ? "sol-right"
                    : st === "wrong"
                    ? "sol-wrong"
                    : st === "skip"
                    ? "sol-skip"
                    : st;
                return (
                  <button
                    key={q.id}
                    type="button"
                    className={`ed-btn ${edCls} ${curCls}`}
                    onClick={() => {
                      setQIdx(idx);
                      setMobPalOpen(false);
                    }}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>

            {viewMode === "quiz" && (
              <div className="pal-foot">
                <button type="button" className="sp-btn sp-btn-primary" style={{ width: "100%" }} disabled={submitting} onClick={submitQuiz}>
                  {submitting ? "Submitting..." : isPractice ? "Summary" : "Submit Test"}
                </button>
              </div>
            )}
          </aside>
        )}

        <button
          type="button"
          className="tcs-pal-tab"
          onClick={() => setPalCollapsed((c) => !c)}
          aria-label="Toggle Question Palette"
        >
          {palCollapsed ? "‹" : "›"}
        </button>
      </div>

      {/* Bottom Fixed Bar (TCS always + Mobile always) */}
      <div className="cbt-fbar">
        {viewMode === "quiz" && currentQ ? (
          <>
            <button
              type="button"
              className={`btn-tcs-mark ${marked[currentQ.id] ? "active-mark" : ""}`}
              onClick={() => {
                setMarked((prev) => ({ ...prev, [currentQ.id]: !prev[currentQ.id] }));
                if (iface === "tcs") moveNext();
              }}
            >
              🏳 {iface === "tcs" ? (marked[currentQ.id] ? "Unmark & Next" : "Mark for Review & Next") : marked[currentQ.id] ? "Unmark" : "Mark"}
            </button>
            <button
              type="button"
              className="btn-tcs-clear"
              disabled={answerLocked}
              onClick={() => {
                setAnswers((prev) => {
                  const n = { ...prev };
                  delete n[currentQ.id];
                  return n;
                });
                setChecked((prev) => {
                  const n = { ...prev };
                  delete n[currentQ.id];
                  return n;
                });
              }}
            >
              Clear Response
            </button>
            <button type="button" className="btn-tcs-prev" onClick={movePrev}>‹ Previous</button>
            <button type="button" className="btn-tcs-next" onClick={moveNext}>{isPractice ? "Next ›" : "Save & Next ›"}</button>
          </>
        ) : (
          <>
            <button type="button" className="btn-tcs-prev" style={{ marginLeft: 0 }} onClick={movePrev}>‹ Previous</button>
            <button type="button" className="btn-tcs-next" style={{ marginLeft: "auto" }} onClick={moveNext}>Next ›</button>
          </>
        )}
      </div>

      {/* Pause Overlay */}
      {paused && (
        <div style={{ position: "fixed", inset: 0, zIndex: 110, background: "rgba(15,23,42,0.75)", backdropFilter: "blur(6px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div className="sp-card" style={{ maxWidth: 360, width: "100%", textAlign: "center" }}>
            <h2 style={{ margin: "0 0 8px" }}>Test Paused</h2>
            <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--muted)" }}>Your timer and answers are safely paused.</p>
            <button type="button" className="sp-btn sp-btn-primary" style={{ width: "100%" }} onClick={() => setPaused(false)}>
              Resume Test
            </button>
          </div>
        </div>
      )}

      {/* Report Modal */}
      {reportOpen && (
        <div style={{ position: "fixed", inset: 0, zIndex: 115, background: "rgba(15,23,42,0.55)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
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
        <div style={{ position: "fixed", bottom: 72, left: "50%", transform: "translateX(-50%)", background: "#0f172a", color: "#fff", padding: "10px 18px", borderRadius: 999, fontWeight: 600, fontSize: 13, zIndex: 120 }}>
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
