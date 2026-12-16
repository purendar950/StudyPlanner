"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Bookmark, CheckCircle2, Filter, Flag, Globe, Maximize2, Moon, Pause, Play, Sparkles, Sun, User, X } from "lucide-react";
import { apiFetch, apiJson } from "@/lib/api";
import { spStore } from "@/lib/sp-store";
import { computeQuizScores, decodeResponseStream, encodeResponseStream } from "@/lib/stream-codec";
import {
  buildSectionTimers,
  countSectionStatuses,
  deriveOptionalSelectionFromNames,
  getDefaultOptionalSelection,
  getEffectiveSections,
  parseOptionalGroups,
} from "@/lib/test-helpers";
import { getLocalProfile } from "@/lib/supabase";
import type {
  AssembledQuiz,
  LangText,
  QuestionStatEntry,
  QuizQuestion,
  RankSummary,
  SolutionPaletteScope,
  StoredResultRecord,
  TestInterfaceMode,
  TestRunMode,
  TopperEntry,
} from "@/lib/types";
import { MathText, pickImg, pickLang, pickQuestionHtml } from "@/components/MathText";
import { WelcomeInstructions } from "@/components/test/WelcomeInstructions";
import { AttemptListEntry, ResultDashboard } from "@/components/test/ResultDashboard";
import { AiTutorModal } from "@/components/ai/AiTutorModal";
import { useAiShortLabel } from "@/components/ai/FreeAiProviderStrip";
import { SaveQuestionModal } from "@/components/SaveQuestionModal";

function normalizeSections(quiz: AssembledQuiz): { names: string[]; map: Record<string, QuizQuestion[]> } {
  const names = Object.keys(quiz.sections || {});
  const map: Record<string, QuizQuestion[]> = {};
  for (const name of names) {
    const val = quiz.sections[name];
    map[name] = Array.isArray(val) ? val : val.questions || [];
  }
  return { names, map };
}

interface QuestionSolutionPatch {
  answer: string;
  solution_text: LangText;
  solution_image?: string | LangText;
  solution_video?: string;
}

function applySolutionsMap(
  secMap: Record<string, QuizQuestion[]>,
  sols: Record<string, QuestionSolutionPatch> | undefined | null
): Record<string, QuizQuestion[]> {
  if (!sols || Object.keys(sols).length === 0) return secMap;
  const out: Record<string, QuizQuestion[]> = {};
  for (const [secName, list] of Object.entries(secMap)) {
    out[secName] = list.map((q) => {
      const s = sols[q.id];
      if (!s) return q;
      return {
        ...q,
        answer: s.answer ?? q.answer,
        solution_text: s.solution_text ?? q.solution_text,
        solution_image: s.solution_image ?? q.solution_image,
        solution_video: s.solution_video ?? q.solution_video,
      };
    });
  }
  return out;
}

function toRankSummary(r: RankSummary): RankSummary {
  return {
    rank: r.rank,
    percentile: r.percentile,
    isFirstAttempt: r.isFirstAttempt,
    projectedRank: r.projectedRank,
    projectedPercentile: r.projectedPercentile,
    total: r.total,
    avgScore: r.avgScore,
    avgTime: r.avgTime ?? null,
    avgAcc: r.avgAcc ?? null,
    topperScore: r.topperScore ?? null,
    buckets: r.buckets || [],
    scorePool: r.scorePool || [],
  };
}

function makeAttemptSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `s_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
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
  const initialRunMode: TestRunMode =
    rawRun === "practice" || rawRun === "practice_notimer" ? rawRun : "cbt";
  const customMins = Number(sp.get("mins") || 0);
  const isReattempt = sp.get("mode") === "reattempt";
  const isResume = sp.get("resume") === "1";
  const effectiveQuizId = sectionParam ? `${quizId}-${sectionParam.replace(/\s+/g, "").toLowerCase()}` : quizId;

  const [iface, setIface] = useState<TestInterfaceMode>(initialIface);
  const [runMode, setRunMode] = useState<TestRunMode>(initialRunMode);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [quiz, setQuiz] = useState<AssembledQuiz | null>(null);
  const [allSectionNames, setAllSectionNames] = useState<string[]>([]);
  const [optionalSelection, setOptionalSelection] = useState<Record<number, string>>({});
  const [sections, setSections] = useState<Record<string, QuizQuestion[]>>({});
  const [activeSection, setActiveSection] = useState("");
  const [qIdx, setQIdx] = useState(0);

  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [marked, setMarked] = useState<Record<string, boolean>>({});
  const [visited, setVisited] = useState<Record<string, boolean>>({});
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [solRevealed, setSolRevealed] = useState<Record<string, boolean>>({});
  const [qTime, setQTime] = useState<Record<string, number>>({});
  const [secTime, setSecTime] = useState<Record<string, number>>({});
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [secTimersLeft, setSecTimersLeft] = useState<Record<string, number>>({});
  const [lockedSections, setLockedSections] = useState<Record<string, boolean>>({});
  const [elapsed, setElapsed] = useState(0);

  const [viewMode, setViewMode] = useState<"welcome" | "quiz" | "result" | "solution">("quiz");
  const [paused, setPaused] = useState(false);
  const [exitOpen, setExitOpen] = useState(false);
  const [submitOpen, setSubmitOpen] = useState(false);
  const [submitSectionOpen, setSubmitSectionOpen] = useState(false);
  const [reattemptToggle, setReattemptToggle] = useState(false);
  const [palCollapsed, setPalCollapsed] = useState(false);
  const [edFilterOpen, setEdFilterOpen] = useState(false);
  const [mobPalOpen, setMobPalOpen] = useState(false);
  const [palFilter, setPalFilter] = useState<"all" | "ans" | "na" | "nv" | "mr" | "amr">("all");
  const [solFilter, setSolFilter] = useState<"all" | "right" | "wrong" | "skip">("all");
  const [paletteScope, setPaletteScope] = useState<SolutionPaletteScope | null>(null);
  const [swipeNav, setSwipeNav] = useState(false);
  const [qScale, setQScale] = useState(1);
  const [lang, setLang] = useState<"en" | "hi" | "bilingual">("en");
  const [resultRecord, setResultRecord] = useState<StoredResultRecord | null>(null);
  const [attemptList, setAttemptList] = useState<AttemptListEntry[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [checkingQId, setCheckingQId] = useState<string | null>(null);

  const [savedQuids, setSavedQuids] = useState<Set<string>>(new Set());
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState("Wrong Answer");
  const [reportDetails, setReportDetails] = useState("");
  const [reportFile, setReportFile] = useState<File | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const aiShortLabel = useAiShortLabel();
  const [saveTarget, setSaveTarget] = useState<QuizQuestion | null>(null);
  const [toast, setToast] = useState("");
  const [isDark, setIsDark] = useState(true);

  const palGridRef = useRef<HTMLDivElement>(null);
  const touchRef = useRef<{ x: number; y: number; t: number }>({ x: 0, y: 0, t: 0 });
  const answersRef = useRef(answers);
  const markedRef = useRef(marked);
  const visitedRef = useRef(visited);
  const checkedRef = useRef(checked);
  const qTimeRef = useRef(qTime);
  const secTimeRef = useRef(secTime);
  const secondsLeftRef = useRef(secondsLeft);
  const elapsedRef = useRef(elapsed);
  const secTimersLeftRef = useRef(secTimersLeft);
  const lockedSectionsRef = useRef(lockedSections);
  const optionalSelectionRef = useRef(optionalSelection);
  const activeSectionRef = useRef(activeSection);
  const qIdxRef = useRef(qIdx);
  const ifaceRef = useRef(iface);
  const runModeRef = useRef(runMode);
  const viewModeRef = useRef(viewMode);
  const quizRef = useRef(quiz);
  const sectionsRef = useRef(sections);
  const lastCloudSyncRef = useRef(0);
  const currentQRef = useRef<QuizQuestion | null>(null);
  const submittingRef = useRef(false);
  const submittedRef = useRef(false);
  const autoSubmittedRef = useRef(false);
  const reattemptResetDoneRef = useRef(false);
  const attemptSessionRef = useRef<string>(makeAttemptSessionId());
  answersRef.current = answers;
  markedRef.current = marked;
  visitedRef.current = visited;
  checkedRef.current = checked;
  qTimeRef.current = qTime;
  secTimeRef.current = secTime;
  secondsLeftRef.current = secondsLeft;
  elapsedRef.current = elapsed;
  secTimersLeftRef.current = secTimersLeft;
  lockedSectionsRef.current = lockedSections;
  optionalSelectionRef.current = optionalSelection;
  activeSectionRef.current = activeSection;
  qIdxRef.current = qIdx;
  ifaceRef.current = iface;
  runModeRef.current = runMode;
  viewModeRef.current = viewMode;
  quizRef.current = quiz;
  sectionsRef.current = sections;

  const isPractice = runMode === "practice" || runMode === "practice_notimer";
  const isNoTimer = runMode === "practice_notimer";
  const optionalGroups = useMemo(
    () => parseOptionalGroups(quiz?.meta, allSectionNames),
    [quiz, allSectionNames]
  );
  const sectionNames = useMemo(
    () => getEffectiveSections(allSectionNames, optionalGroups, optionalSelection),
    [allSectionNames, optionalGroups, optionalSelection]
  );
  const sectionTimers = useMemo(
    () => buildSectionTimers(quiz, sectionNames),
    [quiz, sectionNames]
  );
  const hasSectionTimers =
    !isPractice && !isNoTimer && sectionNames.some((n) => (sectionTimers[n] || 0) > 0);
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
    setIsDark(document.documentElement.classList.contains("dark-mode"));
  }, []);

  const toggleThemeMode = () => {
    setIsDark((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle("dark-mode", next);
      try {
        localStorage.setItem("sp_theme", next ? "dark" : "light");
      } catch {}
      return next;
    });
  };

  useEffect(() => {
    const grid = palGridRef.current;
    if (!grid) return;
    const cur = grid.querySelector(".current") as HTMLElement | null;
    if (!cur) return;
    const gr = grid.getBoundingClientRect();
    const cr = cur.getBoundingClientRect();
    if (cr.top < gr.top) grid.scrollTop -= gr.top - cr.top + 8;
    else if (cr.bottom > gr.bottom) grid.scrollTop += cr.bottom - gr.bottom + 8;
  }, [qIdx, activeSection, iface, palCollapsed]);

  useEffect(() => {
    setIface(initialIface);
    setRunMode(initialRunMode);
  }, [initialIface, initialRunMode]);

  const loadAttemptList = useCallback(async () => {
    try {
      const res = await apiJson<{ attempts: AttemptListEntry[] }>(`/attempts/list?quiz_id=${encodeURIComponent(effectiveQuizId)}`);
      setAttemptList(res.attempts || []);
    } catch {}
  }, [effectiveQuizId]);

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
        let loaded: AssembledQuiz;
        let resHeaders: Headers | null = null;
        if (quizId === "saved-custom") {
          const rawCustom = sessionStorage.getItem("sp_saved_custom_quiz");
          if (!rawCustom) throw new Error("Custom saved test session expired. Please launch from Saved Questions.");
          loaded = JSON.parse(rawCustom) as AssembledQuiz;
        } else {
          const qs = sectionParam ? `?section=${encodeURIComponent(sectionParam)}` : "";
          const res = await apiFetch(`/quizzes/${encodeURIComponent(quizId)}${qs}`);
          if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            throw new Error(body.detail || `HTTP ${res.status}`);
          }
          resHeaders = res.headers;
          loaded = (await res.json()) as AssembledQuiz;
        }
        if (!active) return;

        let { names, map } = normalizeSections(loaded);
        const groups = parseOptionalGroups(loaded.meta, names);
        let initOptSel = getDefaultOptionalSelection(groups);
        let effNames = getEffectiveSections(names, groups, initOptSel);
        const initSecTimers = buildSectionTimers(loaded, names);

        const fetchFullSolutions = async (curMap: Record<string, QuizQuestion[]>) => {
          if (quizId === "saved-custom") return curMap;
          const sqs = sectionParam ? `?section=${encodeURIComponent(sectionParam)}` : "";
          const solRes = await apiJson<{ ok: boolean; solutions: Record<string, QuestionSolutionPatch> }>(
            `/quizzes/${encodeURIComponent(quizId)}/solutions${sqs}`
          ).catch(() => null);
          return solRes?.solutions ? applySolutionsMap(curMap, solRes.solutions) : curMap;
        };

        const hydrateCheckedSubset = async (
          curMap: Record<string, QuizQuestion[]>,
          checkedIds: string[],
          modeForCheck: TestRunMode
        ) => {
          if (quizId === "saved-custom" || checkedIds.length === 0) return curMap;
          if (modeForCheck !== "practice" && modeForCheck !== "practice_notimer") return curMap;
          const sqs = sectionParam ? `?section=${encodeURIComponent(sectionParam)}` : "";
          const wanted = new Set(checkedIds);
          const targets: QuizQuestion[] = [];
          for (const list of Object.values(curMap)) {
            for (const q of list) {
              if (wanted.has(q.id) && !q.answer) targets.push(q);
            }
          }
          if (targets.length === 0) return curMap;
          const entries = await Promise.all(
            targets.slice(0, 100).map((q) =>
              apiJson<QuestionSolutionPatch & { lid: string }>(
                `/quizzes/${encodeURIComponent(quizId)}/check${sqs}`,
                { method: "POST", body: JSON.stringify({ lid: q.id, quid: q.quid, runMode: modeForCheck }) }
              ).catch(() => null)
            )
          );
          const patchMap: Record<string, QuestionSolutionPatch> = {};
          for (const res of entries) {
            if (res?.lid) patchMap[res.lid] = res;
          }
          return applySolutionsMap(curMap, patchMap);
        };

        setQuiz(loaded);
        setAllSectionNames(names);
        setOptionalSelection(initOptSel);
        setSections(map);
        setActiveSection(effNames[0] || "");
        setSecTimersLeft(initSecTimers);
        const totalSec = customMins > 0 ? customMins * 60 : Number(loaded.meta.duration_seconds || 900);

        if (isReattempt && !isResume && !reattemptResetDoneRef.current) {
          reattemptResetDoneRef.current = true;
          attemptSessionRef.current = makeAttemptSessionId();
          submittedRef.current = false;
          autoSubmittedRef.current = false;
          spStore.remove(resultKey);
          spStore.remove(stateKey);
          if (resHeaders?.get("X-SP-Attempt-Status") === "in_progress") {
            apiFetch(`/attempts/progress?quiz_id=${encodeURIComponent(effectiveQuizId)}`, {
              method: "DELETE",
            }).catch(() => {});
          }
          if (typeof window !== "undefined") {
            try {
              const cleanUrl = new URL(window.location.href);
              if (cleanUrl.searchParams.has("mode")) {
                cleanUrl.searchParams.delete("mode");
                window.history.replaceState(window.history.state, "", cleanUrl.toString());
              }
            } catch {}
          }
        }

        const hasCloudInProgress = resHeaders?.get("X-SP-Attempt-Status") === "in_progress";
        let savedRaw = !isReattempt && !isResume && !hasCloudInProgress ? spStore.get(resultKey) : null;
        const localStateRaw = !isReattempt ? spStore.get(stateKey) : null;
        const localStateParsed = localStateRaw ? (() => { try { return JSON.parse(localStateRaw); } catch { return null; } })() : null;
        let resumedFromCloud = false;

        if (!savedRaw && !(isReattempt && !isResume) && resHeaders) {
          const xAttempt = resHeaders.get("X-SP-Attempt");
          const xStatus = resHeaders.get("X-SP-Attempt-Status") || "";
          const shouldFetchCloud = xAttempt !== "0" && (!localStateParsed || xStatus === "in_progress" || isResume);
          if (shouldFetchCloud) {
            interface CloudResumeState {
              sessionId?: string;
              iface?: TestInterfaceMode;
              runMode?: TestRunMode;
              activeSection?: string;
              qIdx?: number;
              secondsLeft?: number;
              elapsed?: number;
              secTimersLeft?: Record<string, number>;
              lockedSections?: Record<string, boolean>;
              optionalSelection?: Record<number, string>;
              visited?: string[];
              checked?: string[];
            }
            interface CloudAttemptResponse {
              found: boolean;
              status?: "completed" | "in_progress";
              atNo?: number;
              score?: number;
              correct?: number;
              wrong?: number;
              timeTaken?: number;
              responseStream?: string;
              sections?: Record<string, { timeTaken?: number }>;
              resumeState?: CloudResumeState;
              createdAt?: string;
            }
            const cloud = await apiJson<CloudAttemptResponse>(
              `/attempts/latest?quiz_id=${encodeURIComponent(effectiveQuizId)}`
            ).catch((): CloudAttemptResponse => ({ found: false }));

            if (cloud.found && cloud.status === "in_progress") {
              const cloudMs = cloud.createdAt ? new Date(cloud.createdAt).getTime() : 0;
              const localMs = Number(localStateParsed?.updatedAt || 0);
              if (!localStateParsed || isResume || cloudMs >= localMs) {
                const rs = cloud.resumeState || {};
                if (rs.sessionId) attemptSessionRef.current = String(rs.sessionId);
                if (rs.iface === "tcs" || rs.iface === "ediquity") setIface(rs.iface);
                if (rs.runMode === "cbt" || rs.runMode === "practice" || rs.runMode === "practice_notimer") {
                  setRunMode(rs.runMode);
                }
                if (rs.optionalSelection && Object.keys(rs.optionalSelection).length > 0) {
                  initOptSel = rs.optionalSelection;
                  setOptionalSelection(initOptSel);
                  effNames = getEffectiveSections(names, groups, initOptSel);
                } else if (cloud.sections && groups.length > 0) {
                  initOptSel = deriveOptionalSelectionFromNames(groups, Object.keys(cloud.sections));
                  setOptionalSelection(initOptSel);
                  effNames = getEffectiveSections(names, groups, initOptSel);
                }
                const dec = decodeResponseStream(cloud.responseStream || "", effNames, map);
                setAnswers(dec.answers);
                setMarked(dec.marked);
                setQTime(dec.questionTime);
                if (cloud.sections) {
                  setSecTime(Object.fromEntries(Object.entries(cloud.sections).map(([k, v]) => [k, Number(v?.timeTaken || 0)])));
                }
                if (Array.isArray(rs.visited)) {
                  const vMap: Record<string, boolean> = {};
                  for (const qid of rs.visited) vMap[qid] = true;
                  setVisited(vMap);
                }
                if (Array.isArray(rs.checked)) {
                  const cMap: Record<string, boolean> = {};
                  for (const qid of rs.checked) cMap[qid] = true;
                  setChecked(cMap);
                  if (rs.checked.length > 0) {
                    const mMode = rs.runMode || initialRunMode;
                    map = await hydrateCheckedSubset(map, rs.checked, mMode);
                    if (!active) return;
                    setSections(map);
                  }
                }
                if (rs.secTimersLeft) setSecTimersLeft({ ...initSecTimers, ...rs.secTimersLeft });
                if (rs.lockedSections) setLockedSections(rs.lockedSections);

                const targetSec = rs.activeSection && effNames.includes(rs.activeSection) ? rs.activeSection : effNames[0] || "";
                const targetLen = (map[targetSec] || []).length;
                const targetQIdx = typeof rs.qIdx === "number" ? Math.max(0, Math.min(Math.max(0, targetLen - 1), rs.qIdx)) : 0;
                setActiveSection(targetSec);
                setQIdx(targetQIdx);
                setElapsed(typeof rs.elapsed === "number" ? rs.elapsed : Number(cloud.timeTaken || 0));
                setSecondsLeft(
                  typeof rs.secondsLeft === "number"
                    ? rs.secondsLeft
                    : Math.max(0, totalSec - Number(cloud.timeTaken || 0))
                );
                setPaused(false);
                setViewMode("quiz");
                resumedFromCloud = true;
              }
            } else if (cloud.found && cloud.responseStream && !localStateParsed && !isPractice) {
              map = await fetchFullSolutions(map);
              if (!active) return;
              setSections(map);
              if (cloud.sections && groups.length > 0) {
                initOptSel = deriveOptionalSelectionFromNames(groups, Object.keys(cloud.sections));
                setOptionalSelection(initOptSel);
                effNames = getEffectiveSections(names, groups, initOptSel);
                setActiveSection(effNames[0] || "");
              }
              const dec = decodeResponseStream(cloud.responseStream, effNames, map);
              const computed = computeQuizScores(effNames, map, dec.answers, {}, loaded.meta.qualifying_sections || []);
              const rankRes = await apiJson<RankSummary & { toppers: TopperEntry[]; questionStats?: StoredResultRecord["questionStats"] }>(
                `/attempts/rank-and-toppers?quiz_id=${encodeURIComponent(effectiveQuizId)}&score=${computed.totalMarks}&time_taken=${cloud.timeTaken || 0}&total_marks=${computed.maxTotalMarks}&at_no=${cloud.atNo || 1}`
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
                rankData: toRankSummary(rankRes),
                toppersList: rankRes.toppers || [],
                questionStats: rankRes.questionStats,
              };
              savedRaw = JSON.stringify(rec);
              spStore.set(resultKey, savedRaw);
            }
          }
        }

        if (resumedFromCloud) {
          // Already initialized directly into quiz view from cloud in-progress state
        } else if (savedRaw && !isPractice) {
          map = await fetchFullSolutions(map);
          if (!active) return;
          setSections(map);
          const parsed = JSON.parse(savedRaw) as StoredResultRecord;
          if (parsed.payload.sections && groups.length > 0) {
            initOptSel = deriveOptionalSelectionFromNames(groups, Object.keys(parsed.payload.sections));
            setOptionalSelection(initOptSel);
            effNames = getEffectiveSections(names, groups, initOptSel);
            setActiveSection(effNames[0] || "");
          }
          const dec = decodeResponseStream(parsed.payload.responseStream, effNames, map);
          setAnswers(dec.answers);
          setMarked(dec.marked);
          setQTime(dec.questionTime);

          const rescored = computeQuizScores(
            effNames,
            map,
            dec.answers,
            Object.fromEntries(Object.entries(parsed.payload.sections || {}).map(([k, v]) => [k, v.timeTaken || 0])),
            loaded.meta.qualifying_sections || []
          );
          if (parsed.payload.atNo && rescored.totalMarks !== parsed.payload.score) {
            const upd = await apiJson<RankSummary & {
              score?: number;
              totalMarks?: number;
              correct?: number;
              wrong?: number;
              timeTaken?: number;
              sections?: Record<string, { score: number; total: number; correct: number; wrong: number; unattempted: number; timeTaken: number }>;
              toppers: TopperEntry[];
              questionStats?: StoredResultRecord["questionStats"];
            }>("/attempts/update", {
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
              parsed.payload.score = upd.score ?? rescored.totalMarks;
              parsed.payload.total = upd.totalMarks ?? rescored.maxTotalMarks;
              parsed.payload.correct = upd.correct ?? rescored.totalCorrect;
              parsed.payload.wrong = upd.wrong ?? rescored.totalWrong;
              parsed.payload.sections = upd.sections ?? rescored.sectionalData;
              parsed.rankData = toRankSummary(upd);
              parsed.toppersList = upd.toppers || [];
              if (upd.questionStats) parsed.questionStats = upd.questionStats;
              spStore.set(resultKey, JSON.stringify(parsed));
            }
          }
          setResultRecord(parsed);
          setViewMode("result");
          loadAttemptList();
          if (quizId !== "saved-custom") {
            apiJson<RankSummary & { toppers: TopperEntry[]; questionStats?: StoredResultRecord["questionStats"] }>(
              `/attempts/rank-and-toppers?quiz_id=${encodeURIComponent(effectiveQuizId)}&score=${parsed.payload.score}&time_taken=${parsed.payload.timeTaken}&total_marks=${parsed.payload.total}&at_no=${parsed.payload.atNo || 1}`
            )
              .then((fresh) => {
                if (!active) return;
                const nextRec: StoredResultRecord = {
                  ...parsed,
                  rankData: toRankSummary(fresh),
                  toppersList: fresh.toppers || parsed.toppersList || [],
                  questionStats: fresh.questionStats || parsed.questionStats,
                };
                setResultRecord(nextRec);
                spStore.set(resultKey, JSON.stringify(nextRec));
              })
              .catch(() => {});
          }
        } else if (localStateParsed) {
          const st = localStateParsed;
          if (st.sessionId) attemptSessionRef.current = String(st.sessionId);
          setAnswers(st.answers || {});
          setMarked(st.marked || {});
          setVisited(st.visited || {});
          setChecked(st.checked || {});
          if (st.checked && Object.keys(st.checked).length > 0) {
            map = await hydrateCheckedSubset(
              map,
              Object.keys(st.checked).filter((k) => st.checked[k]),
              initialRunMode
            );
            if (!active) return;
            setSections(map);
          }
          setQTime(st.qTime || {});
          setSecTime(st.secTime || {});
          if (st.optionalSelection) setOptionalSelection(st.optionalSelection);
          if (st.secTimersLeft) setSecTimersLeft({ ...initSecTimers, ...st.secTimersLeft });
          if (st.lockedSections) setLockedSections(st.lockedSections);
          if (st.activeSection && names.includes(st.activeSection)) setActiveSection(st.activeSection);
          if (typeof st.qIdx === "number" && st.qIdx >= 0) setQIdx(st.qIdx);
          setSecondsLeft(typeof st.secondsLeft === "number" ? st.secondsLeft : totalSec);
          setElapsed(typeof st.elapsed === "number" ? st.elapsed : 0);
          setViewMode("quiz");
        } else {
          setSecondsLeft(totalSec);
          setElapsed(0);
          setViewMode(initialRunMode === "cbt" ? "welcome" : "quiz");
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
  }, [quizId, sectionParam, effectiveQuizId, isReattempt, isResume, isPractice, initialRunMode, customMins, resultKey, stateKey, username, loadAttemptList]);

  const activeQuestions = useMemo(() => sections[activeSection] || [], [sections, activeSection]);
  const currentQ = activeQuestions[qIdx] || null;
  currentQRef.current = currentQ;

  const scopedSequence = useMemo(() => {
    if (!paletteScope) return [];
    const seen = new Set<string>();
    const flat: Array<{
      id: string;
      qNo: number;
      sName: string;
      qIdxInSec: number;
      groupName: string;
      groupStatus?: "weak" | "moderate" | "strong" | null;
      idxInGroup: number;
      groupLen: number;
    }> = [];
    for (const g of paletteScope.groups) {
      g.items.forEach((it, idxInGroup) => {
        if (seen.has(it.id)) return;
        seen.add(it.id);
        flat.push({
          ...it,
          groupName: g.name,
          groupStatus: g.status,
          idxInGroup,
          groupLen: g.items.length,
        });
      });
    }
    return flat;
  }, [paletteScope]);

  const activeScopeItem = useMemo(() => {
    if (!paletteScope || !currentQ || viewMode !== "solution") return null;
    const idx = scopedSequence.findIndex((x) => x.id === currentQ.id);
    if (idx < 0) return null;
    return { item: scopedSequence[idx], seqIdx: idx, total: scopedSequence.length };
  }, [paletteScope, currentQ, viewMode, scopedSequence]);

  useEffect(() => {
    if (currentQ && viewMode === "quiz") {
      setVisited((prev) => (prev[currentQ.id] ? prev : { ...prev, [currentQ.id]: true }));
    }
  }, [currentQ, viewMode]);

  const submitQuiz = useCallback(async () => {
    if (!quiz || submittingRef.current || submittedRef.current) return;
    setSubmitOpen(false);
    setSubmitError("");
    submittingRef.current = true;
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
      const qOutcomes: Record<string, "right" | "wrong" | "skip"> = {};
      const qDetails: Record<string, { outcome: "right" | "wrong" | "skip"; ans: string; time: number }> = {};
      for (const sName of sectionNames) {
        for (const q of sections[sName] || []) {
          const ans = answersRef.current[q.id];
          const outcome: "right" | "wrong" | "skip" = !ans ? "skip" : ans === String(q.answer) ? "right" : "wrong";
          qOutcomes[q.id] = outcome;
          qDetails[q.id] = {
            outcome,
            ans: ans || "0",
            time: Math.max(0, Math.round(qTimeRef.current[q.id] || 0)),
          };
        }
      }

      const saved = quizId === "saved-custom"
        ? {
            atNo: 1,
            createdAt: new Date().toISOString(),
            score: scores.totalMarks,
            totalMarks: scores.maxTotalMarks,
            correct: scores.totalCorrect,
            wrong: scores.totalWrong,
            timeTaken,
            sections: scores.sectionalData,
            rank: 1,
            percentile: "100.00",
            total: 1,
            avgScore: scores.totalMarks,
            toppers: [],
            scorePool: [],
            questionStats: undefined,
          }
        : await apiJson<{
            atNo: number;
            createdAt: string;
            score?: number;
            totalMarks?: number;
            correct?: number;
            wrong?: number;
            timeTaken?: number;
            sections?: typeof scores.sectionalData;
            rank: number;
            percentile: string;
            total: number;
            avgScore: number | null;
            toppers: TopperEntry[];
            scorePool?: number[];
            questionStats?: Record<string, QuestionStatEntry>;
            solutions?: Record<string, QuestionSolutionPatch>;
          }>("/attempts/save", {
            method: "POST",
            body: JSON.stringify({
              quizId: effectiveQuizId,
              attemptsKey: quiz.meta.attemptsKey || "default",
              sessionId: attemptSessionRef.current,
              score: scores.totalMarks,
              totalMarks: scores.maxTotalMarks,
              correct: scores.totalCorrect,
              wrong: scores.totalWrong,
              timeTaken,
              responseStream: stream,
              sections: scores.sectionalData,
              qOutcomes,
              qDetails,
            }),
          });

      if ("solutions" in saved && saved.solutions) {
        setSections((prev) => applySolutionsMap(prev, saved.solutions));
      }

      const finalScore = saved.score ?? scores.totalMarks;
      const finalTotal = saved.totalMarks ?? scores.maxTotalMarks;
      const finalCorrect = saved.correct ?? scores.totalCorrect;
      const finalWrong = saved.wrong ?? scores.totalWrong;
      const finalTimeTaken = saved.timeTaken ?? timeTaken;
      const finalSections = saved.sections ?? scores.sectionalData;

      const record: StoredResultRecord = {
        submitted: true,
        payload: {
          name: username,
          score: finalScore,
          total: finalTotal,
          correct: finalCorrect,
          wrong: finalWrong,
          timeTaken: finalTimeTaken,
          quizId: effectiveQuizId,
          attemptsKey: quiz.meta.attemptsKey || "default",
          sections: finalSections,
          responseStream: stream,
          submittedAt: Date.now(),
          atNo: saved.atNo,
          createdAt: saved.createdAt,
        },
        rankData: toRankSummary(saved as RankSummary),
        toppersList: saved.toppers || [],
        questionStats: saved.questionStats,
      };

      submittedRef.current = true;
      autoSubmittedRef.current = false;
      spStore.set(resultKey, JSON.stringify(record));
      spStore.set(qsumKey, JSON.stringify({ score: finalScore, submittedAt: Date.now() }));
      spStore.remove(stateKey);
      spStore.enforceMaxAttempts(username);

      setResultRecord(record);
      setViewMode("result");
      if (quizId === "saved-custom" && quiz.meta.attemptsKey === "mistakes") {
        const solvedQuids = sectionNames
          .flatMap((n) => sections[n] || [])
          .filter((q) => q.quid && answersRef.current[q.id] === String(q.answer))
          .map((q) => q.quid);
        if (solvedQuids.length > 0) {
          apiJson("/mistakes/resolve", {
            method: "POST",
            body: JSON.stringify({ quids: solvedQuids }),
          }).catch(() => {});
        }
      }
      loadAttemptList();
    } catch (e: unknown) {
      setSubmitError(
        e instanceof Error
          ? e.message
          : "Failed to submit test. Check your internet connection and tap Retry."
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }, [quiz, customMins, isNoTimer, sectionNames, sections, effectiveQuizId, username, resultKey, qsumKey, stateKey, loadAttemptList]);

  const lockAndAdvanceSection = useCallback(() => {
    setLockedSections((prev) => ({ ...prev, [activeSection]: true }));
    const idx = sectionNames.indexOf(activeSection);
    if (idx >= 0 && idx < sectionNames.length - 1) {
      const nextSec = sectionNames[idx + 1];
      setActiveSection(nextSec);
      setQIdx(0);
      showToast(`Section "${activeSection}" locked — moved to "${nextSec}"`);
    } else if (!autoSubmittedRef.current) {
      autoSubmittedRef.current = true;
      void submitQuiz();
    }
  }, [activeSection, sectionNames, submitQuiz]);

  const lockAndAdvanceRef = useRef(lockAndAdvanceSection);
  const submitQuizRef = useRef(submitQuiz);
  lockAndAdvanceRef.current = lockAndAdvanceSection;
  submitQuizRef.current = submitQuiz;

  useEffect(() => {
    if (viewMode !== "quiz" || !quiz || paused || submittedRef.current) return;

    const baseNow = Date.now();
    const endAtMs = baseNow + Math.max(0, secondsLeftRef.current) * 1000;
    const startElapsedMs = baseNow - Math.max(0, elapsedRef.current) * 1000;
    let trackedSec = activeSectionRef.current;
    const curSecInit = secTimersLeftRef.current[trackedSec] ?? sectionTimers[trackedSec] ?? 60;
    let secEndAtMs = baseNow + Math.max(0, curSecInit) * 1000;
    let prevClockMs = baseNow;
    let qFracMs = 0;
    let secFracMs = 0;

    const timer = window.setInterval(() => {
      if (submittedRef.current) {
        window.clearInterval(timer);
        return;
      }
      const now = Date.now();
      const dtMs = Math.max(0, now - prevClockMs);
      prevClockMs = now;

      if (isNoTimer) {
        const nextElapsed = Math.max(0, Math.floor((now - startElapsedMs) / 1000));
        if (nextElapsed !== elapsedRef.current) {
          elapsedRef.current = nextElapsed;
          setElapsed(nextElapsed);
        }
      } else if (hasSectionTimers) {
        const curSec = activeSectionRef.current;
        if (curSec !== trackedSec) {
          trackedSec = curSec;
          const left = secTimersLeftRef.current[curSec] ?? sectionTimers[curSec] ?? 60;
          secEndAtMs = now + Math.max(0, left) * 1000;
        }
        const nextLeft = Math.max(0, Math.ceil((secEndAtMs - now) / 1000));
        if (nextLeft !== (secTimersLeftRef.current[curSec] ?? nextLeft)) {
          secTimersLeftRef.current = { ...secTimersLeftRef.current, [curSec]: nextLeft };
          setSecTimersLeft((prev) => ({ ...prev, [curSec]: nextLeft }));
        }
        if (nextLeft <= 0 && !autoSubmittedRef.current) {
          lockAndAdvanceRef.current();
          secEndAtMs = now + 1000;
        }
      } else {
        const nextLeft = Math.max(0, Math.ceil((endAtMs - now) / 1000));
        if (nextLeft !== secondsLeftRef.current) {
          secondsLeftRef.current = nextLeft;
          setSecondsLeft(nextLeft);
        }
        if (nextLeft <= 0) {
          window.clearInterval(timer);
          if (!autoSubmittedRef.current) {
            autoSubmittedRef.current = true;
            void submitQuizRef.current();
          }
          return;
        }
      }

      const curQ = currentQRef.current;
      const curSec = activeSectionRef.current;
      if (curQ && (!isNoTimer || answersRef.current[curQ.id] == null)) {
        qFracMs += dtMs;
        if (qFracMs >= 1000) {
          const whole = Math.floor(qFracMs / 1000);
          qFracMs -= whole * 1000;
          setQTime((prev) => ({ ...prev, [curQ.id]: (prev[curQ.id] || 0) + whole }));
        }
      }
      if (curSec) {
        secFracMs += dtMs;
        if (secFracMs >= 1000) {
          const whole = Math.floor(secFracMs / 1000);
          secFracMs -= whole * 1000;
          setSecTime((prev) => ({ ...prev, [curSec]: (prev[curSec] || 0) + whole }));
        }
      }
    }, 250);

    return () => window.clearInterval(timer);
  }, [viewMode, quiz, paused, isNoTimer, hasSectionTimers, sectionTimers]);

  const syncProgressToCloud = useCallback(
    async (explicit = false) => {
      const qz = quizRef.current;
      if (
        !qz ||
        quizId === "saved-custom" ||
        viewModeRef.current !== "quiz" ||
        submittingRef.current ||
        submittedRef.current
      ) {
        return;
      }
      const ansCount = Object.keys(answersRef.current).length;
      const mkCount = Object.keys(markedRef.current).length;
      const chkCount = Object.keys(checkedRef.current).length;
      if (!explicit && ansCount === 0 && mkCount === 0 && chkCount === 0) return;

      const curGroups = parseOptionalGroups(qz.meta, allSectionNames);
      const effNames = getEffectiveSections(allSectionNames, curGroups, optionalSelectionRef.current);
      const totalSec = customMins > 0 ? customMins * 60 : Number(qz.meta.duration_seconds || 900);
      const timeTaken = runModeRef.current === "practice_notimer"
        ? elapsedRef.current
        : Math.max(0, totalSec - secondsLeftRef.current);
      const stream = encodeResponseStream(
        effNames,
        sectionsRef.current,
        answersRef.current,
        qTimeRef.current,
        markedRef.current
      );
      const scores = computeQuizScores(
        effNames,
        sectionsRef.current,
        answersRef.current,
        secTimeRef.current,
        qz.meta.qualifying_sections || []
      );
      const totalQuestions = effNames.reduce((s, n) => s + (sectionsRef.current[n]?.length || 0), 0);

      lastCloudSyncRef.current = Date.now();
      await apiFetch("/attempts/progress", {
        method: "POST",
        keepalive: true,
        body: JSON.stringify({
          quizId: effectiveQuizId,
          attemptsKey: qz.meta.attemptsKey || "default",
          score: scores.totalMarks,
          totalMarks: scores.maxTotalMarks,
          correct: scores.totalCorrect,
          wrong: scores.totalWrong,
          timeTaken,
          responseStream: stream,
          sections: scores.sectionalData,
          resumeState: {
            sessionId: attemptSessionRef.current,
            iface: ifaceRef.current,
            runMode: runModeRef.current,
            activeSection: activeSectionRef.current,
            qIdx: qIdxRef.current,
            secondsLeft: secondsLeftRef.current,
            elapsed: elapsedRef.current,
            secTimersLeft: secTimersLeftRef.current,
            lockedSections: lockedSectionsRef.current,
            optionalSelection: optionalSelectionRef.current,
            visited: Object.keys(visitedRef.current),
            checked: Object.keys(checkedRef.current),
            totalQuestions,
            answeredCount: ansCount,
            markedCount: mkCount,
          },
        }),
      }).catch(() => {});
    },
    [quizId, allSectionNames, customMins, effectiveQuizId]
  );

  useEffect(() => {
    if (viewMode !== "quiz" || !quiz || submitting || submittedRef.current) return;
    spStore.set(
      stateKey,
      JSON.stringify({
        sessionId: attemptSessionRef.current,
        answers,
        marked,
        visited,
        checked,
        qTime,
        secTime,
        secondsLeft,
        elapsed,
        optionalSelection,
        secTimersLeft,
        lockedSections,
        activeSection,
        qIdx,
        updatedAt: Date.now(),
      })
    );
  }, [
    viewMode,
    quiz,
    answers,
    marked,
    visited,
    checked,
    qTime,
    secTime,
    secondsLeft,
    elapsed,
    optionalSelection,
    secTimersLeft,
    lockedSections,
    activeSection,
    qIdx,
    submitting,
    stateKey,
  ]);

  useEffect(() => {
    if (viewMode !== "quiz" || !quiz || paused || submitting || submittedRef.current) return;
    if (Date.now() - lastCloudSyncRef.current >= 15000) {
      void syncProgressToCloud(false);
    }
  }, [viewMode, quiz, paused, answers, marked, checked, qIdx, activeSection, syncProgressToCloud]);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "hidden") {
        void syncProgressToCloud(false);
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [syncProgressToCloud]);

  const moveNext = () => {
    if (viewMode === "solution" && paletteScope && scopedSequence.length > 0 && currentQ) {
      const curIdx = scopedSequence.findIndex((x) => x.id === currentQ.id);
      if (curIdx >= 0 && curIdx < scopedSequence.length - 1) {
        const nxt = scopedSequence[curIdx + 1];
        setActiveSection(nxt.sName);
        setQIdx(nxt.qIdxInSec);
        return;
      }
      if (curIdx >= scopedSequence.length - 1) return;
    }
    if (qIdx < activeQuestions.length - 1) {
      setQIdx(qIdx + 1);
    } else if (!(hasSectionTimers && viewMode === "quiz")) {
      const sIdx = sectionNames.indexOf(activeSection);
      if (sIdx >= 0 && sIdx < sectionNames.length - 1) {
        setActiveSection(sectionNames[sIdx + 1]);
        setQIdx(0);
      }
    }
  };

  const movePrev = () => {
    if (viewMode === "solution" && paletteScope && scopedSequence.length > 0 && currentQ) {
      const curIdx = scopedSequence.findIndex((x) => x.id === currentQ.id);
      if (curIdx > 0) {
        const prv = scopedSequence[curIdx - 1];
        setActiveSection(prv.sName);
        setQIdx(prv.qIdxInSec);
        return;
      }
      if (curIdx === 0) return;
    }
    if (qIdx > 0) {
      setQIdx(qIdx - 1);
    } else if (!(hasSectionTimers && viewMode === "quiz")) {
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
    if (isPractice && checked[q.id]) {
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
  }, [activeQuestions, answers, marked, visited, viewMode, isPractice, checked]);

  const totalQuestionsAll = useMemo(
    () => sectionNames.reduce((acc, n) => acc + (sections[n]?.length || 0), 0),
    [sectionNames, sections]
  );
  const totalAnsweredAll = useMemo(() => Object.keys(answers).length, [answers]);

  const switchToAttempt = async (atNo: number) => {
    if (!quiz) return;
    try {
      const res = await apiJson<{
        found: boolean;
        atNo: number;
        score: number;
        correct: number;
        wrong: number;
        timeTaken: number;
        responseStream: string;
        createdAt: string;
      }>(`/attempts/by-no?quiz_id=${encodeURIComponent(effectiveQuizId)}&at_no=${atNo}`);
      if (!res.found) return;
      const dec = decodeResponseStream(res.responseStream, sectionNames, sections);
      let hydratedSections = sections;
      if (quizId !== "saved-custom" && Object.values(sections).some((list) => list.some((q) => !q.answer))) {
        const sqs = sectionParam ? `?section=${encodeURIComponent(sectionParam)}` : "";
        const solRes = await apiJson<{ ok: boolean; solutions: Record<string, QuestionSolutionPatch> }>(
          `/quizzes/${encodeURIComponent(quizId)}/solutions${sqs}`
        ).catch(() => null);
        if (solRes?.solutions) {
          hydratedSections = applySolutionsMap(sections, solRes.solutions);
          setSections(hydratedSections);
        }
      }
      const computed = computeQuizScores(sectionNames, hydratedSections, dec.answers, {}, quiz.meta.qualifying_sections || []);
      const rankRes = await apiJson<RankSummary & { toppers: TopperEntry[]; questionStats?: StoredResultRecord["questionStats"] }>(
        `/attempts/rank-and-toppers?quiz_id=${encodeURIComponent(effectiveQuizId)}&score=${computed.totalMarks}&time_taken=${res.timeTaken}&total_marks=${computed.maxTotalMarks}&at_no=${res.atNo}`
      );
      setAnswers(dec.answers);
      setMarked(dec.marked);
      setQTime(dec.questionTime);
      setResultRecord({
        submitted: true,
        payload: {
          name: username,
          score: computed.totalMarks,
          total: computed.maxTotalMarks,
          correct: computed.totalCorrect,
          wrong: computed.totalWrong,
          timeTaken: res.timeTaken,
          quizId: effectiveQuizId,
          attemptsKey: quiz.meta.attemptsKey || "default",
          sections: computed.sectionalData,
          responseStream: res.responseStream,
          submittedAt: Date.now(),
          atNo: res.atNo,
          createdAt: res.createdAt,
        },
        rankData: toRankSummary(rankRes),
        toppersList: rankRes.toppers || [],
        questionStats: rankRes.questionStats,
      });
    } catch {}
  };

  const handleReattemptFresh = () => {
    if (!quiz) return;
    attemptSessionRef.current = makeAttemptSessionId();
    submittedRef.current = false;
    autoSubmittedRef.current = false;
    setSubmitError("");
    spStore.remove(resultKey);
    spStore.remove(stateKey);
    setAnswers({});
    setMarked({});
    setVisited({});
    setChecked({});
    setSolRevealed({});
    setQTime({});
    setSecTime({});
    setLockedSections({});
    setSecTimersLeft(buildSectionTimers(quiz, sectionNames));
    const totalSec = customMins > 0 ? customMins * 60 : Number(quiz.meta.duration_seconds || 900);
    setSecondsLeft(totalSec);
    setElapsed(0);
    setActiveSection(sectionNames[0] || "");
    setQIdx(0);
    setViewMode(runMode === "cbt" ? "welcome" : "quiz");
  };

  const handleRetryWrongSkip = () => {
    if (!quiz) return;
    const keepChecked: Record<string, boolean> = {};
    const keepAnswers: Record<string, string> = {};
    for (const sName of sectionNames) {
      for (const q of sections[sName] || []) {
        if (answers[q.id] === String(q.answer)) {
          keepAnswers[q.id] = answers[q.id];
          keepChecked[q.id] = true;
        }
      }
    }
    setAnswers(keepAnswers);
    setChecked(keepChecked);
    setRunMode("practice");
    setActiveSection(sectionNames[0] || "");
    setQIdx(0);
    setViewMode("quiz");
  };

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
      setSaveTarget(q);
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

  const totalDurSec = customMins > 0 ? customMins * 60 : Number(quiz.meta.duration_seconds || 900);

  if (viewMode === "welcome") {
    return (
      <WelcomeInstructions
        title={quiz.meta.title}
        iface={iface}
        sections={sections}
        sectionNames={sectionNames}
        durationMinutes={Math.max(1, Math.round(totalDurSec / 60))}
        sectionTimers={sectionTimers}
        qualifyingSections={quiz.meta.qualifying_sections || []}
        optionalGroups={optionalGroups}
        optionalSelection={optionalSelection}
        onOptionalSelect={(gIdx, chosen) => {
          const nextSel = { ...optionalSelection, [gIdx]: chosen };
          setOptionalSelection(nextSel);
          const nextEff = getEffectiveSections(allSectionNames, optionalGroups, nextSel);
          if (!nextEff.includes(activeSection)) setActiveSection(nextEff[0] || "");
        }}
        lang={lang}
        onLangChange={setLang}
        onBack={() =>
          quizId === "saved-custom"
            ? router.push("/saved")
            : quizId.startsWith("CUSTOM-") || quiz.meta.attemptsKey === "ai-builder"
            ? router.push("/builder")
            : router.push(`/exams/mocks?exam=${encodeURIComponent(quiz.meta.attemptsKey || "cgl")}&b=ssc`)
        }
        onBegin={() => {
          if (!sectionNames.includes(activeSection)) setActiveSection(sectionNames[0] || "");
          setViewMode("quiz");
        }}
      />
    );
  }

  if (viewMode === "result" && resultRecord) {
    return (
      <ResultDashboard
        quizTitle={quiz.meta.title}
        totalDurationSec={totalDurSec}
        sectionNames={sectionNames}
        sections={sections}
        answers={answers}
        qTime={qTime}
        record={resultRecord}
        attemptList={attemptList}
        onSelectAttempt={switchToAttempt}
        onBack={() =>
          quizId === "saved-custom"
            ? router.push("/saved")
            : quizId.startsWith("CUSTOM-") || quiz.meta.attemptsKey === "ai-builder"
            ? router.push("/builder")
            : router.push(`/exams/mocks?exam=${encodeURIComponent(quiz.meta.attemptsKey || "cgl")}&b=ssc`)
        }
        onViewSolutions={(f = "all") => {
          setPaletteScope(null);
          setSolFilter(f);
          setActiveSection(sectionNames[0] || "");
          setQIdx(0);
          setViewMode("solution");
        }}
        onOpenScopedSolution={(scope, targetSection, targetQIdx, startPractice) => {
          setPaletteScope(scope);
          setSolFilter("all");
          setActiveSection(targetSection);
          setQIdx(targetQIdx);
          setReattemptToggle(Boolean(startPractice));
          setViewMode("solution");
        }}
        onLaunchMiniDrill={(drillTitle, drillQs, drillAttemptsKey = "mistakes") => {
          if (!drillQs.length) return;
          const customQuiz = {
            meta: {
              id: "saved-custom",
              title: drillTitle,
              attemptsKey: drillAttemptsKey,
              type: "free",
              duration_seconds: Math.max(300, drillQs.length * 60),
              section_order: ["Practice Drill"],
            },
            sections: {
              "Practice Drill": drillQs,
            },
          };
          sessionStorage.setItem("sp_saved_custom_quiz", JSON.stringify(customQuiz));
          window.location.assign(`/test?id=saved-custom&run=practice_notimer&interface=${iface}`);
        }}
        onReattempt={handleReattemptFresh}
        onRetryWrong={handleRetryWrongSkip}
      />
    );
  }

  const showSolutionNow =
    (viewMode === "solution" && (!reattemptToggle || (!!currentQ && !!solRevealed[currentQ.id]))) ||
    (isPractice && !!currentQ && !!checked[currentQ.id] && (!reattemptToggle || !!solRevealed[currentQ.id]));
  const answerLocked =
    viewMode === "quiz" && isPractice && !!currentQ && !!checked[currentQ.id] && answers[currentQ.id] != null && !reattemptToggle;

  const toggleReattemptSwitch = (nextVal: boolean) => {
    setReattemptToggle(nextVal);
    if (nextVal && currentQ) {
      setSolRevealed((prev) => {
        const n = { ...prev };
        delete n[currentQ.id];
        return n;
      });
    }
  };

  const handleClearCurrentResponse = () => {
    if (!currentQ || answerLocked) return;
    const nextAns = { ...answersRef.current };
    delete nextAns[currentQ.id];
    answersRef.current = nextAns;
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
    setSolRevealed((prev) => {
      const n = { ...prev };
      delete n[currentQ.id];
      return n;
    });
  };

  const curQuestionParsed = currentQ ? pickQuestionHtml(currentQ.question, lang) : { html: "", tag: "" };

  return (
    <div className={`cbt-shell ${iface === "tcs" ? "ui-tcs" : ""}`} style={{ ["--qscale" as string]: qScale }}>
      <div className="cbt-top-wrap">
        <div className="cbt-hdr">
          <button
            type="button"
            className="cbt-hdr-btn"
            onClick={() => {
              if (viewMode === "quiz") {
                setExitOpen(true);
              } else {
                setPaletteScope(null);
                setViewMode("result");
              }
            }}
            aria-label="Back"
            title="Back"
          >
            ←
          </button>

          <div className="cbt-sp-brand">
            <div className="cbt-sp-logo">SP</div>
            <span className="cbt-sp-word">
              <span className="sp-study">STUDY</span>
              <span className="sp-planner">PLANNER</span>
            </span>
          </div>

          <button type="button" className="cbt-hdr-btn" onClick={() => setQScale((s) => Math.max(0.8, +(s - 0.1).toFixed(1)))} title="Zoom out">
            A−
          </button>
          <button type="button" className="cbt-hdr-btn" onClick={() => setQScale(1)} title="Reset zoom">
            {Math.round(qScale * 100)}%
          </button>
          <button type="button" className="cbt-hdr-btn" onClick={() => setQScale((s) => Math.min(1.4, +(s + 0.1).toFixed(1)))} title="Zoom in">
            A+
          </button>

          <button
            type="button"
            className="cbt-hdr-btn"
            onClick={() => setIface((i) => (i === "ediquity" ? "tcs" : "ediquity"))}
            title="Switch CBT Interface"
          >
            {iface.toUpperCase()}
          </button>

          <button
            type="button"
            className={`cbt-hdr-btn ${swipeNav ? "is-on" : ""}`}
            onClick={() => setSwipeNav((s) => !s)}
            title="Toggle Swipe to Navigate"
            aria-pressed={swipeNav}
          >
            Swipe to navigate
          </button>

          <button
            type="button"
            className="cbt-hdr-btn"
            onClick={() => {
              if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
              else document.exitFullscreen?.().catch(() => {});
            }}
            aria-label="Fullscreen"
            title="Fullscreen"
          >
            <Maximize2 size={14} />
          </button>

          <div className="cbt-center-title">
            <strong>{quiz.meta.title}</strong>
            <span>
              {viewMode === "solution"
                ? `Solution Review · ${activeSection}`
                : `${activeSection} · ${runMode === "practice" ? "Practice Mode" : runMode === "practice_notimer" ? "No-Timer Practice" : "Timed CBT"}`}
            </span>
          </div>

          <button type="button" className="cbt-hdr-btn" onClick={toggleThemeMode} aria-label="Toggle theme" title="Toggle theme">
            {isDark ? <Sun size={14} /> : <Moon size={14} />}
          </button>

          {viewMode === "quiz" ? (
            <>
              <button
                type="button"
                className="pause-pill"
                onClick={() => {
                  setPaused((p) => {
                    const next = !p;
                    if (next) void syncProgressToCloud(true);
                    return next;
                  });
                }}
              >
                {paused ? <Play size={13} /> : <Pause size={13} />} {paused ? "Resume" : "Pause"}
              </button>
              <div className="timer-pill">
                <small>{hasSectionTimers ? "Sec Left" : isNoTimer ? "Time Used" : "Time Left"}</small>
                <strong>
                  {fmtTime(
                    hasSectionTimers
                      ? secTimersLeft[activeSection] ?? sectionTimers[activeSection] ?? 0
                      : isNoTimer
                      ? elapsed
                      : secondsLeft
                  )}
                </strong>
              </div>
            </>
          ) : (
            <button
              type="button"
              className="sp-btn sp-btn-primary"
              style={{ padding: "6px 11px", fontSize: 12 }}
              onClick={() => {
                setPaletteScope(null);
                setViewMode("result");
              }}
            >
              ← Analysis
            </button>
          )}

          <button
            type="button"
            className="cbt-hdr-av"
            title="My Profile"
            aria-label="My Profile"
            onClick={async () => {
              if (viewMode === "quiz") await syncProgressToCloud(true);
              router.push("/profile");
            }}
          >
            <User size={15} />
          </button>

          <button type="button" className="cbt-hdr-btn mob-pal-btn" onClick={() => setMobPalOpen(true)} aria-label="Open Question Palette">
            ☰
          </button>
        </div>

        {/* EDIQUITY Row 2 Action Bar */}
        <div className="ed-action-row">
          <div className="ed-action-btns">
            <button type="button" onClick={movePrev}>Previous</button>
            {viewMode === "quiz" && currentQ ? (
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
                    <span>Reattempt</span>
                    <input type="checkbox" checked={reattemptToggle} onChange={(e) => toggleReattemptSwitch(e.target.checked)} />
                    <span className="reattempt-track"><span className="reattempt-thumb" /></span>
                  </label>
                )}
              </>
            ) : null}
            <button type="button" onClick={moveNext}>{isPractice || viewMode === "solution" ? "Next" : "Save & Next"}</button>
            {viewMode === "quiz" && (
              hasSectionTimers && sectionNames.indexOf(activeSection) < sectionNames.length - 1 ? (
                <button type="button" onClick={() => setSubmitSectionOpen(true)}>
                  Submit Section
                </button>
              ) : (
                <button type="button" disabled={submitting} onClick={() => setSubmitOpen(true)}>
                  {submitting ? "Submitting..." : isPractice ? "Finish & Summary" : "Submit Test"}
                </button>
              )
            )}
          </div>
          <div className="ed-ans-count">
            Total Questions answered (All Parts): <b>{totalAnsweredAll}</b>
          </div>
        </div>
      </div>

      <div className={`cbt-main-wrap ${palCollapsed ? "pal-collapsed" : ""}`}>
        <main
          className="cbt-main"
          onTouchStart={(e) => {
            if (!swipeNav || paused || !e.changedTouches.length) return;
            const t = e.changedTouches[0];
            touchRef.current = { x: t.clientX, y: t.clientY, t: Date.now() };
          }}
          onTouchEnd={(e) => {
            if (!swipeNav || paused || !e.changedTouches.length) return;
            const t = e.changedTouches[0];
            const dx = t.clientX - touchRef.current.x;
            const dy = t.clientY - touchRef.current.y;
            if (Math.abs(dx) < 60 || Math.abs(dy) > 60 || Date.now() - touchRef.current.t > 900) return;
            if (dx < 0) moveNext();
            else movePrev();
          }}
        >
          {viewMode === "solution" && paletteScope && (
            <div className="ta-scope-banner">
              <span className="b1">
                {activeScopeItem ? (
                  <>
                    <b>{activeScopeItem.item.groupName}</b>
                    {activeScopeItem.item.groupStatus ? ` · ${activeScopeItem.item.groupStatus.toUpperCase()}` : ""}
                  </>
                ) : (
                  <b>{paletteScope.title}</b>
                )}
              </span>
              {activeScopeItem && (
                <span className="b2">
                  {activeScopeItem.item.idxInGroup + 1} / {activeScopeItem.item.groupLen}
                </span>
              )}
              <button type="button" className="x" onClick={() => setPaletteScope(null)}>
                ✕ Exit Filter
              </button>
            </div>
          )}

          <div className="sec-row">
            <div className="sec-pills">
              {sectionNames.map((name) => {
                const isLockedSec = hasSectionTimers && viewMode === "quiz" && name !== activeSection;
                return (
                  <button
                    key={name}
                    type="button"
                    className={`sec-pill ${activeSection === name ? "active" : ""}`}
                    style={isLockedSec ? { opacity: 0.65 } : undefined}
                    onClick={() => {
                      if (isLockedSec) {
                        showToast(
                          lockedSections[name]
                            ? `Section "${name}" is already locked`
                            : "Section-locked timer active — submit current section first"
                        );
                        return;
                      }
                      setActiveSection(name);
                      setQIdx(0);
                    }}
                  >
                    {isLockedSec ? "🔒 " : ""}{name.toUpperCase()}
                  </button>
                );
              })}
            </div>
            {viewMode === "quiz" && !isNoTimer && (
              <div className="last-mins">
                Last{" "}
                {Math.max(
                  1,
                  Math.ceil(
                    (hasSectionTimers
                      ? secTimersLeft[activeSection] ?? sectionTimers[activeSection] ?? 60
                      : secondsLeft) / 60
                  )
                )}{" "}
                Minutes
              </div>
            )}
          </div>

          {iface === "ediquity" && viewMode === "solution" && currentQ && (() => {
            const st = resultRecord?.questionStats?.[currentQ.id];
            const totSt = st ? st.correct + st.wrong + st.skip : 0;
            const rightPct = totSt > 0 && st ? Math.round((st.correct / totSt) * 100) : null;
            const avgQTime =
              st?.avgTime != null
                ? st.avgTime
                : resultRecord?.rankData?.avgTime
                ? Math.round((resultRecord.rankData.avgTime || 0) / Math.max(1, totalQuestionsAll))
                : null;
            return (
              <div className="ed-sol-top-meta">
                <span>
                  Time: <b>{qTime[currentQ.id] || 0}s</b>
                  {avgQTime !== null && (
                    <>
                      {" "}
                      &nbsp; Avg. Time: <b>{avgQTime}s</b>
                    </>
                  )}
                </span>
                {rightPct !== null && (
                  <span className="ed-pct-pill">{rightPct}% Answered correctly</span>
                )}
              </div>
            );
          })()}

          {currentQ && (
            <div className="qbox">
              <div className="qbox-head">
                <strong className="qbox-qnum">Question: {qIdx + 1}</strong>
                {viewMode === "solution" ? (
                  <span
                    className={`ed-qhead-status ${
                      !answers[currentQ.id]
                        ? "is-skip"
                        : answers[currentQ.id] === String(currentQ.answer)
                        ? "is-ok"
                        : "is-bad"
                    }`}
                  >
                    •{" "}
                    {!answers[currentQ.id]
                      ? "Skipped"
                      : answers[currentQ.id] === String(currentQ.answer)
                      ? "Correct"
                      : "Incorrect"}
                  </span>
                ) : (
                  <span className="qtimer-badge" title={isNoTimer ? "No time limit — time spent on this question" : "Time spent on this question"}>
                    : {fmtTime(qTime[currentQ.id] || 0)}
                  </span>
                )}
                {(iface === "tcs" || viewMode === "quiz") && currentQ.topic && (
                  <span className="qtopic-pill">{currentQ.topic}</span>
                )}
                <div className="qbox-acts">
                  <span style={{ fontSize: 12, color: "var(--muted)" }}>Select Language:</span>
                  <select
                    aria-label="Select Language"
                    className="qbox-lang-sel"
                    value={lang}
                    onChange={(e) => setLang(e.target.value as "en" | "hi" | "bilingual")}
                  >
                    <option value="en">English</option>
                    <option value="hi">हिन्दी</option>
                    <option value="bilingual">EN+HI</option>
                  </select>
                  <button
                    type="button"
                    className={`btn-save-q ${savedQuids.has(currentQ.quid) ? "saved" : ""}`}
                    onClick={() => toggleSaveQuestion(currentQ)}
                  >
                    <Bookmark size={12} fill={savedQuids.has(currentQ.quid) ? "currentColor" : "none"} />
                    {savedQuids.has(currentQ.quid) ? "Saved" : "Save"}
                  </button>
                  <button
                    type="button"
                    className="btn-report-q"
                    onClick={() => setReportOpen(true)}
                  >
                    <Flag size={12} /> Report
                  </button>
                  <button
                    type="button"
                    className="btn-ai-q"
                    onClick={() => setAiOpen(true)}
                  >
                    <Sparkles size={12} /> AI
                  </button>
                </div>
              </div>

              {viewMode === "solution" && iface === "tcs" && (() => {
                const st = resultRecord?.questionStats?.[currentQ.id];
                const totSt = st ? st.correct + st.wrong + st.skip : 0;
                const rightPct = totSt > 0 && st ? Math.round((st.correct / totSt) * 100) : null;
                const wrongPct = totSt > 0 && st ? Math.round((st.wrong / totSt) * 100) : null;
                const skipPct = totSt > 0 && st ? Math.max(0, 100 - (rightPct || 0) - (wrongPct || 0)) : null;
                const avgQSec = st?.avgTime != null ? st.avgTime : null;
                const myAns = answers[currentQ.id];
                const myTag = !myAns ? "Skipped" : myAns === String(currentQ.answer) ? "Correct ✓" : "Wrong ✗";
                return (
                  <div
                    id="qStatsRow"
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      padding: "7px 14px",
                      fontSize: 12,
                      background: "var(--surface-2)",
                      borderBottom: "1px solid var(--border)",
                    }}
                  >
                    <span style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                      <b>Your Time: {fmtTime(qTime[currentQ.id] || 0)}</b>
                      {avgQSec != null && <span style={{ color: "var(--muted)" }}>Avg Time: {fmtTime(avgQSec)}</span>}
                      <span className={`sp-badge ${myAns === String(currentQ.answer) ? "sp-badge-free" : ""}`}>
                        {myTag}
                      </span>
                    </span>
                    <span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                      {rightPct !== null ? (
                        <>
                          <span className="sp-badge sp-badge-free">{rightPct}% got it right</span>
                          <span style={{ color: "var(--muted)" }}>
                            {wrongPct}% wrong · {skipPct}% skipped ({totSt} attempts)
                          </span>
                        </>
                      ) : (
                        <span style={{ color: "var(--muted)" }}>
                          {resultRecord?.rankData?.avgTime
                            ? `Avg Test Pace: ${Math.round((resultRecord.rankData.avgTime || 0) / Math.max(1, totalQuestionsAll))}s/Q`
                            : "Peer stats update on next submit"}
                        </span>
                      )}
                    </span>
                  </div>
                );
              })()}

              <div className="qbox-body">
                <MathText html={curQuestionParsed.html} />
                {curQuestionParsed.tag && <div className="qsrc-tag">{curQuestionParsed.tag}</div>}
                {pickImg(currentQ.question_image, lang) && (
                  <img
                    src={pickImg(currentQ.question_image, lang)}
                    alt="Question diagram"
                    className="sp-q-img"
                    loading="lazy"
                  />
                )}
              </div>

              <div className="cbt-opts">
                {(["1", "2", "3", "4"] as const).map((opt) => {
                  const optData = currentQ[`option_${opt}` as keyof QuizQuestion] as { en: string; hi: string };
                  const optImg = currentQ[`option_image_${opt}` as keyof QuizQuestion] as string | undefined;
                  const selected = answers[currentQ.id] === opt;
                  const isCorrect = showSolutionNow && String(currentQ.answer) === opt;
                  const isWrongSelected = showSolutionNow && selected && !isCorrect;
                  const cls = [
                    "cbt-opt",
                    isCorrect ? "correct" : isWrongSelected ? "wrong" : selected ? "selected" : "",
                    answerLocked ? "frozen" : "",
                  ]
                    .filter(Boolean)
                    .join(" ");

                  return (
                    <button
                      key={opt}
                      type="button"
                      disabled={(viewMode === "solution" && (!reattemptToggle || !!solRevealed[currentQ.id])) || answerLocked || checkingQId === currentQ.id}
                      onClick={async () => {
                        answersRef.current = { ...answersRef.current, [currentQ.id]: opt };
                        setAnswers((prev) => ({ ...prev, [currentQ.id]: opt }));
                        if (isPractice && viewMode === "quiz" && !currentQ.answer && quizId !== "saved-custom") {
                          setCheckingQId(currentQ.id);
                          try {
                            const sqs = sectionParam ? `?section=${encodeURIComponent(sectionParam)}` : "";
                            const checkedSol = await apiJson<QuestionSolutionPatch>(
                              `/quizzes/${encodeURIComponent(quizId)}/check${sqs}`,
                              { method: "POST", body: JSON.stringify({ lid: currentQ.id, quid: currentQ.quid, runMode }) }
                            );
                            setSections((prev) => applySolutionsMap(prev, { [currentQ.id]: checkedSol }));
                          } catch {
                          } finally {
                            setCheckingQId((cur) => (cur === currentQ.id ? null : cur));
                          }
                        }
                        if (isPractice) setChecked((prev) => ({ ...prev, [currentQ.id]: true }));
                        if (reattemptToggle) setSolRevealed((prev) => ({ ...prev, [currentQ.id]: true }));
                      }}
                      className={cls}
                    >
                      <span className="radio" />
                      <span style={{ flex: 1 }}>
                        <MathText html={pickLang(optData, lang)} />
                        {optImg && (
                          <img src={optImg} alt={`Option ${opt}`} className="sp-opt-img" loading="lazy" />
                        )}
                      </span>
                      {viewMode === "solution" && (() => {
                        const st = resultRecord?.questionStats?.[currentQ.id];
                        const totSt = st ? st.correct + st.wrong + st.skip : 0;
                        if (!totSt || !st) return null;
                        const optSum = (st.opt1 || 0) + (st.opt2 || 0) + (st.opt3 || 0) + (st.opt4 || 0);
                        if (optSum > 0) {
                          const cnt = Number(st[`opt${opt}` as "opt1" | "opt2" | "opt3" | "opt4"] || 0);
                          const pct = Math.round((cnt / totSt) * 100);
                          return (
                            <span className={`ed-opt-pct ${isCorrect ? "" : "is-muted"}`}>{pct}%</span>
                          );
                        }
                        if (!isCorrect) return null;
                        return (
                          <span className="ed-opt-pct">{Math.round((st.correct / totSt) * 100)}%</span>
                        );
                      })()}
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
                    onClick={handleClearCurrentResponse}
                  >
                    Clear Response
                  </button>
                </div>
              )}

              {showSolutionNow && (() => {
                const myAns = answers[currentQ.id];
                const isCorrectAns = myAns === String(currentQ.answer);
                const isWrongAns = myAns != null && !isCorrectAns;
                const cor = Number(currentQ.correct_score ?? 1);
                const neg = Number(currentQ.negative_score ?? 0);
                const negShow = Math.abs(neg - cor / 3) < 0.01 ? (cor / 3).toFixed(2) : String(neg);
                const statusCls = isCorrectAns ? "ok" : isWrongAns ? "bad" : "skip";
                const statusTxt = isCorrectAns
                  ? `Correct ✓ (+${cor})`
                  : isWrongAns
                  ? `Incorrect ✗ (${neg > 0 ? `-${negShow}` : "0"})`
                  : "Skipped (0)";
                const rightOptData = currentQ[`option_${currentQ.answer}` as keyof QuizQuestion] as { en: string; hi: string } | undefined;
                const solHtmlText = pickLang(currentQ.solution_text, lang);
                const solFallback = `The correct answer is option ${currentQ.answer} i.e. <strong>${pickLang(rightOptData, lang)}</strong>.`;
                const solImg = pickImg(currentQ.solution_image, lang);

                return (
                  <div className="sol-box">
                    <div className="sol-status-row">
                      <span>
                        <span className="sol-status-lbl">Status:</span>{" "}
                        <span className={`sol-status-val ${statusCls}`}>{statusTxt}</span>
                      </span>
                      <span style={{ fontSize: 11.5, color: "var(--muted)", fontWeight: 600 }}>
                        Time spent: {fmtTime(qTime[currentQ.id] || 0)}
                      </span>
                    </div>
                    <div className="sol-exp-head">
                      <span className="sol-exp-title">💡 Explanation:</span>
                      {currentQ.topic && <span className="sol-tp-pill">{currentQ.topic}</span>}
                      <button type="button" className="btn-sol-ai-mini" onClick={() => setAiOpen(true)}>
                        <Sparkles size={12} /> AI Explain
                      </button>
                    </div>
                    <div className="sol-exp-body">
                      <MathText html={solHtmlText || (!solImg ? solFallback : "")} />
                    </div>
                    {solImg && (
                      <img src={solImg} alt="Solution diagram" className="sol-img" loading="lazy" />
                    )}
                  </div>
                );
              })()}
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

            <div className={`pal-legend ${iface === "ediquity" && edFilterOpen && viewMode === "quiz" ? "ed-open" : ""}`}>
              {viewMode === "solution" ? (
                <>
                  <button
                    type="button"
                    className={`lg ${solFilter === "right" ? "on" : ""}`}
                    onClick={() => setSolFilter((prev) => (prev === "right" ? "all" : "right"))}
                    title="Filter Correct (click again to show all)"
                  >
                    <span className="tcs-ico s-ans" style={{ width: 34, height: 29, fontSize: 12 }}>{counts.right}</span>
                    <span>Correct</span>
                  </button>
                  <button
                    type="button"
                    className={`lg ${solFilter === "wrong" ? "on" : ""}`}
                    onClick={() => setSolFilter((prev) => (prev === "wrong" ? "all" : "wrong"))}
                    title="Filter Incorrect (click again to show all)"
                  >
                    <span className="tcs-ico s-na" style={{ width: 34, height: 29, fontSize: 12 }}>{counts.wrong}</span>
                    <span>Incorrect</span>
                  </button>
                  <button
                    type="button"
                    className={`lg full ${solFilter === "skip" ? "on" : ""}`}
                    onClick={() => setSolFilter((prev) => (prev === "skip" ? "all" : "skip"))}
                    title="Filter Not Attempted (click again to show all)"
                  >
                    <span className="tcs-ico s-nv" style={{ width: 30, height: 29, fontSize: 12 }}>{counts.skip}</span>
                    <span>Not Attempted</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className={`lg ${palFilter === "ans" ? "on" : ""}`}
                    onClick={() => setPalFilter((prev) => (prev === "ans" ? "all" : "ans"))}
                    title="Filter Answered (click again to show all)"
                  >
                    <span className="tcs-ico s-ans" style={{ width: 34, height: 29, fontSize: 12 }}>{counts.ans + counts.right}</span>
                    <span>Answered</span>
                  </button>
                  <button
                    type="button"
                    className={`lg ${palFilter === "na" ? "on" : ""}`}
                    onClick={() => setPalFilter((prev) => (prev === "na" ? "all" : "na"))}
                    title="Filter Not Answered (click again to show all)"
                  >
                    <span className="tcs-ico s-na" style={{ width: 34, height: 29, fontSize: 12 }}>{counts.na + counts.wrong}</span>
                    <span>Not Answered</span>
                  </button>
                  <button
                    type="button"
                    className={`lg ${palFilter === "nv" ? "on" : ""}`}
                    onClick={() => setPalFilter((prev) => (prev === "nv" ? "all" : "nv"))}
                    title="Filter Not Visited (click again to show all)"
                  >
                    <span className="tcs-ico s-nv" style={{ width: 30, height: 29, fontSize: 12 }}>{counts.nv}</span>
                    <span>Not Visited</span>
                  </button>
                  <button
                    type="button"
                    className={`lg ${palFilter === "mr" ? "on" : ""}`}
                    onClick={() => setPalFilter((prev) => (prev === "mr" ? "all" : "mr"))}
                    title="Filter Marked for Review (click again to show all)"
                  >
                    <span className="tcs-ico s-mr" style={{ width: 30, height: 29, fontSize: 12 }}>{counts.mr}</span>
                    <span>Marked for Review</span>
                  </button>
                  <button
                    type="button"
                    className={`lg full ${palFilter === "amr" ? "on" : ""}`}
                    onClick={() => setPalFilter((prev) => (prev === "amr" ? "all" : "amr"))}
                    title="Filter Answered & Marked for Review (click again to show all)"
                  >
                    <span className="tcs-ico s-amr" style={{ width: 30, height: 29, fontSize: 12 }}>{counts.amr}</span>
                    <span>Answered &amp; Marked for Review (will also be evaluated)</span>
                  </button>
                </>
              )}
            </div>

            <div className="pal-sec-lbl">
              {iface === "ediquity" ? (
                <>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <button
                      type="button"
                      className="ed-tri-btn"
                      title="Collapse palette"
                      onClick={() => setPalCollapsed(true)}
                    >
                      ▶
                    </button>
                    <button
                      type="button"
                      className={`ed-filter-toggle ${edFilterOpen ? "on" : ""}`}
                      onClick={() => setEdFilterOpen((o) => !o)}
                    >
                      <Filter size={12} /> Filter
                    </button>
                  </div>
                  <span>{activeSection.toUpperCase()}</span>
                </>
              ) : (
                <>
                  <span>SECTION: {activeSection}</span>
                  {viewMode === "solution" && (
                    <select
                      value={solFilter}
                      onChange={(e) => setSolFilter(e.target.value as "all" | "right" | "wrong" | "skip")}
                      style={{ fontSize: 11.5, borderRadius: 6, padding: "2px 6px", background: "var(--surface)", color: "var(--text)", border: "1px solid var(--border)" }}
                    >
                      <option value="all">All</option>
                      <option value="right">Correct</option>
                      <option value="wrong">Wrong</option>
                      <option value="skip">Skipped</option>
                    </select>
                  )}
                </>
              )}
            </div>

            {iface === "ediquity" && edFilterOpen && viewMode === "solution" && (
              <div className="pal-filters">
                {(["all", "right", "wrong", "skip"] as const).map((f) => (
                  <button key={f} type="button" className={solFilter === f ? "on" : ""} onClick={() => setSolFilter(f)}>
                    {f === "all" ? "All" : f === "right" ? "Correct" : f === "wrong" ? "Wrong" : "Skipped"}
                  </button>
                ))}
              </div>
            )}

            <div className="tcs-choose">Choose a Question</div>

            <div className="pal-grid" ref={palGridRef}>
              {viewMode === "solution" && paletteScope ? (
                paletteScope.groups.map((grp) => {
                  const isCurGrp = !!currentQ && grp.items.some((x) => x.id === currentQ.id);
                  return (
                    <div key={grp.key} style={{ display: "contents" }}>
                      <div className={`ta-pal-grp ${isCurGrp ? "cur" : ""}`}>
                        <b>{grp.name}</b>
                        {grp.status && <span className={`ta-tier-pill tier-${grp.status}`}>{grp.status}</span>}
                        <small>{grp.sub}</small>
                      </div>
                      {grp.items.map((item) => {
                        const targetQ = (sections[item.sName] || [])[item.qIdxInSec];
                        if (!targetQ) return null;
                        const st = getQuestionState(targetQ);
                        const curCls = currentQ?.id === targetQ.id ? "current" : "";
                        if (iface === "tcs") {
                          const tcsCls =
                            st === "right" ? "s-ans" : st === "wrong" ? "s-na" : "s-nv";
                          return (
                            <button
                              key={`${grp.key}-${item.id}`}
                              type="button"
                              className={`tcs-ico ${tcsCls} ${curCls}`}
                              onClick={() => {
                                setActiveSection(item.sName);
                                setQIdx(item.qIdxInSec);
                                setMobPalOpen(false);
                              }}
                            >
                              {item.qNo}
                            </button>
                          );
                        }
                        const edCls = st === "right" ? "sol-right" : st === "wrong" ? "sol-wrong" : "sol-skip";
                        return (
                          <button
                            key={`${grp.key}-${item.id}`}
                            type="button"
                            className={`ed-btn ${edCls} ${curCls}`}
                            onClick={() => {
                              setActiveSection(item.sName);
                              setQIdx(item.qIdxInSec);
                              setMobPalOpen(false);
                            }}
                          >
                            {item.qNo}
                          </button>
                        );
                      })}
                    </div>
                  );
                })
              ) : (
              activeQuestions.map((q, idx) => {
                const st = getQuestionState(q);
                if (viewMode === "quiz" && palFilter !== "all") {
                  if (palFilter === "ans" && st !== "ans" && st !== "right") return null;
                  if (palFilter === "na" && st !== "na" && st !== "wrong") return null;
                  if (palFilter === "nv" && st !== "nv") return null;
                  if (palFilter === "mr" && st !== "mr") return null;
                  if (palFilter === "amr" && st !== "amr") return null;
                }
                if (viewMode === "solution" && solFilter !== "all" && st !== solFilter) return null;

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
              })
              )}
            </div>

            {iface === "ediquity" && (() => {
              const ansCnt =
                viewMode === "solution"
                  ? counts.right + counts.wrong
                  : counts.ans + counts.amr + counts.right;
              const notAnsCnt =
                viewMode === "solution"
                  ? counts.skip
                  : counts.na + counts.nv + counts.wrong;
              return (
                <div className="ed-analysis-box">
                  <div className="ed-analysis-hd">{activeSection} Analysis</div>
                  <table className="ed-analysis-tbl">
                    <tbody>
                      <tr>
                        <td>Answered</td>
                        <td><span className="ed-cnt-badge">{ansCnt}</span></td>
                      </tr>
                      <tr>
                        <td>Not Answered</td>
                        <td><span className="ed-cnt-badge">{notAnsCnt}</span></td>
                      </tr>
                      <tr>
                        <td>Mark for Review</td>
                        <td><span className="ed-cnt-badge">{counts.mr}</span></td>
                      </tr>
                      <tr>
                        <td>Answered &amp; Marked for Review</td>
                        <td><span className="ed-cnt-badge">{counts.amr}</span></td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              );
            })()}

            <div className="pal-foot">
              {viewMode === "solution" ? (
                <button
                  type="button"
                  className="sp-btn sp-btn-primary"
                  style={{ width: "100%" }}
                  onClick={() => {
                    setPaletteScope(null);
                    setViewMode("result");
                  }}
                >
                  Go to Analysis
                </button>
              ) : hasSectionTimers && sectionNames.indexOf(activeSection) < sectionNames.length - 1 ? (
                <button type="button" className="sp-btn sp-btn-primary" style={{ width: "100%" }} onClick={() => setSubmitSectionOpen(true)}>
                  Submit Section →
                </button>
              ) : (
                <button type="button" className="sp-btn sp-btn-primary" style={{ width: "100%" }} disabled={submitting} onClick={() => setSubmitOpen(true)}>
                  {submitting ? "Submitting..." : isPractice ? "Finish & Summary" : "Submit Test"}
                </button>
              )}
            </div>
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

      {/* Bottom Fixed Bar */}
      <div className={`cbt-fbar ${viewMode === "solution" ? "is-sol" : ""}`}>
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
              onClick={handleClearCurrentResponse}
            >
              Clear Response
            </button>
            <button type="button" className="btn-tcs-prev" onClick={movePrev}>‹ Previous</button>
            {isPractice && (
              <label className="reattempt-sw" style={{ margin: "0 auto" }}>
                <span>Reattempt</span>
                <input type="checkbox" checked={reattemptToggle} onChange={(e) => toggleReattemptSwitch(e.target.checked)} />
                <span className="reattempt-track"><span className="reattempt-thumb" /></span>
              </label>
            )}
            <button
              type="button"
              className="btn-tcs-next"
              style={isPractice ? { marginLeft: 0 } : undefined}
              onClick={moveNext}
            >
              {isPractice ? "Next ›" : "Save & Next ›"}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn-tcs-prev" style={{ marginLeft: 0 }} onClick={movePrev}>‹ Previous</button>
            <label className="reattempt-sw" style={{ margin: "0 auto" }}>
              <span>Reattempt Mode</span>
              <input type="checkbox" checked={reattemptToggle} onChange={(e) => toggleReattemptSwitch(e.target.checked)} />
              <span className="reattempt-track"><span className="reattempt-thumb" /></span>
            </label>
            <button type="button" className="btn-tcs-next" style={{ marginLeft: 0 }} onClick={moveNext}>Next ›</button>
          </>
        )}
      </div>

      {/* Confirm Exit Modal */}
      {exitOpen && (
        <div style={{ position: "fixed", inset: 0, zIndex: 112, background: "rgba(15,23,42,0.6)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div className="sp-card" style={{ maxWidth: 420, width: "100%" }}>
            <h3 style={{ margin: "0 0 8px" }}>Save &amp; Leave Test?</h3>
            <p style={{ margin: "0 0 16px", fontSize: 13.5, color: "var(--muted)" }}>
              Your progress (<b>{totalAnsweredAll}/{totalQuestionsAll}</b> answered · <b>{fmtTime(isNoTimer ? elapsed : secondsLeft)}</b>) is saved automatically.
            </p>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
              <button type="button" className="sp-btn" onClick={() => setExitOpen(false)}>Continue</button>
              <button
                type="button"
                className="sp-btn"
                onClick={async () => {
                  await syncProgressToCloud(true);
                  router.push("/attempts");
                }}
              >
                Save &amp; Exit
              </button>
              <button type="button" className="sp-btn sp-btn-primary" onClick={() => { setExitOpen(false); submitQuiz(); }}>
                Submit Test
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Submit Section Modal (Section-Locked Timers) */}
      {submitSectionOpen && (
        <div style={{ position: "fixed", inset: 0, zIndex: 112, background: "rgba(15,23,42,0.6)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div className="sp-card" style={{ maxWidth: 520, width: "100%", display: "grid", gap: 12 }}>
            <h3 style={{ margin: 0 }}>Submit Section: {activeSection}?</h3>
            <p style={{ margin: 0, fontSize: 13, color: "var(--muted)" }}>
              Once you lock this section, you cannot return to it. You will advance to the next section.
            </p>
            {(() => {
              const st = countSectionStatuses(sections[activeSection] || [], answers, marked, visited);
              return (
                <div style={{ overflowX: "auto" }}>
                  <table className="res-table" style={{ fontSize: 12.5 }}>
                    <thead>
                      <tr>
                        <th>Section</th>
                        <th>Total</th>
                        <th>Answered</th>
                        <th>Not Answered</th>
                        <th>Marked</th>
                        <th>Not Visited</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td><b>{activeSection}</b></td>
                        <td>{st.total}</td>
                        <td className="res-num-ok">{st.answered}</td>
                        <td className="res-num-bad">{st.notAnswered}</td>
                        <td>{st.marked}</td>
                        <td>{st.notVisited}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              );
            })()}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" className="sp-btn" onClick={() => setSubmitSectionOpen(false)}>Keep Solving</button>
              <button
                type="button"
                className="sp-btn sp-btn-primary"
                onClick={() => {
                  setSubmitSectionOpen(false);
                  lockAndAdvanceSection();
                }}
              >
                Lock &amp; Next Section →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Submit Test Modal with Full Section-Wise Breakdown */}
      {submitOpen && (
        <div style={{ position: "fixed", inset: 0, zIndex: 112, background: "rgba(15,23,42,0.6)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div className="sp-card" style={{ maxWidth: 600, width: "100%", display: "grid", gap: 12 }}>
            <h3 style={{ margin: 0 }}>Submit Test?</h3>
            <div style={{ overflowX: "auto" }}>
              <table className="res-table" style={{ fontSize: 12.5 }}>
                <thead>
                  <tr>
                    <th>Section</th>
                    <th>Total</th>
                    <th>Answered</th>
                    <th>Not Answered</th>
                    <th>Marked</th>
                    <th>Not Visited</th>
                  </tr>
                </thead>
                <tbody>
                  {sectionNames.map((sName) => {
                    const st = countSectionStatuses(sections[sName] || [], answers, marked, visited);
                    return (
                      <tr key={sName}>
                        <td><b>{sName}</b></td>
                        <td>{st.total}</td>
                        <td className="res-num-ok">{st.answered}</td>
                        <td className="res-num-bad">{st.notAnswered}</td>
                        <td>{st.marked}</td>
                        <td>{st.notVisited}</td>
                      </tr>
                    );
                  })}
                  {(() => {
                    const allS = countSectionStatuses(
                      sectionNames.flatMap((n) => sections[n] || []),
                      answers,
                      marked,
                      visited
                    );
                    return (
                      <tr className="total-row">
                        <td>Total</td>
                        <td>{allS.total}</td>
                        <td className="res-num-ok">{allS.answered}</td>
                        <td className="res-num-bad">{allS.notAnswered}</td>
                        <td>{allS.marked}</td>
                        <td>{allS.notVisited}</td>
                      </tr>
                    );
                  })()}
                </tbody>
              </table>
            </div>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" className="sp-btn" onClick={() => setSubmitOpen(false)}>Keep Solving</button>
              <button type="button" className="sp-btn sp-btn-primary" disabled={submitting} onClick={submitQuiz}>
                {submitting ? "Submitting..." : "Submit Now"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pause Overlay */}
      {paused && (
        <div style={{ position: "fixed", inset: 0, zIndex: 110, background: "rgba(15,23,42,0.75)", backdropFilter: "blur(6px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div className="sp-card" style={{ maxWidth: 380, width: "100%", textAlign: "center", display: "grid", gap: 12 }}>
            <div>
              <h2 style={{ margin: "0 0 6px" }}>Test Paused</h2>
              <p style={{ margin: 0, fontSize: 13, color: "var(--muted)" }}>
                Progress saved ({totalAnsweredAll}/{totalQuestionsAll} answered · {fmtTime(isNoTimer ? elapsed : secondsLeft)}). Resume anytime from My Attempts.
              </p>
            </div>
            <div style={{ display: "grid", gap: 8 }}>
              <button type="button" className="sp-btn sp-btn-primary" style={{ width: "100%" }} onClick={() => setPaused(false)}>
                Resume Test
              </button>
              <button
                type="button"
                className="sp-btn"
                style={{ width: "100%" }}
                onClick={async () => {
                  await syncProgressToCloud(true);
                  router.push("/attempts");
                }}
              >
                Save &amp; Exit to My Attempts
              </button>
            </div>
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

      <AiTutorModal
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        question={currentQ}
        qNum={qIdx + 1}
        quizId={quiz?.meta.id}
        showCheck={showSolutionNow}
        mode={runMode}
        lang={lang}
        onReveal={() => {
          if (!currentQ) return;
          if (isPractice) setChecked((prev) => ({ ...prev, [currentQ.id]: true }));
          if (viewMode === "solution" && reattemptToggle) {
            setSolRevealed((prev) => ({ ...prev, [currentQ.id]: true }));
          }
        }}
      />

      <SaveQuestionModal
        open={!!saveTarget}
        onClose={() => setSaveTarget(null)}
        question={saveTarget}
        fallbackSubject={activeSection || "General"}
        onSaved={(quid, sub, top) => {
          setSavedQuids((prev) => new Set(prev).add(quid));
          showToast(`Saved to ${sub} • ${top}`);
        }}
      />

      {submitError && viewMode === "quiz" && (
        <div style={{ position: "fixed", inset: 0, zIndex: 118, background: "rgba(15,23,42,0.72)", backdropFilter: "blur(5px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div className="sp-card" style={{ maxWidth: 420, width: "100%", display: "grid", gap: 12 }}>
            <h3 style={{ margin: 0, color: "var(--rose)" }}>Submission Failed</h3>
            <p style={{ margin: 0, fontSize: 13.5, color: "var(--muted)", lineHeight: 1.5 }}>
              {submitError}
            </p>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
              {secondsLeft > 0 || isNoTimer ? (
                <button type="button" className="sp-btn" onClick={() => setSubmitError("")}>
                  Back to Test
                </button>
              ) : null}
              <button
                type="button"
                className="sp-btn sp-btn-primary"
                disabled={submitting}
                onClick={() => void submitQuiz()}
              >
                {submitting ? "Submitting..." : "Retry Submit"}
              </button>
            </div>
          </div>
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
