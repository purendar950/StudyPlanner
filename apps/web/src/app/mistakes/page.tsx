"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Flame,
  Globe,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Target,
  TrendingUp,
  X,
} from "lucide-react";
import { apiJson } from "@/lib/api";
import { getLocalProfile } from "@/lib/supabase";
import type { AssembledQuiz, QuizQuestion, TestInterfaceMode, TestRunMode } from "@/lib/types";
import { MathText, pickImg, pickLang, pickQuestionHtml } from "@/components/MathText";
import { AiTutorModal } from "@/components/ai/AiTutorModal";
import { useAiShortLabel } from "@/components/ai/FreeAiProviderStrip";
import { SaveQuestionModal } from "@/components/SaveQuestionModal";

interface TopicMasteryRow {
  subject: string;
  topic: string;
  attempted: number;
  right: number;
  wrong: number;
  skipped: number;
  accuracy: number | null;
  avgTime: number;
  slowCount: number;
  activeMistakes: number;
  mastery: "critical" | "weak" | "improving" | "strong" | "untested";
}

interface SubjectSummary {
  subject: string;
  right: number;
  wrong: number;
  attempted: number;
  activeMistakes: number;
  accuracy: number;
}

interface MistakeEntry {
  quid: string;
  quizId: string;
  quizTitle: string;
  lid: string;
  subject: string;
  topic: string;
  wrongCount: number;
  myAns: string;
  correctAns: string;
  timeSec: number;
  isTimeSink: boolean;
  timeSinkOnly: boolean;
  resolved: boolean;
  lastAt: string;
}

interface MistakeOverviewResponse {
  ok: boolean;
  summary: {
    totalAttemptedQs: number;
    totalWrongEvents: number;
    activeMistakeCount: number;
    slowCount: number;
    resolvedCount: number;
    overallAccuracy: number;
    weakestTopic: TopicMasteryRow | null;
    strongestTopic: TopicMasteryRow | null;
  };
  subjects: SubjectSummary[];
  topics: TopicMasteryRow[];
  mistakes: MistakeEntry[];
}

const MASTERY_LABEL: Record<TopicMasteryRow["mastery"], string> = {
  critical: "Critical (<40%)",
  weak: "Weak (40–64%)",
  improving: "Improving (65–79%)",
  strong: "Strong (80%+)",
  untested: "Untested",
};

const PAGE_SIZE = 20;

