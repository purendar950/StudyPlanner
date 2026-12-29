"use client";

import { PageSkeleton } from "@/components/PageSkeleton";
import "./builder.css";
import { StudyChat } from "./StudyChat";
import { QuestionFinder } from "./QuestionFinder";
import { PaperArt } from "./PaperArt";
import { TopicField } from "./TopicField";
import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  Bookmark,
  Cloud,
  Crown,
  Eye,
  ArrowRight, Calculator, Check, ChevronDown, Clock3, Database, FileText, Layers3,
  ListChecks, Search, Settings2, SlidersHorizontal, Target, TrainFront,
  Image as ImageIcon,
  Lock,
  Pin,
  PinOff,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Shuffle,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { apiJson } from "@/lib/api";
import { getActiveProvider, loadAiConfig, providerApiKeys } from "@/lib/ai-client";
import { getLocalProfile } from "@/lib/supabase";
import type { AssembledQuiz, TestInterfaceMode, TestRunMode } from "@/lib/types";
import { AiSettingsModal } from "@/components/ai/AiSettingsModal";
import { FreeAiProviderStrip, useAiShortLabel } from "@/components/ai/FreeAiProviderStrip";

interface BuilderExamFacet {
  id: string;
  label: string;
  board: string;
  freeTests: number;
  paidTests: number;
}

interface BuilderFacetsResponse {
  isPaid: boolean;
  activePkgs: string[];
  exams: BuilderExamFacet[];
  years: string[];
  subjects: string[];
  topicsBySubject: Record<string, string[]>;
  totalCatalogTests: number;
}

interface BlueprintSection {
  name: string;
  subject: string;
  topics: string[];
  count: number;
}

interface QuizBlueprint {
  title: string;
  exams: string[];
  years: string[];
  difficulty: "all" | "easy" | "medium" | "hard";
  excludeAttempted: boolean;
  onlyMistakes: boolean;
  onlyWithDiagram?: boolean;
  returnAll?: boolean;
  excludedTests?: string[];
  shuffle: boolean;
  durationMinutes: number;
  correctScore: number;
  negativeScore: number;
  broadenIfShort?: boolean;
  sections: BlueprintSection[];
}

interface SourceUsedItem {
  testId: string;
  title: string;
  picked: number;
  available?: number;
  matchType?: "topic" | "stem" | "all";
}

interface GenerateReport {
  resultPages?: {offset: number; nextOffset: number|null; total: number; coverage: {rows: number; papers: number; catalog: number}}[];
  totalRequested: number;
  totalMatched: number;
  totalPoolMatched?: number;
  returnAll?: boolean;
  totalTestsScanned?: number;
  totalTestsMatched?: number;
  totalSourcesUsed?: number;
  matchBreakdown?: { topic: number; stem: number };
  lockedTestsCount: number;
  lockedQsEstimate: number;
  lockedPkgs: string[];
  sourcesUsed: SourceUsedItem[];
  warnings: string[];
}

interface GenerateResponse {
  status: "ready" | "partial" | "locked" | "empty";
  quiz: AssembledQuiz;
  manifest?: Record<string, unknown>;
  report: GenerateReport;
}

interface SavedCustomMockItem {
  id: string;
  title: string;
  blueprint: QuizBlueprint;
  totalQuestions: number;
  isPinned: boolean;
  createdAt: string;
  attemptCount: number;
  latestAttempt: {
    status: "completed" | "in_progress";
    atNo: number;
    score: number;
    totalMarks: number;
    correct: number;
    wrong: number;
    timeTaken: number;
    createdAt: string;
  } | null;
}

interface SavedPreset {
  id: string;
  label: string;
  blueprint: QuizBlueprint;
  savedAt: number;
}

const PRESETS_KEY = "sp_builder_presets_v1";

const EXAMPLE_PROMPTS = [
  { label: "Profit & loss", prompt: "Create a 30-question SSC CGL 2026 test on profit and loss." },
  { label: "CGL full mock", prompt: "100 question SSC CGL Tier 1 full mock from 2025-2026 in 60 mins" },
  { label: "Railway science", prompt: "40 Science questions from NTPC and Group D 2024-2026" },
  { label: "CHSL geometry", prompt: "25 hard Trigonometry and Geometry questions from SSC CHSL 2024 to 2025" },
  { label: "Current affairs", prompt: "30 Current Affairs 2026 and Polity questions" },
  { label: "My mistakes", prompt: "25 mistake questions I got wrong across SSC CGL and CHSL" },
];

const FEATURED_EXAMS = ["cgl", "chsl", "mts", "cpo", "ntpc-ug", "group-d"];
const colors = ["var(--emerald)", "#8797ff", "#fbbf56", "#d192ff", "#40bdf0", "#fb8099"];

function defaultBlueprint(): QuizBlueprint {
  return {
    title: "SSC CGL 2026 · Profit & Loss Practice",
    exams: ["cgl"],
    years: ["2026"],
    difficulty: "all",
    excludeAttempted: false,
    onlyMistakes: false,
    shuffle: true,
    durationMinutes: 0,
    correctScore: 2,
    negativeScore: 0.5,
    sections: [{ name: "Profit and Loss", subject: "Maths", topics: ["profit and loss"], count: 30 }],
  };
}

