"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Bookmark,
  Crown,
  Filter,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Shuffle,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import { apiJson } from "@/lib/api";
import { getActiveProvider, loadAiConfig } from "@/lib/ai-client";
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
  shuffle: boolean;
  durationMinutes: number;
  correctScore: number;
  negativeScore: number;
  broadenIfShort?: boolean;
  sections: BlueprintSection[];
}

interface GenerateReport {
  totalRequested: number;
  totalMatched: number;
  lockedTestsCount: number;
  lockedQsEstimate: number;
  lockedPkgs: string[];
  sourcesUsed: Array<{ testId: string; title: string; picked: number }>;
  warnings: string[];
}

interface GenerateResponse {
  status: "ready" | "partial" | "locked" | "empty";
  quiz: AssembledQuiz;
  report: GenerateReport;
}

interface SavedPreset {
  id: string;
  label: string;
  blueprint: QuizBlueprint;
  savedAt: number;
}

const PRESETS_KEY = "sp_builder_presets_v1";

const EXAMPLE_PROMPTS = [
  {
    label: "Profit & Loss · SSC CGL 2026 (30 Qs)",
    prompt: "Make 30 questions of Profit and Loss from SSC CGL 2026",
  },
  {
    label: "SSC CGL Tier-1 Full Mock (2025–2026 · 100 Qs)",
    prompt: "100 question SSC CGL Tier 1 full mock from 2025-2026 in 60 mins",
  },
  {
    label: "Hard Trigonometry & Geometry (CHSL 2024–25)",
    prompt: "25 hard Trigonometry and Geometry questions from SSC CHSL 2024 to 2025",
  },
  {
    label: "Current Affairs 2026 + Polity (30 Qs)",
    prompt: "30 Current Affairs 2026 and Polity questions",
  },
  {
    label: "Railway NTPC + Group D Science & Maths (40 Qs)",
    prompt: "40 hard Science and Maths questions from NTPC and Group D 2024-2026",
  },
  {
    label: "My Weak & Mistaken Questions Drill (25 Qs)",
    prompt: "25 mistake questions I got wrong across SSC CGL and CHSL",
  },
];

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
  const [loadingFacets, setLoadingFacets] = useState(true);
  const [facets, setFacets] = useState<BuilderFacetsResponse | null>(null);

  const [prompt, setPrompt] = useState("Make 30 questions of Profit and Loss from SSC CGL 2026");
  const [blueprint, setBlueprint] = useState<QuizBlueprint>(defaultBlueprint);
  const [parseInfo, setParseInfo] = useState<string>("");
  const [parsing, setParsing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [result, setResult] = useState<GenerateResponse | null>(null);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  const [iface, setIface] = useState<TestInterfaceMode>("tcs");
  const [runMode, setRunMode] = useState<TestRunMode>("practice_notimer");
  const [showFilters, setShowFilters] = useState(true);
  const [examSearch, setExamSearch] = useState("");
  const [presets, setPresets] = useState<SavedPreset[]>([]);
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(""), 2600);
  };

  useEffect(() => {
    try {
      const raw = localStorage.getItem(PRESETS_KEY);
      if (raw) setPresets(JSON.parse(raw));
    } catch {}
  }, []);

  const fetchFacets = useCallback(async () => {
    if (!getLocalProfile()) {
      setAuthNeeded(true);
      setLoadingFacets(false);
      return;
    }
    setAuthNeeded(false);
    setLoadingFacets(true);
    try {
      const res = await apiJson<BuilderFacetsResponse>("/builder/facets");
      setFacets(res);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Failed to load database catalog index.");
    } finally {
      setLoadingFacets(false);
    }
  }, []);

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

  const generateFromBlueprint = useCallback(
    async (bp: QuizBlueprint, broaden = false) => {
      setGenerating(true);
      setError("");
      try {
        const res = await apiJson<GenerateResponse>("/builder/generate", {
          method: "POST",
          body: JSON.stringify({ ...bp, broadenIfShort: broaden }),
        });
        setResult(res);
        if (res.status === "ready") {
          showToast(`Built ${res.report.totalMatched} real DB PYQs!`);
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

  const handleParseAndBuild = async (overridePrompt?: string) => {
    const text = (overridePrompt ?? prompt).trim();
    if (!text) return;
    if (overridePrompt) setPrompt(overridePrompt);
    setParsing(true);
    setError("");
    setParseInfo("");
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
                apiKey: customProv.apiKey,
                model: customProv.model,
                mode: customProv.mode || "openai",
                appendChat: customProv.appendChat !== false,
              }
            : null,
        }),
      });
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

  const launchGeneratedTest = () => {
    if (!result || !result.quiz || result.report.totalMatched === 0) return;
    sessionStorage.setItem("sp_saved_custom_quiz", JSON.stringify(result.quiz));
    window.location.assign(`/test?id=saved-custom&run=${runMode}&interface=${iface}`);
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

  return (
    <div className="sp-container bld-wrap">
      {toast && <div className="sp-toast">{toast}</div>}

      {/* Hero Header & Prompt Input */}
      <section className="sp-card bld-hero">
        <div className="bld-hero-top">
          <div>
            <h1 className="bld-title">
              <Wand2 size={22} color="var(--primary)" /> AI PYQ Mock Builder
            </h1>
            <p className="bld-sub">
              Describe any test in plain English — StudyPlanner fetches <strong>100% authentic database PYQs</strong> with real diagrams, EN+HI solutions, and difficulty stats.
            </p>
          </div>
          <div className="bld-status-pills">
            {facets && (
              facets.isPaid ? (
                <span className="sp-badge sp-badge-pro" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <Crown size={12} /> Complete Pass · All Paid + Free PYQs
                </span>
              ) : (
                <Link
                  href="/my-passes"
                  className="sp-badge sp-badge-free"
                  style={{ display: "inline-flex", alignItems: "center", gap: 5, textDecoration: "none" }}
                  title="Free plan builds from free mocks only — click to unlock paid PYQ banks"
                >
                  <Lock size={12} /> Free Plan (Free Mocks Only) · Upgrade →
                </Link>
              )
            )}
            <FreeAiProviderStrip onOpenSettings={() => setAiSettingsOpen(true)} />
          </div>
        </div>

        <form
          className="bld-prompt-form"
          onSubmit={(e) => {
            e.preventDefault();
            handleParseAndBuild();
          }}
        >
          <input
            type="text"
            className="sp-input bld-prompt-input"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="e.g., Make 30 Profit & Loss Qs from SSC CGL 2026 — or 100Q Tier-1 Full Mock from 2024–2026..."
          />
          <button
            type="submit"
            className="sp-btn sp-btn-primary bld-build-btn"
            disabled={parsing || generating || loadingFacets}
          >
            <Sparkles size={15} />
            {parsing ? "Planning..." : generating ? "Assembling PYQs..." : "Parse & Build Test"}
          </button>
        </form>

        <div className="bld-examples">
          {EXAMPLE_PROMPTS.map((ex) => (
            <button
              key={ex.label}
              type="button"
              className="bld-ex-chip"
              disabled={parsing || generating}
              onClick={() => handleParseAndBuild(ex.prompt)}
            >
              {ex.label}
            </button>
          ))}
        </div>

        {parseInfo && (
          <div style={{ fontSize: 12, color: "var(--muted)", display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
            <span>✓ {parseInfo}</span>
            <button
              type="button"
              className="sp-btn"
              style={{ padding: "4px 10px", fontSize: 11.5 }}
              onClick={() => setShowFilters((s) => !s)}
            >
              <Filter size={12} /> {showFilters ? "Hide Fine-Tune Filters" : "Show Fine-Tune Filters"}
            </button>
          </div>
        )}
      </section>

      {error && (
        <div className="sp-card" style={{ borderColor: "var(--rose)", color: "var(--rose)", fontWeight: 600 }}>
          {error}
        </div>
      )}

      {/* Result Preview & Launch Panel (Appears prominently right below hero when built) */}
      {result && (
        <section className={`sp-card bld-preview ${result.status === "locked" ? "is-locked" : ""}`}>
          <div className="bld-prev-head">
            <div>
              <h2 style={{ margin: 0, fontSize: 18 }}>{result.quiz.meta.title}</h2>
              <small style={{ color: "var(--muted)", fontSize: 12.5 }}>
                Strictly Verified Database PYQs · Marking +{blueprint.correctScore} / −{blueprint.negativeScore}
              </small>
            </div>
            <div className="bld-prev-kpis">
              <div className="bld-pk">
                <b>{result.report.totalMatched}</b>
                <span>/ {result.report.totalRequested} Qs Matched</span>
              </div>
              <div className="bld-pk">
                <b>{Math.round(result.quiz.meta.duration_seconds / 60)} min</b>
                <span>Duration</span>
              </div>
              <div className="bld-pk">
                <b>{result.report.sourcesUsed.length}</b>
                <span>Source Papers</span>
              </div>
            </div>
          </div>

          {/* Locked / Upgrade Notice for Free Users */}
          {result.report.lockedTestsCount > 0 && (
            <div className={`bld-lock-banner ${result.status === "locked" ? "is-hard" : ""}`}>
              <div style={{ display: "flex", alignItems: "flex-start", gap: 10, flex: 1 }}>
                <Lock size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  {result.status === "locked" ? (
                    <>
                      <b>Paid Pass Required for This Selection</b>
                      <div style={{ fontSize: 12.5, marginTop: 2 }}>
                        No free mock matched this exact filter, but <b>{result.report.lockedTestsCount} paid tests</b> (~{result.report.lockedQsEstimate} PYQs) are available in your database!
                      </div>
                    </>
                  ) : (
                    <>
                      <b>Free PYQs Loaded · More Available in Complete Pass</b>
                      <div style={{ fontSize: 12.5, marginTop: 2 }}>
                        Built strictly from Free tests. Unlock <b>{result.report.lockedTestsCount} additional paid tests</b> (~{result.report.lockedQsEstimate} PYQs) for deeper coverage.
                      </div>
                    </>
                  )}
                </div>
              </div>
              <Link href="/my-passes" className="sp-btn sp-btn-primary" style={{ whiteSpace: "nowrap", textDecoration: "none" }}>
                <Crown size={14} /> Buy Pass to Unlock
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
                    disabled={generating}
                    onClick={() => generateFromBlueprint(blueprint, true)}
                  >
                    <RefreshCw size={12} /> Widen Years &amp; Rebuild
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Sources Used Breakdown */}
          {result.report.sourcesUsed.length > 0 && (
            <div className="bld-sources">
              <div style={{ fontSize: 11.5, fontWeight: 800, textTransform: "uppercase", color: "var(--muted)", marginBottom: 6 }}>
                Real PYQs Pulled From
              </div>
              <div className="bld-src-chips">
                {result.report.sourcesUsed.map((s) => (
                  <span key={s.testId} className="bld-src-chip">
                    {s.title} <b>{s.picked} Qs</b>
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
                  onClick={() => generateFromBlueprint({ ...blueprint, shuffle: true })}
                  disabled={generating}
                  title="Pick a fresh random mix of matching questions"
                >
                  <Shuffle size={14} /> Re-roll Mix
                </button>
                <button type="button" className="sp-btn sp-btn-primary" onClick={launchGeneratedTest}>
                  <Play size={15} /> Start Custom Test ({result.report.totalMatched} Qs) →
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Blueprint Editor (Fine-Tune Anything Manually) */}
      {showFilters && (
        <section className="sp-card bld-editor">
          <div className="bld-ed-head">
            <h3 style={{ margin: 0, fontSize: 16 }}>Customize Blueprint &amp; Database Filters</h3>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button type="button" className="sp-btn" style={{ padding: "6px 12px", fontSize: 12.5 }} onClick={saveCurrentPreset}>
                <Bookmark size={13} /> Save Preset
              </button>
              <button
                type="button"
                className="sp-btn sp-btn-primary"
                style={{ padding: "6px 14px", fontSize: 12.5 }}
                disabled={generating || loadingFacets}
                onClick={() => generateFromBlueprint(blueprint, false)}
              >
                <RefreshCw size={13} /> {generating ? "Building..." : "Build From Database"}
              </button>
            </div>
          </div>

          <div className="bld-grid-3">
            <div>
              <label className="bld-lbl">Test Title</label>
              <input
                type="text"
                className="sp-input"
                value={blueprint.title}
                onChange={(e) => setBlueprint((p) => ({ ...p, title: e.target.value }))}
              />
            </div>
            <div>
              <label className="bld-lbl">Difficulty Filter (Peer Stats)</label>
              <select
                className="sp-input"
                value={blueprint.difficulty}
                onChange={(e) => setBlueprint((p) => ({ ...p, difficulty: e.target.value as QuizBlueprint["difficulty"] }))}
              >
                <option value="all">All Difficulties</option>
                <option value="hard">Hard (&lt;50% peers right)</option>
                <option value="medium">Moderate (45%–78%)</option>
                <option value="easy">Easy Scoring (70%+)</option>
              </select>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
              <div>
                <label className="bld-lbl">Mins (0=auto)</label>
                <input
                  type="number"
                  min={0}
                  max={300}
                  className="sp-input"
                  value={blueprint.durationMinutes}
                  onChange={(e) => setBlueprint((p) => ({ ...p, durationMinutes: Math.max(0, Number(e.target.value) || 0) }))}
                />
              </div>
              <div>
                <label className="bld-lbl">+Marks</label>
                <input
                  type="number"
                  step="0.25"
                  className="sp-input"
                  value={blueprint.correctScore}
                  onChange={(e) => setBlueprint((p) => ({ ...p, correctScore: Number(e.target.value) || 1 }))}
                />
              </div>
              <div>
                <label className="bld-lbl">−Neg</label>
                <input
                  type="number"
                  step="0.25"
                  className="sp-input"
                  value={blueprint.negativeScore}
                  onChange={(e) => setBlueprint((p) => ({ ...p, negativeScore: Math.max(0, Number(e.target.value) || 0) }))}
                />
              </div>
            </div>
          </div>

          {/* History & Behavior Switches */}
          <div className="bld-toggles">
            <label className="bld-chk">
              <input
                type="checkbox"
                checked={blueprint.excludeAttempted}
                onChange={(e) => setBlueprint((p) => ({ ...p, excludeAttempted: e.target.checked }))}
              />
              Exclude Already Attempted Qs
            </label>
            <label className="bld-chk">
              <input
                type="checkbox"
                checked={blueprint.onlyMistakes}
                onChange={(e) => setBlueprint((p) => ({ ...p, onlyMistakes: e.target.checked }))}
              />
              Only My Mistakes &amp; Time Sinks
            </label>
            <label className="bld-chk">
              <input
                type="checkbox"
                checked={blueprint.shuffle}
                onChange={(e) => setBlueprint((p) => ({ ...p, shuffle: e.target.checked }))}
              />
              Shuffle Questions
            </label>
          </div>

          {/* Exams Selector */}
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
              <label className="bld-lbl" style={{ marginBottom: 0 }}>
                Target Exams ({blueprint.exams.length === 0 ? "All Exams" : `${blueprint.exams.length} selected`})
              </label>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <input
                  type="text"
                  className="sp-input"
                  style={{ padding: "4px 9px", fontSize: 12, width: 160 }}
                  value={examSearch}
                  onChange={(e) => setExamSearch(e.target.value)}
                  placeholder="Filter exams..."
                />
                {blueprint.exams.length > 0 && (
                  <button
                    type="button"
                    className="sp-btn"
                    style={{ padding: "4px 9px", fontSize: 11.5 }}
                    onClick={() => setBlueprint((p) => ({ ...p, exams: [] }))}
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
            <div className="bld-chip-scroll">
              {filteredExams.map((ex) => {
                const active = blueprint.exams.includes(ex.id);
                return (
                  <button
                    key={ex.id}
                    type="button"
                    className={`bld-sel-chip ${active ? "on" : ""}`}
                    onClick={() => toggleExam(ex.id)}
                  >
                    {ex.label}
                    <small>{ex.freeTests}{facets?.isPaid && ex.paidTests > 0 ? `+${ex.paidTests}` : ""}</small>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Years Selector */}
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <label className="bld-lbl" style={{ marginBottom: 0 }}>
                Target Years ({blueprint.years.length === 0 ? "All Years" : blueprint.years.join(", ")})
              </label>
              {blueprint.years.length > 0 && (
                <button
                  type="button"
                  className="sp-btn"
                  style={{ padding: "3px 9px", fontSize: 11.5 }}
                  onClick={() => setBlueprint((p) => ({ ...p, years: [] }))}
                >
                  All Years
                </button>
              )}
            </div>
            <div className="bld-chip-wrap">
              {(facets?.years || ["2026", "2025", "2024", "2023", "2022", "2021", "2020", "2019", "2018", "2017", "2016"]).map((yr) => (
                <button
                  key={yr}
                  type="button"
                  className={`bld-sel-chip ${blueprint.years.includes(yr) ? "on" : ""}`}
                  onClick={() => toggleYear(yr)}
                >
                  {yr}
                </button>
              ))}
            </div>
          </div>

          {/* Sections Table */}
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <label className="bld-lbl" style={{ marginBottom: 0 }}>Sections &amp; Topics</label>
              <button type="button" className="sp-btn" style={{ padding: "5px 10px", fontSize: 12 }} onClick={addSection}>
                <Plus size={13} /> Add Section
              </button>
            </div>
            <datalist id="bldTopicList">
              {allTopicSuggestions.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
            <div className="bld-sec-list">
              {blueprint.sections.map((sec, idx) => (
                <div key={idx} className="bld-sec-row">
                  <input
                    type="text"
                    className="sp-input"
                    value={sec.name}
                    onChange={(e) => updateSection(idx, { name: e.target.value })}
                    placeholder="Section Name"
                  />
                  <select
                    className="sp-input"
                    value={sec.subject}
                    onChange={(e) => updateSection(idx, { subject: e.target.value })}
                  >
                    <option value="ALL">Any Subject</option>
                    {(facets?.subjects || ["Maths", "Reasoning", "English", "General Awareness", "Science", "Current Affairs", "Computer", "Hindi"]).map((sb) => (
                      <option key={sb} value={sb}>
                        {sb}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    list="bldTopicList"
                    className="sp-input"
                    value={sec.topics.join(", ")}
                    onChange={(e) =>
                      updateSection(idx, {
                        topics: e.target.value
                          .split(",")
                          .map((x) => x.trim())
                          .filter(Boolean),
                      })
                    }
                    placeholder="Topics (comma-separated, or blank = whole subject)"
                  />
                  <input
                    type="number"
                    min={1}
                    max={150}
                    className="sp-input"
                    value={sec.count}
                    onChange={(e) => updateSection(idx, { count: Math.max(1, Math.min(150, Number(e.target.value) || 25)) })}
                    title="Questions"
                  />
                  <button
                    type="button"
                    className="sp-btn"
                    style={{ padding: "8px 10px", color: "var(--rose)" }}
                    onClick={() => removeSection(idx)}
                    disabled={blueprint.sections.length <= 1}
                    title="Remove section"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Saved Blueprint Presets */}
      {presets.length > 0 && (
        <section className="sp-card">
          <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>Saved Custom Blueprints</h3>
          <div className="bld-preset-grid">
            {presets.map((pr) => (
              <div key={pr.id} className="bld-preset-card">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <b style={{ display: "block", fontSize: 13.5 }}>{pr.label}</b>
                  <small style={{ color: "var(--muted)", fontSize: 11.5 }}>
                    {pr.blueprint.sections.reduce((a, s) => a + s.count, 0)} Qs ·{" "}
                    {pr.blueprint.exams.length ? pr.blueprint.exams.join(", ").toUpperCase() : "All Exams"}
                  </small>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className="sp-btn sp-btn-primary"
                    style={{ padding: "5px 10px", fontSize: 12 }}
                    onClick={() => {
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
      <AiSettingsModal open={aiSettingsOpen} onClose={() => setAiSettingsOpen(false)} />
    </div>
  );
}

export default function BuilderPage() {
  return (
    <Suspense fallback={<div className="sp-container">Loading AI Mock Builder...</div>}>
      <AiBuilderInner />
    </Suspense>
  );
}