function fmtSec(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${rem}s`;
}

function MistakesPageInner() {
  const router = useRouter();
  const aiShortLabel = useAiShortLabel();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [authNeeded, setAuthNeeded] = useState(false);
  const [data, setData] = useState<MistakeOverviewResponse | null>(null);
  const [questions, setQuestions] = useState<Record<string, QuizQuestion>>({});
  const [hydrating, setHydrating] = useState(false);

  const [mainTab, setMainTab] = useState<"notebook" | "heatmap">("notebook");
  const [notebookFilter, setNotebookFilter] = useState<"active" | "slow" | "resolved">("active");
  const [subjectFilter, setSubjectFilter] = useState("ALL");
  const [topicFilter, setTopicFilter] = useState("ALL");
  const [heatmapSort, setHeatmapSort] = useState<"weak" | "mistakes" | "az">("weak");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const [lang, setLang] = useState<"en" | "hi" | "bilingual">("en");
  const [blindMode, setBlindMode] = useState(false);
  const [blindPicks, setBlindPicks] = useState<Record<string, string>>({});
  const [drillIface, setDrillIface] = useState<TestInterfaceMode>("tcs");
  const [drillRunMode, setDrillRunMode] = useState<TestRunMode>("practice_notimer");
  const [launchingDrill, setLaunchingDrill] = useState(false);

  const [aiTarget, setAiTarget] = useState<{ q: QuizQuestion; num: number } | null>(null);
  const [saveTarget, setSaveTarget] = useState<QuizQuestion | null>(null);
  const [toast, setToast] = useState("");

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? "" : cur)), 2500);
  };

  const fetchOverview = useCallback(async (isRefresh = false) => {
    const prof = getLocalProfile();
    if (!prof?.id) {
      setAuthNeeded(true);
      setLoading(false);
      return;
    }
    setAuthNeeded(false);
    if (isRefresh) setRefreshing(true);
    try {
      const res = await apiJson<MistakeOverviewResponse>("/mistakes/overview");
      setData(res);
    } catch (e: unknown) {
      const st = (e as { status?: number })?.status;
      if (st === 401) setAuthNeeded(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchOverview(false);
    const onProf = () => fetchOverview(false);
    window.addEventListener("spProfileUpdated", onProf);
    return () => window.removeEventListener("spProfileUpdated", onProf);
  }, [fetchOverview]);

  const filteredTopics = useMemo(() => {
    if (!data) return [];
    const base = subjectFilter === "ALL" ? data.topics : data.topics.filter((t) => t.subject === subjectFilter);
    return base.slice().sort((a, b) => {
      if (heatmapSort === "mistakes") {
        return b.activeMistakes - a.activeMistakes || (a.accuracy ?? 999) - (b.accuracy ?? 999);
      }
      if (heatmapSort === "az") {
        return a.topic.localeCompare(b.topic);
      }
      return (a.accuracy ?? 999) - (b.accuracy ?? 999) || b.activeMistakes - a.activeMistakes;
    });
  }, [data, subjectFilter, heatmapSort]);

  const filteredMistakes = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.mistakes.filter((m) => {
      if (notebookFilter === "active" && (m.resolved || m.timeSinkOnly)) return false;
      if (notebookFilter === "slow" && (m.resolved || !m.isTimeSink)) return false;
      if (notebookFilter === "resolved" && !m.resolved) return false;
      if (subjectFilter !== "ALL" && m.subject !== subjectFilter) return false;
      if (topicFilter !== "ALL" && m.topic !== topicFilter) return false;
      if (q) {
        const qTitle = (m.quizTitle + " " + m.topic + " " + m.subject).toLowerCase();
        const hydrated = questions[m.quid]?.question?.en?.toLowerCase() || "";
        if (!qTitle.includes(q) && !hydrated.includes(q)) return false;
      }
      return true;
    });
  }, [data, notebookFilter, subjectFilter, topicFilter, search, questions]);

  const visibleMistakes = useMemo(
    () => filteredMistakes.slice(0, page * PAGE_SIZE),
    [filteredMistakes, page]
  );

  const hydrateList = useCallback(
    async (list: MistakeEntry[]): Promise<Record<string, QuizQuestion>> => {
      const missing = list.filter((m) => !questions[m.quid]);
      if (!missing.length) return questions;
      setHydrating(true);
      try {
        const merged = { ...questions };
        for (let i = 0; i < missing.length; i += 80) {
          const chunk = missing.slice(i, i + 80);
          const res = await apiJson<{ questions: Record<string, QuizQuestion> }>("/mistakes/questions", {
            method: "POST",
            body: JSON.stringify({
              items: chunk.map((m) => ({ quid: m.quid, quizId: m.quizId, lid: m.lid })),
            }),
          });
          Object.assign(merged, res.questions || {});
        }
        setQuestions(merged);
        return merged;
      } finally {
        setHydrating(false);
      }
    },
    [questions]
  );

  useEffect(() => {
    if (mainTab !== "notebook" || !visibleMistakes.length) return;
    const need = visibleMistakes.filter((m) => !questions[m.quid]);
    if (need.length > 0) {
      void hydrateList(need);
    }
  }, [mainTab, visibleMistakes, questions, hydrateList]);

  const launchCustomDrill = async (entries: MistakeEntry[], title: string) => {
    const slice = entries.slice(0, 50);
    if (!slice.length) {
      showToast("No questions match this drill");
      return;
    }
    setLaunchingDrill(true);
    try {
      const qMap = await hydrateList(slice);
      const secMap: Record<string, QuizQuestion[]> = {};
      slice.forEach((m, idx) => {
        const qObj = qMap[m.quid];
        if (!qObj) return;
        const sName = m.subject || "Mistakes";
        if (!secMap[sName]) secMap[sName] = [];
        secMap[sName].push({
          ...qObj,
          id: `mq_${idx + 1}`,
          quid: m.quid,
          subject: m.subject,
          topic: m.topic,
          correct_score: Number(qObj.correct_score ?? 2),
          negative_score: Number(qObj.negative_score ?? 0.5),
        });
      });
      const secOrder = Object.keys(secMap);
      if (!secOrder.length) {
        showToast("Could not load question bank items");
        return;
      }
      const totalQs = secOrder.reduce((s, n) => s + secMap[n].length, 0);
      const customQuiz: AssembledQuiz = {
        meta: {
          id: "saved-custom",
          title,
          attemptsKey: "mistakes",
          type: "free",
          duration_seconds: Math.max(5, Math.ceil(totalQs * 0.9)) * 60,
          section_order: secOrder,
          qualifying_sections: [],
          optional_subject: "",
        },
        sections: secMap,
      };
      sessionStorage.setItem("sp_saved_custom_quiz", JSON.stringify(customQuiz));
      router.push(`/test?id=saved-custom&run=${drillRunMode}&interface=${drillIface}`);
    } finally {
      setLaunchingDrill(false);
    }
  };

  const handleResolveToggle = async (m: MistakeEntry) => {
    const endpoint = m.resolved ? "/mistakes/unresolve" : "/mistakes/resolve";
    try {
      await apiJson(endpoint, {
        method: "POST",
        body: JSON.stringify({ quids: [m.quid] }),
      });
      setData((prev) => {
        if (!prev) return prev;
        const nextMistakes = prev.mistakes.map((x) =>
          x.quid === m.quid ? { ...x, resolved: !m.resolved } : x
        );
        const nextActive = nextMistakes.filter((x) => !x.resolved && !x.timeSinkOnly).length;
        const nextResolved = nextMistakes.filter((x) => x.resolved).length;
        const nextSlow = nextMistakes.filter((x) => !x.resolved && x.isTimeSink).length;
        return {
          ...prev,
          summary: {
            ...prev.summary,
            activeMistakeCount: nextActive,
            resolvedCount: nextResolved,
            slowCount: nextSlow,
          },
          mistakes: nextMistakes,
        };
      });
      showToast(m.resolved ? "Moved back to Active Mistakes" : "Marked resolved — removed from active queue");
    } catch {
      showToast("Failed to update status");
    }
  };

  const availableTopicsForSub = useMemo(() => {
    if (!data) return [];
    const base = subjectFilter === "ALL" ? data.topics : data.topics.filter((t) => t.subject === subjectFilter);
    return base.filter((t) => t.activeMistakes > 0 || t.slowCount > 0).map((t) => t.topic);
  }, [data, subjectFilter]);

  if (loading) {
    return (
      <div className="sp-container">
        <div className="sp-card" style={{ padding: 28, textAlign: "center" }}>
          Analyzing your attempts &amp; building Topic Mastery Heatmap...
        </div>
      </div>
    );
  }

  if (authNeeded) {
    return (
      <div className="sp-container">
        <div className="sp-card" style={{ maxWidth: 460, margin: "40px auto", textAlign: "center", display: "grid", gap: 12 }}>
          <Flame size={36} style={{ margin: "0 auto", color: "var(--amber)" }} />
          <h2 style={{ margin: 0 }}>Login Required</h2>
          <p style={{ margin: 0, color: "var(--muted)", fontSize: 13.5 }}>
            Sign in to view your Auto Mistake Notebook and Topic Mastery Heatmap across all attempted mocks.
          </p>
          <button type="button" className="sp-btn sp-btn-primary" onClick={() => window.dispatchEvent(new Event("spOpenAuth"))}>
            Login / Sign Up
          </button>
        </div>
      </div>
    );
  }

  const sum = data?.summary;

  return (
    <div className="sp-container mst-wrap">
      {/* Header */}
      <div className="mst-hdr">
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Link href="/" className="att-back" aria-label="Back to Home">
            <ArrowLeft size={18} />
          </Link>
          <div>
            <h1 className="att-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Flame size={20} color="#f59e0b" /> Auto Mistake Notebook
            </h1>
            <div className="att-sub">
              Topic Mastery Heatmap &amp; smart error drills mined automatically from your mocks
            </div>
          </div>
        </div>
        <button type="button" className="sp-btn" disabled={refreshing} onClick={() => fetchOverview(true)}>
          <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} />
          {refreshing ? "Refreshing..." : "Refresh Analysis"}
        </button>
      </div>

      {/* Top KPI Cards */}
      {sum && (
        <div className="mst-kpi-grid">
          <div className="sp-card mst-kpi">
            <span className="mst-kpi-lbl">Active Mistakes</span>
            <strong style={{ color: "var(--rose)" }}>{sum.activeMistakeCount}</strong>
            <small>{sum.totalWrongEvents} wrong events</small>
          </div>
          <div className="sp-card mst-kpi">
            <span className="mst-kpi-lbl">Time Sinks (≥45s)</span>
            <strong style={{ color: "var(--amber)" }}>{sum.slowCount}</strong>
            <small>Questions costing extra time</small>
          </div>
          <div className="sp-card mst-kpi">
            <span className="mst-kpi-lbl">Overall Accuracy</span>
            <strong style={{ color: "var(--primary)" }}>{sum.overallAccuracy}%</strong>
            <small>{sum.totalAttemptedQs} Qs attempted</small>
          </div>
          <div className="sp-card mst-kpi">
            <span className="mst-kpi-lbl">Mastered / Resolved</span>
            <strong style={{ color: "var(--emerald)" }}>{sum.resolvedCount}</strong>
            <small>Cleared by you or re-drill</small>
          </div>
        </div>
      )}

      {/* Weakest Topic Spotlight & Quick Drill Strip */}
      {sum?.weakestTopic && (
        <div className="sp-card mst-spotlight">
          <div style={{ display: "flex", alignItems: "center", gap: 12, flex: 1, minWidth: 220 }}>
            <div className="mst-spot-ico">
              <AlertTriangle size={20} />
            </div>
            <div>
              <div style={{ fontSize: 11.5, fontWeight: 800, color: "var(--amber)", letterSpacing: "0.5px", textTransform: "uppercase" }}>
                Weakest Topic Priority
              </div>
              <div style={{ fontSize: 15, fontWeight: 800 }}>
                {sum.weakestTopic.subject} · {sum.weakestTopic.topic}
              </div>
              <div style={{ fontSize: 12.5, color: "var(--muted)" }}>
                {sum.weakestTopic.accuracy ?? 0}% accuracy ({sum.weakestTopic.right}/{sum.weakestTopic.attempted} right) · Avg {fmtSec(sum.weakestTopic.avgTime)}/Q · {sum.weakestTopic.activeMistakes} active mistakes
              </div>
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <select
              className="att-sort-sel"
              value={drillRunMode}
              onChange={(e) => setDrillRunMode(e.target.value as TestRunMode)}
              aria-label="Drill mode"
            >
              <option value="practice_notimer">Practice (Untimed)</option>
              <option value="practice">Practice (Timed)</option>
              <option value="cbt">CBT Test Mode</option>
            </select>
            <select
              className="att-sort-sel"
              value={drillIface}
              onChange={(e) => setDrillIface(e.target.value as TestInterfaceMode)}
              aria-label="Drill engine"
            >
              <option value="tcs">TCS Engine</option>
              <option value="ediquity">EDIQUITY Engine</option>
            </select>
            <button
              type="button"
              className="sp-btn sp-btn-primary"
              disabled={launchingDrill}
              onClick={() => {
                const targetTopic = sum.weakestTopic?.topic;
                const list = (data?.mistakes || []).filter((m) => !m.resolved && m.topic === targetTopic);
                void launchCustomDrill(
                  list.length ? list : (data?.mistakes || []).filter((m) => !m.resolved),
                  `Weak Topic Drill · ${targetTopic || "Mistakes"}`
                );
              }}
            >
              <Play size={14} fill="currentColor" />
              {launchingDrill ? "Preparing..." : "Practice Weakest Topic"}
            </button>
          </div>
        </div>
      )}

      {/* Main Switch: Notebook vs Topic Heatmap */}
      <div className="mst-tabs-bar">
        <button
          type="button"
          className={`att-chip ${mainTab === "notebook" ? "is-on" : ""}`}
          onClick={() => setMainTab("notebook")}
        >
          <Flame size={13} /> Mistake Notebook <span>{sum?.activeMistakeCount || 0}</span>
        </button>
        <button
          type="button"
          className={`att-chip ${mainTab === "heatmap" ? "is-on" : ""}`}
          onClick={() => setMainTab("heatmap")}
        >
          <TrendingUp size={13} /> Topic Mastery Heatmap <span>{data?.topics.length || 0}</span>
        </button>
      </div>

      {/* Subject Filter Chips */}
      {data && data.subjects.length > 0 && (
        <div className="att-chips-row" style={{ marginBottom: 12 }}>
          <button
            type="button"
            className={`att-chip ${subjectFilter === "ALL" ? "is-on" : ""}`}
            onClick={() => {
              setSubjectFilter("ALL");
              setTopicFilter("ALL");
              setPage(1);
            }}
          >
            All Subjects <span>{data.topics.length}</span>
          </button>
          {data.subjects.map((s) => (
            <button
              key={s.subject}
              type="button"
              className={`att-chip ${subjectFilter === s.subject ? "is-on" : ""}`}
              onClick={() => {
                setSubjectFilter(s.subject);
                setTopicFilter("ALL");
                setPage(1);
              }}
            >
              {s.subject} ({s.accuracy}%) <span>{s.activeMistakes}</span>
            </button>
          ))}
        </div>
      )}

      {!data || data.summary.totalAttemptedQs === 0 ? (
        <div className="sp-card" style={{ textAlign: "center", padding: 36, display: "grid", gap: 10 }}>
          <Target size={34} style={{ margin: "0 auto", color: "var(--muted)" }} />
          <h3 style={{ margin: 0 }}>No Test Mistakes Analyzed Yet</h3>
          <p style={{ margin: 0, color: "var(--muted)", fontSize: 13.5 }}>
            Attempt or pause any mock test — wrong answers and time-sinks will automatically appear here grouped by topic.
          </p>
          <div>
            <Link href="/exams?b=ssc" className="sp-btn sp-btn-primary">Browse Exams</Link>
          </div>
        </div>
      ) : mainTab === "heatmap" ? (
        /* TOPIC MASTERY HEATMAP */
        <div style={{ display: "grid", gap: 14 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
            <div className="mst-legend">
              <span className="mst-dot critical">Critical &lt;40%</span>
              <span className="mst-dot weak">Weak 40–64%</span>
              <span className="mst-dot improving">Improving 65–79%</span>
              <span className="mst-dot strong">Strong 80%+</span>
            </div>
            <select
              className="att-sort-sel"
              value={heatmapSort}
              onChange={(e) => setHeatmapSort(e.target.value as "weak" | "mistakes" | "az")}
            >
              <option value="weak">Sort: Weakest Accuracy First</option>
              <option value="mistakes">Sort: Most Active Mistakes</option>
              <option value="az">Sort: Topic A–Z</option>
            </select>
          </div>

          <div className="mst-heat-grid">
            {filteredTopics.map((t) => {
              const accTxt = t.accuracy !== null ? `${t.accuracy}%` : "—";
              return (
                <div key={`${t.subject}::${t.topic}`} className={`mst-heat-cell is-${t.mastery}`}>
                  <div className="mst-hc-top">
                    <span className="mst-hc-sub">{t.subject}</span>
                    <span className="mst-hc-lvl">{MASTERY_LABEL[t.mastery]}</span>
                  </div>
                  <div className="mst-hc-title">{t.topic}</div>
                  <div className="mst-hc-bar">
                    <div className="mst-hc-fill" style={{ width: `${Math.max(4, t.accuracy ?? 0)}%` }} />
                  </div>
                  <div className="mst-hc-stats">
                    <b>{accTxt} accuracy</b>
                    <span>{t.right}/{t.attempted} right · Avg {fmtSec(t.avgTime)}</span>
                  </div>
                  <div className="mst-hc-foot">
                    <span>{t.activeMistakes} mistakes · {t.slowCount} slow</span>
                    {t.activeMistakes > 0 && (
                      <button
                        type="button"
                        className="mst-hc-btn"
                        onClick={() => {
                          setSubjectFilter(t.subject);
                          setTopicFilter(t.topic);
                          setNotebookFilter("active");
                          setMainTab("notebook");
                          setPage(1);
                        }}
                      >
                        Review ({t.activeMistakes}) →
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        /* AUTO MISTAKE NOTEBOOK */
        <div style={{ display: "grid", gap: 12 }}>
          {/* Toolbar */}
          <div className="mst-nb-bar">
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <button
                type="button"
                className={`att-chip ${notebookFilter === "active" ? "is-on" : ""}`}
                onClick={() => { setNotebookFilter("active"); setPage(1); }}
              >
                Active Mistakes <span>{sum?.activeMistakeCount || 0}</span>
              </button>
              <button
                type="button"
                className={`att-chip ${notebookFilter === "slow" ? "is-on" : ""}`}
                onClick={() => { setNotebookFilter("slow"); setPage(1); }}
              >
                <Clock size={12} /> Time Sinks (≥45s) <span>{sum?.slowCount || 0}</span>
              </button>
              <button
                type="button"
                className={`att-chip ${notebookFilter === "resolved" ? "is-on" : ""}`}
                onClick={() => { setNotebookFilter("resolved"); setPage(1); }}
              >
                <CheckCircle2 size={12} /> Resolved <span>{sum?.resolvedCount || 0}</span>
              </button>
            </div>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <button
                type="button"
                className={`att-chip ${blindMode ? "is-on" : ""}`}
                onClick={() => setBlindMode((v) => !v)}
                title="Hide red/green highlights to re-solve blindly"
              >
                {blindMode ? <EyeOff size={12} /> : <Eye size={12} />}
                Blind Re-solve: {blindMode ? "ON" : "OFF"}
              </button>
              <select
                className="att-sort-sel"
                value={lang}
                onChange={(e) => setLang(e.target.value as "en" | "hi" | "bilingual")}
                aria-label="Language"
              >
                <option value="en">English</option>
                <option value="hi">हिन्दी</option>
                <option value="bilingual">EN+HI</option>
              </select>
              {filteredMistakes.length > 0 && (
                <button
                  type="button"
                  className="sp-btn sp-btn-primary"
                  style={{ padding: "6px 12px", fontSize: 12.5 }}
                  disabled={launchingDrill}
                  onClick={() =>
                    void launchCustomDrill(
                      filteredMistakes,
                      topicFilter !== "ALL" ? `Mistakes · ${topicFilter}` : `Mistake Drill (${Math.min(50, filteredMistakes.length)} Qs)`
                    )
                  }
                >
                  <Play size={13} fill="currentColor" />
                  {launchingDrill ? "Loading..." : `Drill Filtered (${Math.min(50, filteredMistakes.length)})`}
                </button>
              )}
            </div>
          </div>

          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            <div className="mmh-search-box" style={{ flex: 1, minWidth: 220, marginBottom: 0 }}>
              <Search size={15} className="mmh-search-ico" />
              <input
                type="text"
                className="mmh-search-input"
                placeholder="Search mistakes by question, topic, or exam..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && (
                <button type="button" className="mmh-search-clr" onClick={() => setSearch("")}>
                  <X size={14} />
                </button>
              )}
            </div>

            {availableTopicsForSub.length > 0 && (
              <select
                className="att-sort-sel"
                value={topicFilter}
                onChange={(e) => { setTopicFilter(e.target.value); setPage(1); }}
              >
                <option value="ALL">All Topics ({availableTopicsForSub.length})</option>
                {availableTopicsForSub.map((tp) => (
                  <option key={tp} value={tp}>{tp}</option>
                ))}
              </select>
            )}
          </div>

          {filteredMistakes.length === 0 ? (
            <div className="sp-card" style={{ textAlign: "center", padding: 32, display: "grid", gap: 8 }}>
              <CheckCircle2 size={32} style={{ margin: "0 auto", color: "var(--emerald)" }} />
              <h3 style={{ margin: 0 }}>No mistakes match this filter!</h3>
              <p style={{ margin: 0, color: "var(--muted)", fontSize: 13 }}>
                Switch tabs or clear your topic/search filters to see other entries.
              </p>
            </div>
          ) : (
            <div style={{ display: "grid", gap: 12 }}>
              {visibleMistakes.map((m, idx) => {
                const qObj = questions[m.quid];
                const parsedQ = qObj ? pickQuestionHtml(qObj.question, lang) : { html: "", tag: "" };
                const blindPick = blindPicks[m.quid];
                const revealSol = !blindMode || Boolean(blindPick);

                return (
                  <article key={m.quid} className="sp-card mst-q-card">
                    <div className="mst-q-head">
                      <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                        <b>Q{idx + 1}</b>
                        <span className="qtopic-pill">{m.subject} · {m.topic}</span>
                        {m.wrongCount > 0 && (
                          <span className="mst-badge-err">Wrong ×{m.wrongCount}</span>
                        )}
                        {m.isTimeSink && (
                          <span className="mst-badge-slow">
                            <Clock size={11} /> {fmtSec(m.timeSec)}
                          </span>
                        )}
                        {m.resolved && (
                          <span className="mst-badge-ok">✓ Resolved</span>
                        )}
                      </div>
                      <span style={{ fontSize: 11.5, color: "var(--muted)" }}>{m.quizTitle}</span>
                    </div>

                    {!qObj ? (
                      <div style={{ padding: "14px 0", fontSize: 13, color: "var(--muted)" }}>
                        {hydrating ? "Loading question from Backblaze B2..." : "Question details unavailable."}
                      </div>
                    ) : (
                      <>
                        <div style={{ fontSize: 14.5, lineHeight: 1.58 }}>
                          <MathText html={parsedQ.html} />
                          {parsedQ.tag && <div className="qsrc-tag">{parsedQ.tag}</div>}
                          {pickImg(qObj.question_image, lang) && (
                            <img src={pickImg(qObj.question_image, lang)} alt="Question" className="sp-q-img" loading="lazy" />
                          )}
                        </div>

                        <div className="cbt-opts" style={{ border: "1px solid var(--border)", borderRadius: 10, overflow: "hidden" }}>
                          {(["1", "2", "3", "4"] as const).map((opt) => {
                            const optData = qObj[`option_${opt}` as keyof QuizQuestion] as { en: string; hi: string };
                            const optImg = qObj[`option_image_${opt}` as keyof QuizQuestion] as string | undefined;
                            const isCorrect = revealSol && String(qObj.answer) === opt;
                            const pickedNow = blindMode ? blindPick === opt : m.myAns === opt;
                            const isWrong = revealSol && pickedNow && !isCorrect;
                            const cls = ["cbt-opt", isCorrect ? "correct" : isWrong ? "wrong" : ""].filter(Boolean).join(" ");
                            return (
                              <button
                                key={opt}
                                type="button"
                                className={cls}
                                disabled={!blindMode || Boolean(blindPick)}
                                onClick={() => setBlindPicks((prev) => ({ ...prev, [m.quid]: opt }))}
                              >
                                <span className="radio" />
                                <span style={{ flex: 1 }}>
                                  <MathText html={pickLang(optData, lang)} />
                                  {optImg && <img src={optImg} alt={`Option ${opt}`} className="sp-opt-img" loading="lazy" />}
                                </span>
                                {revealSol && pickedNow && (
                                  <span style={{ fontSize: 11, fontWeight: 700, opacity: 0.85 }}>
                                    {blindMode ? "Your pick" : "Previous pick"}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>

                        {revealSol && (
                          <div className="sol-box" style={{ borderRadius: 10, border: "1px solid var(--border)" }}>
                            <div className="sol-exp-head">
                              <span className="sol-exp-title">💡 Explanation:</span>
                              <span style={{ fontSize: 12, color: "var(--emerald)", fontWeight: 700 }}>
                                Correct: Option {qObj.answer}
                              </span>
                              <button type="button" className="btn-sol-ai-mini" onClick={() => setAiTarget({ q: qObj, num: idx + 1 })}>
                                <Sparkles size={12} /> Ask AI · {aiShortLabel}
                              </button>
                            </div>
                            <div className="sol-exp-body">
                              <MathText html={pickLang(qObj.solution_text, lang) || `Correct answer is option ${qObj.answer}.`} />
                            </div>
                            {pickImg(qObj.solution_image, lang) && (
                              <img src={pickImg(qObj.solution_image, lang)} alt="Solution" className="sol-img" loading="lazy" />
                            )}
                          </div>
                        )}

                        <div className="mst-q-foot">
                          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                            <button type="button" className="att-foot-btn" onClick={() => setSaveTarget(qObj)}>
                              <Bookmark size={12} /> Save to Library
                            </button>
                            <button type="button" className="att-foot-btn" onClick={() => setAiTarget({ q: qObj, num: idx + 1 })}>
                              <Sparkles size={12} /> AI Tutor
                            </button>
                            {blindMode && blindPick && (
                              <button
                                type="button"
                                className="att-foot-btn"
                                onClick={() =>
                                  setBlindPicks((prev) => {
                                    const n = { ...prev };
                                    delete n[m.quid];
                                    return n;
                                  })
                                }
                              >
                                <RotateCcw size={12} /> Retry
                              </button>
                            )}
                          </div>
                          <button
                            type="button"
                            className={`att-foot-btn ${m.resolved ? "is-done" : ""}`}
                            onClick={() => handleResolveToggle(m)}
                          >
                            <Check size={13} /> {m.resolved ? "Resolved (Undo)" : "Mark Resolved"}
                          </button>
                        </div>
                      </>
                    )}
                  </article>
                );
              })}

              {visibleMistakes.length < filteredMistakes.length && (
                <button
                  type="button"
                  className="sp-btn"
                  style={{ justifySelf: "center" }}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Load More ({filteredMistakes.length - visibleMistakes.length} remaining)
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {aiTarget && (
        <AiTutorModal
          open={true}
          onClose={() => setAiTarget(null)}
          question={aiTarget.q}
          qNum={aiTarget.num}
          showCheck={true}
          mode="practice"
          lang={lang}
        />
      )}

      <SaveQuestionModal
        open={!!saveTarget}
        onClose={() => setSaveTarget(null)}
        question={saveTarget}
        fallbackSubject={saveTarget?.subject || "General"}
        onSaved={(quid, sub, top) => showToast(`Saved to ${sub} • ${top}`)}
      />

      {toast && <div className="mmh-toast">{toast}</div>}
    </div>
  );
}

export default function MistakesPage() {
  return (
    <Suspense fallback={<div className="sp-container">Loading Mistake Notebook...</div>}>
      <MistakesPageInner />
    </Suspense>
  );
}