function AiBuilderInner() {
  const aiShortLabel = useAiShortLabel();
  const [authNeeded, setAuthNeeded] = useState(false);
  const [profileId, setProfileId] = useState("");
  const [loadingFacets, setLoadingFacets] = useState(true);
  const [facets, setFacets] = useState<BuilderFacetsResponse | null>(null);

  const [prompt, setPrompt] = useState(EXAMPLE_PROMPTS[0].prompt);
  const [blueprint, setDraft] = useState<QuizBlueprint>(defaultBlueprint);
  const [parseInfo, setParseInfo] = useState<string>("");
  const [parsing, setParsing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [result, setResult] = useState<GenerateResponse | null>(null);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const toastTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const [iface, setIface] = useState<TestInterfaceMode>("tcs");
  const [runMode, setRunMode] = useState<TestRunMode>("practice_notimer");
  const [morePrompts, setMorePrompts] = useState(false);
  const [showProviders, setShowProviders] = useState(false);
  const [allExams, setAllExams] = useState(false);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const filtersRef = useRef<HTMLElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const [examSearch, setExamSearch] = useState("");
  const [presets, setPresets] = useState<SavedPreset[]>([]);
  const [savedMocks, setSavedMocks] = useState<SavedCustomMockItem[]>([]);
  const [savedMockId, setSavedMockId] = useState("");
  const [savingCloud, setSavingCloud] = useState(false);
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
  const [showQPreview, setShowQPreview] = useState(false);

  const [finding, setFinding] = useState(false);
  const [mode, setMode] = useState<"build" | "find" | "chat">("build");
  const busy = parsing || generating || savingCloud || finding;
  useEffect(() => {
    const view = new URLSearchParams(window.location.search).get("mode");
    if (view === "find" || view === "chat") setMode(view);
  }, []);
  function switchMode(view: typeof mode) {
    setMode(view);
    const url = new URL(window.location.href);
    if (view !== "build") url.searchParams.set("mode", view);
    else url.searchParams.delete("mode");
    url.hash = "";
    window.history.replaceState(window.history.state, "", url);
  }
  function clearResult() {
    setToast("");
    setResult(null);
    setSavedMockId("");
    setParseInfo("");
    setShowQPreview(false);
    setError("");
  }
  function setBlueprint(next: Parameters<typeof setDraft>[0]) {
    setDraft(next);
    clearResult();
  }
  function change(patch: Partial<QuizBlueprint>) {
    setBlueprint(prev => ({ ...prev, ...patch }));
  }
  function clearSources() {
    change({ exams: [], years: [], excludedTests: [] });
    setExamSearch("");
    setAllExams(false);
  }
  useEffect(() => {
    if (result || error) resultRef.current?.scrollIntoView?.({ block: "start" });
  }, [result, error]);

  const showToast = (msg: string) => {
    setToast(msg);
    clearTimeout(toastTimeout.current);
    toastTimeout.current = setTimeout(() => setToast(""), 2600);
  };

  useEffect(() => () => clearTimeout(toastTimeout.current), []);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(PRESETS_KEY);
      if (raw) setPresets(JSON.parse(raw));
    } catch {}
  }, []);

  const fetchSavedMocks = useCallback(async () => {
    try {
      const res = await apiJson<{ items?: SavedCustomMockItem[] }>("/builder/saved");
      setSavedMocks(res.items || []);
    } catch {}
  }, []);

  const fetchFacets = useCallback(async () => {
    const profile = getLocalProfile();
    setProfileId(profile?.id || "");
    if (!profile) {
      setAuthNeeded(true);
      setLoadingFacets(false);
      return;
    }
    setAuthNeeded(false);
    setError("");
    setLoadingFacets(true);
    try {
      void fetchSavedMocks();
      setFacets(await apiJson<BuilderFacetsResponse>("/builder/facets"));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to load database catalog index.");
    } finally {
      setLoadingFacets(false);
    }
  }, [fetchSavedMocks]);

  useEffect(() => {
    fetchFacets();
    const onProf = () => fetchFacets();
    window.addEventListener("spProfileUpdated", onProf);
    return () => window.removeEventListener("spProfileUpdated", onProf);
  }, [fetchFacets]);

  const allTopicSuggestions = useMemo(() => {
    if (!facets) return [];
    const set = new Set<string>();
    Object.values(facets.topicsBySubject || {}).forEach((arr) => arr.forEach((t) => set.add(t)));
    return Array.from(set).sort();
  }, [facets]);

  const filteredExams = useMemo(() => {
    if (!facets) return [];
    const q = examSearch.trim().toLowerCase();
    if (!q) return facets.exams;
    return facets.exams.filter(
      (e) => e.label.toLowerCase().includes(q) || e.id.toLowerCase().includes(q) || e.board.toLowerCase().includes(q)
    );
  }, [facets, examSearch]);

  const allPreviewQuestions = useMemo(() => {
    if (!result?.quiz?.sections) return [];
    const list: Array<{
      num: number;
      section: string;
      id: string;
      stem: string;
      topic: string;
      sourceTitle: string;
      matchType: string;
      hasDiagram: boolean;
    }> = [];
    let n = 0;
    const order = result.quiz.meta.section_order || Object.keys(result.quiz.sections);
    for (const sn of order) {
      const rawSec = result.quiz.sections[sn];
      const qs = (Array.isArray(rawSec) ? rawSec : (rawSec as { questions?: unknown[] } | undefined)?.questions || []) as unknown as Array<Record<string, unknown>>;
      for (const q of qs) {
        n += 1;
        const rawQ = q.question;
        const en =
          rawQ && typeof rawQ === "object"
            ? String((rawQ as Record<string, unknown>).en || (rawQ as Record<string, unknown>).hi || "")
            : String(rawQ || "");
        const stem = en.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        list.push({
          num: n,
          section: sn,
          id: String(q.id || n),
          stem: stem.length > 220 ? `${stem.slice(0, 220)}…` : stem,
          topic: String(q.topic || sn),
          sourceTitle: String(q.sourceTitle || q.quiz_id || ""),
          matchType: String(q.matchType || "all"),
          hasDiagram: Boolean(q.hasDiagram),
        });
      }
    }
    return list;
  }, [result]);

  const applyQuickCount = (targetCount: number | "all") => {
    const next: QuizBlueprint =
      targetCount === "all"
        ? {
            ...blueprint,
            returnAll: true,
          }
        : {
            ...blueprint,
            returnAll: false,
            sections: blueprint.sections.map((s, idx) => {
              const n = blueprint.sections.length;
              const base = Math.floor(targetCount / n);
              const rem = targetCount - base * n;
              return { ...s, count: Math.max(1, Math.min(500, base + (idx < rem ? 1 : 0))) };
            }),
          };
    setBlueprint(next);
    void generateFromBlueprint(next, false);
  };

  const excludeSourcePaper = (testId: string) => {
    const cur = blueprint.excludedTests || [];
    if (cur.includes(testId)) return;
    const next: QuizBlueprint = { ...blueprint, excludedTests: [...cur, testId] };
    setBlueprint(next);
    void generateFromBlueprint(next, false);
  };

  const clearExcludedPapers = () => {
    const next: QuizBlueprint = { ...blueprint, excludedTests: [] };
    setBlueprint(next);
    void generateFromBlueprint(next, false);
  };

  const generateFromBlueprint = useCallback(
    async (bp: QuizBlueprint, broaden = false, resultOffset = 0) => {
      setGenerating(true);
      setResult(null);
      setShowQPreview(false);
      setSavedMockId("");
      setError("");
      try {
        const res = await apiJson<GenerateResponse>("/builder/generate", {
          method: "POST",
          body: JSON.stringify({ ...bp, broadenIfShort: broaden, resultOffset, globalSearch: !broaden && bp.difficulty === "all" }),
        });
        setResult(res);
        if (res.status === "ready") {
          showToast(`Test ready · ${res.report.totalMatched} questions`);
        } else if (res.status === "partial") {
          showToast(`Found ${res.report.totalMatched} of ${res.report.totalRequested} matching PYQs`);
        }
      } catch (e: unknown) {
        setError(e instanceof Error ? e.message : "Failed to build mock from database.");
      } finally {
        setGenerating(false);
      }
    },
    []
  );

  const handleParseAndBuild = async () => {
    const text = prompt.trim();
    if (!text || busy) return;
    setParsing(true);
    clearResult();
    try {
      const cfg = loadAiConfig();
      const customProv = getActiveProvider(cfg);
      const res = await apiJson<{ blueprint: QuizBlueprint; usedAi: boolean }>("/builder/parse", {
        method: "POST",
        body: JSON.stringify({
          prompt: text,
          provider: customProv
            ? {
                baseUrl: customProv.baseUrl,
                apiKey: providerApiKeys(customProv)[0] || "",
                apiKeys: providerApiKeys(customProv),
                accountIds: customProv.accountIds || [],
                model: customProv.model,
                mode: customProv.mode || "openai",
                appendChat: customProv.appendChat !== false,
              }
            : null,
        }),
      });
      setExamSearch("");
      setBlueprint(res.blueprint);
      setParseInfo(res.usedAi ? `Planned with ${aiShortLabel}` : "Parsed with StudyPlanner Query Engine");
      await generateFromBlueprint(res.blueprint, false);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to parse request.");
    } finally {
      setParsing(false);
    }
  };

  const toggleExam = (eid: string) => {
    setBlueprint((prev) => {
      const has = prev.exams.includes(eid);
      return { ...prev, exams: has ? prev.exams.filter((x) => x !== eid) : [...prev.exams, eid] };
    });
  };

  const toggleYear = (yr: string) => {
    setBlueprint((prev) => {
      const has = prev.years.includes(yr);
      return { ...prev, years: has ? prev.years.filter((x) => x !== yr) : [...prev.years, yr] };
    });
  };

  const updateSection = (idx: number, patch: Partial<BlueprintSection>) => {
    setBlueprint((prev) => ({
      ...prev,
      sections: prev.sections.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
    }));
  };

  const addSection = () => {
    setBlueprint((prev) => ({
      ...prev,
      sections: [...prev.sections, { name: `Section ${prev.sections.length + 1}`, subject: "Maths", topics: [], count: 25 }],
    }));
  };

  const removeSection = (idx: number) => {
    setBlueprint((prev) => ({
      ...prev,
      sections: prev.sections.length > 1 ? prev.sections.filter((_, i) => i !== idx) : prev.sections,
    }));
  };

  const saveCurrentPreset = () => {
    const item: SavedPreset = {
      id: `${Date.now()}`,
      label: blueprint.title || "Custom Mock Preset",
      blueprint,
      savedAt: Date.now(),
    };
    const next = [item, ...presets].slice(0, 12);
    setPresets(next);
    try {
      localStorage.setItem(PRESETS_KEY, JSON.stringify(next));
    } catch {}
    showToast("Saved Blueprint Preset!");
  };

  const deletePreset = (id: string) => {
    const next = presets.filter((p) => p.id !== id);
    setPresets(next);
    try {
      localStorage.setItem(PRESETS_KEY, JSON.stringify(next));
    } catch {}
  };

  const persistCurrentMock = async (pin: boolean): Promise<string | null> => {
    if (!result || !result.manifest || result.report.totalMatched === 0) return null;
    setSavingCloud(true);
    try {
      const res = await apiJson<{ id: string; isPinned: boolean }>("/builder/save", {
        method: "POST",
        body: JSON.stringify({
          id: savedMockId,
          title: result.quiz.meta.title || blueprint.title || "Custom AI Mock",
          blueprint,
          manifest: result.manifest,
          totalQuestions: result.report.totalMatched,
          isPinned: pin,
        }),
      });
      setSavedMockId(res.id);
      await fetchSavedMocks();
      if (pin) showToast("Saved custom mock to Cloud Library!");
      return res.id;
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to save mock to cloud.");
      return null;
    } finally {
      setSavingCloud(false);
    }
  };

  const launchGeneratedTest = async () => {
    if (!result || !result.quiz || result.report.totalMatched === 0) return;
    const cloudId = savedMockId || (await persistCurrentMock(false));
    // Generated mocks carry no answer keys, so there is no local fallback:
    // if the save failed, persistCurrentMock has already shown the error.
    if (cloudId) {
      window.location.assign(`/test?id=${encodeURIComponent(cloudId)}&run=${runMode}&interface=${iface}`);
    }
  };

  const togglePinMock = async (m: SavedCustomMockItem) => {
    try {
      await apiJson(`/builder/saved/${encodeURIComponent(m.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ isPinned: !m.isPinned }),
      });
      setSavedMocks((prev) => prev.map((x) => (x.id === m.id ? { ...x, isPinned: !m.isPinned } : x)));
    } catch {}
  };

  const deleteCloudMock = async (id: string) => {
    try {
      await apiJson(`/builder/saved/${encodeURIComponent(id)}`, { method: "DELETE" });
      setSavedMocks((prev) => prev.filter((x) => x.id !== id));
      if (savedMockId === id) setSavedMockId("");
      showToast("Deleted custom mock.");
    } catch {}
  };

  if (authNeeded) {
    return (
      <div className="sp-container">
        <div className="sp-card" style={{ maxWidth: 460, margin: "40px auto", textAlign: "center", display: "grid", gap: 12 }}>
          <Wand2 size={36} style={{ margin: "0 auto", color: "var(--primary)" }} />
          <h2 style={{ margin: 0 }}>Login Required</h2>
          <p style={{ margin: 0, color: "var(--muted)", fontSize: 13.5 }}>
            Sign in to generate custom AI mocks from your database PYQs according to your plan access.
          </p>
          <button type="button" className="sp-btn sp-btn-primary" onClick={() => window.dispatchEvent(new Event("spOpenAuth"))}>
            Login / Sign Up
          </button>
        </div>
      </div>
    );
  }

  const selected = facets?.exams.filter(ex => !blueprint.exams.length || blueprint.exams.includes(ex.id)) ?? [];
  const free = selected.reduce((sum, ex) => sum + ex.freeTests, 0);
  const paid = selected.reduce((sum, ex) => sum + ex.paidTests, 0);
  const examNames = blueprint.exams.map(id => facets?.exams.find(e => e.id === id)?.label || id.toUpperCase());
  // Surface popular exams from both boards and keep every selected exam visible.
  const featured = new Set([
    ...FEATURED_EXAMS.filter(id => filteredExams.some(ex => ex.id === id)),
    ...filteredExams.map(ex => ex.id),
  ]);
  const visibleIds = new Set([...Array.from(featured).slice(0, 6), ...blueprint.exams]);
  const visibleExams = allExams || examSearch.trim() ? filteredExams
    : filteredExams.filter(ex => visibleIds.has(ex.id));
  const yearOptions = Array.from(new Set([...(facets?.years || []), ...blueprint.years])).sort().reverse();
  const requested = blueprint.sections.reduce((sum, sec) => sum + sec.count, 0);
  const valid = blueprint.correctScore > 0 && blueprint.sections.length > 0 && (blueprint.returnAll || blueprint.sections.every(s => s.count >= 1));
  const timeLabel = blueprint.durationMinutes ? blueprint.durationMinutes + " min" :
    blueprint.returnAll ? "Auto" : Math.max(5, Math.ceil(requested * 0.75)) + " min est.";
  let start = 0;
  const segments = blueprint.sections.map((sec, i) => {
    const stop = start + (blueprint.returnAll ? 100 / blueprint.sections.length : 100 * sec.count / Math.max(1, requested));
    const piece = `${colors[i % colors.length]} ${start}% ${stop}%`;
    start = stop;
    return piece;
  });
  const ring = segments.length > 1 ? `conic-gradient(${segments.join(", ")})` : colors[0];

  const resultPanel = result && (
        <section className={`sp-card bld-preview ${result.status === "locked" ? "is-locked" : ""}`}>
          <div className="bld-prev-head">
            <div>
              <h2 style={{ margin: 0, fontSize: 18 }}>{result.quiz.meta.title}</h2>
              <small style={{ color: "var(--muted)", fontSize: 12.5 }}>
                {parseInfo || "Database questions"} · Marking +{blueprint.correctScore} / −{blueprint.negativeScore}
                {result.report.totalTestsMatched !== undefined &&
                  ` · ${result.report.totalTestsScanned || 0} of ${result.report.totalTestsMatched} candidate papers loaded across sections`}
                {result.report.matchBreakdown && (result.report.matchBreakdown.topic || result.report.matchBreakdown.stem)
                  ? ` · ${result.report.matchBreakdown.topic} exact topic` +
                    (result.report.matchBreakdown.stem ? `, ${result.report.matchBreakdown.stem} stem match` : "")
                  : ""}
              </small>
            </div>
            <div className="bld-prev-kpis">
              <div className="bld-pk">
                <b>{result.report.totalMatched}</b>
                <span>
                  {result.report.returnAll
                    ? "Questions selected"
                    : `/ ${result.report.totalRequested} requested`}
                </span>
              </div>
              <div className="bld-pk">
                <b>{Math.round(result.quiz.meta.duration_seconds / 60)} min</b>
                <span>Duration</span>
              </div>
              <div className="bld-pk">
                <b>{result.report.totalSourcesUsed ?? result.report.sourcesUsed.length}</b>
                <span>Source Papers</span>
              </div>
            </div>
          </div>

          {result.report.totalTestsMatched !== undefined && (result.report.totalTestsScanned || 0) < result.report.totalTestsMatched && (
            <p className="pyq-note">Some candidate papers were skipped or unavailable. Try fewer exams or years to focus the search.</p>
          )}

          {/* Quick Count Switcher (25 / 50 / 100 / All) */}
          {result.report.totalMatched > 0 && (
            <div className="bld-count-strip">
              <span style={{ fontSize: 11.5, fontWeight: 700, color: "var(--muted)" }}>Question Count:</span>
              {[25, 50, 100].map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  className={`bld-cnt-pill ${!blueprint.returnAll && result.report.totalRequested === cnt ? "on" : ""}`}
                  disabled={busy}
                  onClick={() => applyQuickCount(cnt)}
                >
                  {cnt}
                </button>
              ))}
              <button
                type="button"
                className={`bld-cnt-pill ${blueprint.returnAll ? "on" : ""}`}
                disabled={busy}
                onClick={() => applyQuickCount("all")}
              >
                All matches in sets
              </button>
              {(blueprint.excludedTests?.length || 0) > 0 && (
                <button
                  type="button"
                  className="bld-cnt-pill"
                  style={{ marginLeft: "auto", color: "var(--rose)" }}
                  disabled={busy}
                  onClick={clearExcludedPapers}
                >
                  Reset {blueprint.excludedTests?.length} excluded
                </button>
              )}
            </div>
          )}

          {result.report.resultPages?.length ? <div className="pyq-index-status">
            <strong>{result.report.totalPoolMatched?.toLocaleString("en-IN")} matches across sections</strong>
            <span>{result.report.resultPages[0].coverage.papers} of {result.report.resultPages[0].coverage.catalog} catalogue papers indexed · Includes eligible study banks</span>
            {result.report.returnAll && <div className="pyq-links">
              {result.report.resultPages[0].offset>0 && <button type="button" className="sp-btn" disabled={busy} onClick={()=>generateFromBlueprint(blueprint,false,Math.max(0,result.report.resultPages![0].offset-100))}>Previous set</button>}
              {result.report.resultPages.some(p=>p.nextOffset!==null) && <button type="button" className="sp-btn" disabled={busy} onClick={()=>generateFromBlueprint(blueprint,false,result.report.resultPages![0].offset+100)}>Next set</button>}
            </div>}
          </div>:null}
          {/* Locked / Upgrade Notice for Free Users */}
          {result.report.lockedTestsCount > 0 && (
            <div className={`bld-lock-banner ${result.status === "locked" ? "is-hard" : ""}`}>
              <div style={{ display: "flex", alignItems: "flex-start", gap: 10, flex: "1 1 235px" }}>
                <Lock size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  {result.status === "locked" ? (
                    <>
                      <b>Paid Pass Required for This Selection</b>
                      <div style={{ fontSize: 12.5, marginTop: 2 }}>
                        Your pass excludes {result.report.lockedTestsCount} papers that may contain matches.
                      </div>
                    </>
                  ) : (
                    <>
                      <b>Some papers require another pass</b>
                      <div style={{ fontSize: 12.5, marginTop: 2 }}>
                        Your current access excludes {result.report.lockedTestsCount} candidate papers.
                      </div>
                    </>
                  )}
                </div>
              </div>
              <Link href="/my-passes" className="sp-btn sp-btn-primary" style={{ whiteSpace: "nowrap", textDecoration: "none" }}>
                <Crown size={14} /> Explore passes
              </Link>
            </div>
          )}

          {/* Partial Match Helper */}
          {(result.status === "partial" || result.status === "empty") && (
            <div className="bld-warn-banner">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <AlertTriangle size={16} />
                <span>
                  {result.report.warnings[0] || "Fewer PYQs matched your narrow filter."}
                </span>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {blueprint.years.length > 0 && (
                  <button
                    type="button"
                    className="sp-btn"
                    style={{ padding: "5px 11px", fontSize: 12 }}
                    disabled={busy}
                    onClick={() => { const next = { ...blueprint, years: [] }; setBlueprint(next); void generateFromBlueprint(next); }}
                  >
                    <RefreshCw size={12} /> Widen Years &amp; Rebuild
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Sources Used Breakdown (with exact/stem badge and × exclude button) */}
          {result.report.sourcesUsed.length > 0 && (
            <div className="bld-sources">
              <div style={{ fontSize: 11.5, fontWeight: 800, textTransform: "uppercase", color: "var(--muted)", marginBottom: 6 }}>
                Source papers <span style={{ fontWeight: 600, textTransform: "none" }}>(tap × to exclude any paper)</span>
              </div>
              <div className="bld-src-chips">
                {result.report.sourcesUsed.map((s) => (
                  <span key={s.testId} className="bld-src-chip">
                    {s.title} <b>{s.picked} Qs</b>
                    {s.matchType === "stem" && <span className="bld-src-tag">stem</span>}
                    <button
                      type="button"
                      className="bld-src-x"
                      title={`Exclude ${s.title} and rebuild`}
                      aria-label={`Exclude ${s.title}`}
                      disabled={busy}
                      onClick={() => excludeSourcePaper(s.testId)}
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Launch Bar */}
          {result.report.totalMatched > 0 && (
            <div className="bld-launch-bar">
              <div className="bld-launch-opts">
                <select
                  className="sp-input"
                  style={{ width: "auto", minWidth: 140 }}
                  value={iface}
                  onChange={(e) => setIface(e.target.value as TestInterfaceMode)}
                  aria-label="Test Interface"
                >
                  <option value="tcs">TCS iON Interface</option>
                  <option value="ediquity">EDIQUITY Interface</option>
                </select>
                <select
                  className="sp-input"
                  style={{ width: "auto", minWidth: 170 }}
                  value={runMode}
                  onChange={(e) => setRunMode(e.target.value as TestRunMode)}
                  aria-label="Run Mode"
                >
                  <option value="practice_notimer">Practice (No Timer)</option>
                  <option value="practice">Practice (Timed)</option>
                  <option value="cbt">Strict CBT Mode</option>
                </select>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="sp-btn"
                  onClick={() => setShowQPreview((v) => !v)}
                >
                  <Eye size={14} /> {showQPreview ? "Hide Preview" : `Preview Qs (${result.report.totalMatched})`}
                </button>
                <button
                  type="button"
                  className="sp-btn"
                  onClick={() => persistCurrentMock(true)}
                  disabled={busy}
                  title="Pin this exact set of PYQs to your Cloud Library"
                >
                  <Cloud size={14} /> {savedMockId ? "Saved to Cloud ✓" : savingCloud ? "Saving..." : "Save to Cloud"}
                </button>
                <button
                  type="button"
                  className="sp-btn"
                  onClick={() => {
                    const next = { ...blueprint, shuffle: true };
                    setBlueprint(next);
                    void generateFromBlueprint(next);
                  }}
                  disabled={busy}
                  title="Pick a fresh random mix of matching questions"
                >
                  <Shuffle size={14} /> Re-roll Mix
                </button>
                <button type="button" className="sp-btn sp-btn-primary" onClick={launchGeneratedTest} disabled={busy}>
                  <Play size={15} /> {savingCloud ? "Saving..." : `Start Test (${result.report.totalMatched} Qs) →`}
                </button>
              </div>
            </div>
          )}

          {/* Collapsible Question Preview Drawer */}
          {showQPreview && allPreviewQuestions.length > 0 && (
            <div className="bld-qprev-list">
              {allPreviewQuestions.slice(0, 60).map((q) => (
                <div key={q.id} className="bld-qprev-row">
                  <span className="bld-qprev-num">Q{q.num}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="bld-qprev-stem">{q.stem || "(Diagram / Image Question)"}</div>
                    <div className="bld-qprev-meta">
                      <span className="bld-qprev-badge">{q.topic}</span>
                      <span className={`bld-qprev-badge ${q.matchType === "stem" ? "is-stem" : "is-exact"}`}>
                        {q.matchType === "stem" ? "Stem match" : q.matchType === "topic" ? "Exact topic" : "No topic filter"}
                      </span>
                      {q.hasDiagram && (
                        <span className="bld-qprev-badge is-diag">
                          <ImageIcon size={10} /> Diagram
                        </span>
                      )}
                      {q.sourceTitle && <span style={{ color: "var(--muted)" }}>{q.sourceTitle}</span>}
                    </div>
                  </div>
                </div>
              ))}
              {allPreviewQuestions.length > 60 && (
                <div style={{ fontSize: 12, color: "var(--muted)", textAlign: "center", padding: 6 }}>
                  Showing first 60 of {allPreviewQuestions.length} questions — all {allPreviewQuestions.length} are included when you start the test.
                </div>
              )}
            </div>
          )}
        </section>
      );

  return (
    <div className="sp-container bld-wrap">
      {toast && <div className="pyq-toast" role="status">{toast}</div>}
      <header className="pyq-heading">
        <div>
          <h1>AI PYQ Mock Builder</h1>
          <p>{mode==="chat" ? "Ask a question, check the source or prepare a practice test." : "Build a practice test from previous exam papers."}</p>
        </div>
        <div className="pyq-links">
          {facets && (facets.isPaid
            ? <span className="pyq-pass"><Crown size={15}/>Paid pass</span>
            : <Link href="/my-passes#explore" className="pyq-pass"><Lock size={14}/>Free plan · Upgrade</Link>)}
          <a className="sp-btn" href="#builder-library"><Bookmark size={16}/>My tests <span>{savedMocks.length}</span></a>
        </div>
      </header>

      <div className="pyq-modes" role="group" aria-label="Builder mode">
        <button type="button" aria-pressed={mode==="build"} disabled={busy} onClick={() => switchMode("build")}>
          <Wand2 size={16}/>Build a mock
        </button>
        <button type="button" aria-pressed={mode==="find"} disabled={busy} onClick={() => switchMode("find")}>
          <Search size={16}/>Find questions
        </button>
        <button type="button" data-open-study-chat aria-pressed={mode==="chat"} disabled={busy} onClick={() => switchMode("chat")}>
          <Sparkles size={16}/>Ask AI
        </button>
      </div>
      {facets && <div hidden={mode!=="chat"}>
        <StudyChat key={profileId} visible={mode==="chat" && !aiSettingsOpen} aiLabel={aiShortLabel} onSettings={()=>setAiSettingsOpen(true)}
          iface={iface} setIface={setIface} onBusy={setFinding} onSaved={fetchSavedMocks}/>
      </div>}
      {facets && <div hidden={mode!=="find"}>
        <QuestionFinder key={profileId} exams={facets.exams} years={facets.years} aiLabel={aiShortLabel}
          onSaved={fetchSavedMocks} onBusy={setFinding}/>
      </div>}
      {mode!=="build" && loadingFacets && <PageSkeleton inline title="exam catalogue" rows={4} />}
      <div hidden={mode!=="build" && !!facets}>
      <div ref={resultRef} className="pyq-output">
        {error && <div role="alert" className="pyq-error"><AlertTriangle size={17}/>{error}
          {!facets && <button className="sp-btn" onClick={fetchFacets}>Retry</button>}</div>}
        {resultPanel}
      </div>

      <fieldset className="pyq-workspace" disabled={busy} aria-label="Mock builder" aria-busy={busy}>
        <div className="pyq-main">
          <section className="pyq-composer sp-card">
            <PaperArt />
            <h2><Sparkles size={21}/>Describe your test</h2>
            <p>Try an example or write your own prompt.</p>
            <form onSubmit={e => { e.preventDefault(); void handleParseAndBuild(); }}>
              <textarea ref={promptRef} rows={2} value={prompt} aria-label="Describe your test"
                placeholder="Try 20 SSC CGL questions on profit and loss from 2025"
                onChange={e => setPrompt(e.target.value)}
                onKeyDown={e => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") e.currentTarget.form?.requestSubmit();
                }} />
              <div className="pyq-between">
                <button type="button" className="pyq-provider" aria-expanded={showProviders}
                  onClick={() => setShowProviders(!showProviders)}>
                  <Settings2 size={15}/><span>{aiShortLabel}</span><ChevronDown size={14}/>
                </button>
                <button type="submit" className="pyq-action" disabled={busy || !prompt.trim() || loadingFacets || !facets}>
                  <Wand2 size={16}/>{parsing ? (generating ? "Finding PYQs…" : "Planning…") : "Build with AI"}
                </button>
              </div>
              {showProviders && <FreeAiProviderStrip onOpenSettings={() => setAiSettingsOpen(true)}/>}
            </form>
            <div className="pyq-samples">
              {EXAMPLE_PROMPTS.slice(0, morePrompts ? undefined : 3).map((ex, i) => (
                <button type="button" key={ex.label} onClick={() => {
                  setPrompt(ex.prompt);
                  promptRef.current?.focus();
                }} title={ex.prompt}>
                  {i === 0 ? <Calculator size={14}/> : i === 1 ? <FileText size={14}/> : i === 2 ? <TrainFront size={14}/> : <Plus size={13}/>}
                  {ex.label}
                </button>
              ))}
              <button type="button" className="pyq-link" aria-expanded={morePrompts} onClick={() => setMorePrompts(!morePrompts)}>
                {morePrompts ? "Less" : "More"} <ChevronDown size={14}/>
              </button>
            </div>
          </section>

          <section ref={filtersRef} className="sp-card pyq-box">
            <div className="pyq-between">
              <h2><Layers3 size={19}/>Exam filters</h2>
              <button type="button" className="pyq-link" onClick={clearSources}><RotateCcw size={14}/>Reset filters</button>
            </div>
            <a className="pyq-jump" href="#builder-summary">
              {blueprint.returnAll ? "All matches in sets" : requested + " questions"} · {timeLabel}
              <span>Blueprint <ArrowRight size={14}/></span>
            </a>
            <div className="pyq-between pyq-source-head">
              <h3>Exams <small>{blueprint.exams.length ? blueprint.exams.length + " selected" : "Any exam"}</small></h3>
              <label className="pyq-search"><Search size={15}/>
                <input type="search" placeholder="Search exams" aria-label="Search exams" value={examSearch} onChange={e => setExamSearch(e.target.value)}/>
              </label>
            </div>
            <div className="pyq-exams">
              {visibleExams.map(ex => {
                const selected = blueprint.exams.includes(ex.id);
                return <button key={ex.id} type="button" aria-pressed={selected} onClick={() => toggleExam(ex.id)}
                  title={`${ex.freeTests} free · ${ex.paidTests} paid tests`}>
                  <span className="pyq-tick">{selected && <Check size={13} strokeWidth={3}/>}</span>
                  <span>{ex.label}<small>{(ex.freeTests + ex.paidTests).toLocaleString("en-IN")} tests</small></span>
                </button>;
              })}
            </div>
            {mode==="build" && loadingFacets && <PageSkeleton inline title="exam catalogue" rows={2} />}
            {facets && !visibleExams.length && <p>No matching exams. <button className="pyq-link" onClick={() => setExamSearch("")}>Clear search</button></p>}
            {!examSearch.trim() && filteredExams.length > 6 &&
              <button type="button" className="pyq-link pyq-all" aria-expanded={allExams} onClick={() => setAllExams(!allExams)}>
                {allExams ? "Show fewer exams" : `Show all ${filteredExams.length} exams`}<ChevronDown size={15}/>
              </button>}
            <div className="pyq-between pyq-year-head">
              <h3>Exam years</h3>
              {blueprint.years.length > 0 && <button type="button" className="pyq-link" onClick={() => change({ years: [] })}>Clear years</button>}
            </div>
            <div className="pyq-years">
              <button type="button" aria-pressed={!blueprint.years.length} onClick={() => change({ years: [] })}>All years</button>
              {yearOptions.map(yr => <button key={yr} type="button" aria-pressed={blueprint.years.includes(yr)} onClick={() => toggleYear(yr)}>{yr}</button>)}
            </div>
          </section>

          <section className="sp-card pyq-box">
            <div className="pyq-between">
              <h2><ListChecks size={21}/>Sections &amp; topics</h2>
              <button type="button" className="pyq-link" onClick={addSection}><Plus size={16}/>Add section</button>
            </div>
            {blueprint.sections.map((s, i) =>
              <div className="pyq-section" key={i}>
                <label>Section name<input value={s.name} placeholder={`Section ${i+1}`} onChange={e => updateSection(i, {name: e.target.value})}/></label>
                <label>Subject<select value={s.subject} onChange={e => updateSection(i, {subject: e.target.value, topics: []})}>
                  <option value="ALL">Any subject</option>
                  {facets?.subjects.map(sb => <option key={sb}>{sb}</option>)}
                </select></label>
                <label>Questions<input type="number" min={1} max={500} disabled={blueprint.returnAll}
                  value={blueprint.returnAll ? (blueprint.difficulty==="all"?100:500) : s.count || ""} onBlur={() => { if (!s.count) updateSection(i, {count: 1}); }}
                  onChange={e => updateSection(i, {count: Math.max(0, Math.min(500, Math.floor(Number(e.target.value))))})}/></label>
                <button type="button" className="pyq-remove" disabled={blueprint.sections.length < 2}
                  aria-label={`Remove section ${i+1}`} onClick={() => removeSection(i)}><Trash2 size={16}/></button>
                <div className="pyq-topics">Topics <small>Press Enter or use commas to add more</small>
                  <TopicField id={`topics-${i}`} topics={s.topics} key={s.subject}
                    suggestions={facets?.topicsBySubject[s.subject] || allTopicSuggestions}
                    onDraftEdit={clearResult} onChange={topics => updateSection(i, {topics})}/>
                </div>
              </div>)}
            <label className="pyq-check"><input type="checkbox" checked={!!blueprint.returnAll} onChange={e => change({returnAll:e.target.checked})}/>{blueprint.difficulty==="all"?"All matches · 100 per section per set":"Up to 500 matches per section"}</label>
          </section>

          <section className="sp-card pyq-box">
            <h2><SlidersHorizontal size={18}/>Test settings</h2>
            <div className="pyq-settings">
              <label>Difficulty<select value={blueprint.difficulty} onChange={e => change({difficulty:e.target.value as QuizBlueprint["difficulty"]})}>
                <option value="all">Any difficulty</option><option value="easy">Easy</option>
                <option value="medium">Moderate</option><option value="hard">Hard</option>
              </select></label>
              <label>Minutes<input type="number" min={0} max={300} value={blueprint.durationMinutes || ""} placeholder="Auto"
                onChange={e => change({durationMinutes:Math.min(300, Math.max(0,Math.floor(Number(e.target.value))))})}/></label>
              <label>Correct (+)<input type="number" min={0} step="0.25" value={blueprint.correctScore || ""}
                onChange={e => change({correctScore:Math.max(0,Number(e.target.value))})}/></label>
              <label>Penalty (−)<input type="number" min={0} step="0.01" value={blueprint.negativeScore || ""} placeholder="0"
                onChange={e => change({negativeScore:Math.max(0,Number(e.target.value))})}/></label>
            </div>
            <div className="pyq-years">
              {([["SSC",2,0.5],["Railway",1,0.33],["Tier 2",3,1]] as const).map(([name,correctScore,negativeScore]) =>
                <button type="button" key={name} aria-pressed={blueprint.correctScore===correctScore && blueprint.negativeScore===negativeScore}
                  onClick={() => change({correctScore,negativeScore})}>{name} +{correctScore} / −{negativeScore}</button>)}
            </div>
            <div className="pyq-options">
              {([["shuffle","Shuffle questions"],["onlyWithDiagram","Diagrams only"],["excludeAttempted","Skip attempted"],["onlyMistakes","My mistakes only"]] as const).map(([key,label]) =>
                <label className="pyq-check" key={key}><input type="checkbox" checked={!!blueprint[key]}
                  onChange={e => change({[key]:e.target.checked,
                    ...(key === "onlyMistakes" && e.target.checked && { excludeAttempted:false }),
                    ...(key === "excludeAttempted" && e.target.checked && { onlyMistakes:false })})}/>{label}</label>)}
            </div>
            {blueprint.difficulty !== "all" && <p>Rated searches use the paper collection and peer accuracy. Questions without a rating can still appear.</p>}
          </section>
        </div>

        <aside className="pyq-side">
          <section className="sp-card pyq-summary" id="builder-summary">
            <div className="pyq-between">
              <h2>Test blueprint</h2>
              <button className="pyq-link" type="button" onClick={saveCurrentPreset}><Bookmark size={15}/>Save preset</button>
            </div>
            <label className="pyq-name">Test title<input value={blueprint.title} placeholder="My practice test" onChange={e => change({ title:e.target.value })}/></label>
            <div className="pyq-stats">
              <div className="pyq-ring" style={{background: ring}}>
                <div><b><output aria-label="Requested questions">{blueprint.returnAll ? "Max" : requested}</output></b><small>{blueprint.returnAll ? (blueprint.difficulty==="all"?"100 / set per section":"500 / section") : "Questions"}</small></div>
              </div>
              <div className="pyq-metrics">
                <div><Clock3 size={16}/><div><small>Duration</small><b>{timeLabel}</b></div></div>
                <div><Target size={16}/><div><small>Total marks</small><b>{blueprint.returnAll ? "On build" : Number((blueprint.correctScore * requested).toFixed(2))}</b></div></div>
              </div>
            </div>
            <div className="pyq-legend">
              {blueprint.sections.map((s,i) => <div key={i}>
                <i style={{background:colors[i%colors.length]}}/>{s.name || s.subject}<b>{blueprint.returnAll ? (blueprint.difficulty==="all"?"≤100":"≤500") : s.count} Q</b>
              </div>)}
            </div>
            <dl>
              <div><dt>Exams</dt><dd>{examNames.join(", ") || "All exams"}</dd></div>
              <div><dt>Years</dt><dd>{blueprint.years.join(", ") || "All years"}</dd></div>
              <div><dt>Difficulty</dt><dd>{({all:"Any", easy:"Easy",medium:"Moderate",hard:"Hard"})[blueprint.difficulty]}</dd></div>
              <div><dt>Marking</dt><dd><span>+{blueprint.correctScore}</span> <em>/</em> <strong>−{blueprint.negativeScore}</strong></dd></div>
            </dl>
            {Boolean(blueprint.excludedTests?.length) && <button className="pyq-link" type="button" onClick={() => change({excludedTests:[]})}>Clear {blueprint.excludedTests?.length} excluded papers</button>}
            <button type="button" className="pyq-action pyq-submit" disabled={busy || !facets || loadingFacets || !valid}
              onClick={() => generateFromBlueprint(blueprint)}>
              {generating && !parsing ? "Finding questions…" : "Build from filters"}<ArrowRight size={18}/>
            </button>
            {!valid && <p role="alert">Enter a positive mark and at least one question per section.</p>}
          </section>
          {facets && <section className="sp-card pyq-bank">
            <h2><Database size={18}/>Question bank</h2>
            <p><b>{facets.totalCatalogTests.toLocaleString("en-IN")}</b> tests across <b>{facets.exams.length}</b> exam groups</p>
            <h3>{examNames.length === 1 ? examNames[0] : examNames.length ? "Selected exams" : "All exams"} · {(free + paid).toLocaleString("en-IN")} tests</h3>
            <div className="pyq-split" aria-hidden="true"><i style={{width: 100*free / Math.max(1,free+paid) + "%"}}/></div>
            <div className="pyq-between"><span>{free.toLocaleString("en-IN")} free</span><span>{paid.toLocaleString("en-IN")} paid</span></div>
            <small>Counts are shown before applying year, topic or pass filters.</small>
          </section>}
        </aside>
      </fieldset>
      </div>
      <div id="builder-library">
      {/* Saved Blueprint Presets */}
      {presets.length > 0 && (
        <section className="sp-card">
          <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>Saved presets</h3>
          <div className="bld-preset-grid">
            {presets.map((pr) => (
              <div key={pr.id} className="bld-preset-card">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <b style={{ display: "block", fontSize: 13.5 }}>{pr.label}</b>
                  <small style={{ color: "var(--muted)", fontSize: 11.5 }}>
                    {pr.blueprint.returnAll ? "All matches in sets" : pr.blueprint.sections.reduce((a, s) => a + s.count, 0) + " Qs"} ·{" "}
                    {pr.blueprint.exams.length ? pr.blueprint.exams.join(", ").toUpperCase() : "All Exams"}
                  </small>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className="sp-btn sp-btn-primary"
                    style={{ padding: "5px 10px", fontSize: 12 }}
                    disabled={busy || !facets}
                    onClick={() => {
                      switchMode("build");
                      setBlueprint(pr.blueprint);
                      generateFromBlueprint(pr.blueprint, false);
                    }}
                  >
                    Build
                  </button>
                  <button
                    type="button"
                    className="sp-btn"
                    style={{ padding: "5px 8px", color: "var(--rose)" }}
                    onClick={() => deletePreset(pr.id)}
                    aria-label="Delete preset"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Your Cloud Custom Mocks & Attempts */}
      <section className="sp-card">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 16, display: "flex", alignItems: "center", gap: 6 }}>
              <Cloud size={17} color="var(--primary)" /> My tests ({savedMocks.length})
            </h3>
            <small style={{ color: "var(--muted)", fontSize: 12 }}>
              Resume saved tests or reuse their filters.
            </small>
          </div>
          <Link href="/attempts" className="sp-btn" style={{ padding: "5px 11px", fontSize: 12, textDecoration: "none" }}>
            Open All Attempts →
          </Link>
        </div>

        {savedMocks.length === 0 ? (
          <div style={{ fontSize: 13, color: "var(--muted)", padding: "8px 0" }}>
            Your tests appear here when you save or start them.
          </div>
        ) : (
          <div className="bld-cloud-list">
            {savedMocks.map((m) => {
              const att = m.latestAttempt;
              return (
                <div key={m.id} className="bld-cloud-row">
                  <div style={{ flex: 1, minWidth: 220 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                      <b style={{ fontSize: 14 }}>{m.title}</b>
                      <span className="sp-badge">{m.totalQuestions} Qs</span>
                      {m.isPinned && (
                        <span className="sp-badge sp-badge-free">Pinned</span>
                      )}
                      {att?.status === "in_progress" ? (
                        <span className="sp-badge" style={{ background: "var(--amber-soft)", color: "var(--amber)" }}>
                          Paused · Resume ready
                        </span>
                      ) : att?.status === "completed" ? (
                        <span className="sp-badge sp-badge-free">
                          Score {att.score}/{att.totalMarks || m.totalQuestions * 2} ({att.correct}✓ {att.wrong}✗)
                        </span>
                      ) : (
                        <span style={{ fontSize: 11.5, color: "var(--muted)" }}>Not Attempted</span>
                      )}
                    </div>
                    <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 4 }}>
                      ID: {m.id} · {new Date(m.createdAt).toLocaleDateString()}
                      {m.attemptCount > 1 ? ` · ${m.attemptCount} attempts` : ""}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                    {att?.status === "in_progress" ? (
                      <Link
                        href={`/test?id=${encodeURIComponent(m.id)}&resume=1&interface=${iface}`}
                        className="sp-btn sp-btn-primary"
                        style={{ padding: "6px 12px", fontSize: 12, textDecoration: "none" }}
                      >
                        <Play size={13} /> Resume
                      </Link>
                    ) : att?.status === "completed" ? (
                      <>
                        <Link
                          href={`/test?id=${encodeURIComponent(m.id)}&interface=${iface}`}
                          className="sp-btn sp-btn-primary"
                          style={{ padding: "6px 11px", fontSize: 12, textDecoration: "none" }}
                        >
                          <BarChart3 size={13} /> Result
                        </Link>
                        <Link
                          href={`/test?id=${encodeURIComponent(m.id)}&mode=reattempt&run=${runMode}&interface=${iface}`}
                          className="sp-btn"
                          style={{ padding: "6px 11px", fontSize: 12, textDecoration: "none" }}
                        >
                          <RotateCcw size={13} /> Reattempt
                        </Link>
                      </>
                    ) : (
                      <Link
                        href={`/test?id=${encodeURIComponent(m.id)}&run=${runMode}&interface=${iface}`}
                        className="sp-btn sp-btn-primary"
                        style={{ padding: "6px 12px", fontSize: 12, textDecoration: "none" }}
                      >
                        <Play size={13} /> Start
                      </Link>
                    )}
                    <button
                      type="button"
                      className="sp-btn"
                      style={{ padding: "6px 9px" }}
                      onClick={() => togglePinMock(m)}
                      title={m.isPinned ? "Unpin" : "Pin so it is never auto-pruned"}
                    >
                      {m.isPinned ? <PinOff size={13} /> : <Pin size={13} />}
                    </button>
                    {m.blueprint?.sections && (
                      <button
                        type="button"
                        className="sp-btn"
                        style={{ padding: "6px 9px", fontSize: 11.5 }}
                        onClick={() => {
                          switchMode("build");
                          setBlueprint(m.blueprint);
                          setExamSearch("");
                          requestAnimationFrame(() => filtersRef.current?.scrollIntoView?.({ block: "start" }));
                          showToast("Loaded blueprint into editor!");
                        }}
                        disabled={busy}
                        title="Load this mock's filter blueprint to generate a fresh variant"
                      >
                        Load Filter
                      </button>
                    )}
                    <button
                      type="button"
                      className="sp-btn"
                      style={{ padding: "6px 9px", color: "var(--rose)" }}
                      onClick={() => deleteCloudMock(m.id)}
                      aria-label="Delete custom mock"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
      </div>
      <AiSettingsModal open={aiSettingsOpen} onClose={() => setAiSettingsOpen(false)} />
    </div>
  );
}

export default function BuilderPage() {
  return (
    <Suspense fallback={<PageSkeleton title="AI Mock Builder" />}>
      <AiBuilderInner />
    </Suspense>
  );
}
