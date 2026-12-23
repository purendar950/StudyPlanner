"use client";

import { useMemo, useState } from "react";
import { ChevronRight, Play, Sparkles, Trophy, X } from "lucide-react";
import type {
  QuizQuestion,
  SolutionPaletteGroup,
  SolutionPaletteScope,
  StoredResultRecord,
} from "@/lib/types";
import {
  buildTestAnalysis,
  fmtSecCompact,
  INSIGHT_CATEGORIES,
  type AnalyzedQuestion,
  type AnalyzedTopic,
  type InsightCatKey,
  type TopicTier,
} from "@/lib/analysis";
import { AiTestReportModal } from "@/components/ai/AiTestReportModal";
import { useAiShortLabel } from "@/components/ai/FreeAiProviderStrip";

function fmtTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`
    : `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

const LETTERS = "ABCDE";

function insightReason(cat: InsightCatKey, q: AnalyzedQuestion): string {
  if (cat === "easy") return `${q.pc ?? 0}% got it right`;
  if (cat === "hard") return `Only ${q.pc ?? 0}% correct`;
  if (cat === "skip") return `${q.ps ?? 0}% skipped it`;
  if (cat === "trap") {
    const trapLet = LETTERS[Math.max(0, q.trapOpt - 1)] || String(q.trapOpt);
    const ansLet = LETTERS[Math.max(0, q.ans - 1)] || String(q.ans);
    return `${q.trapPct}% chose ${trapLet} · answer ${ansLet}`;
  }
  if (cat === "slow") {
    return q.avg != null
      ? `Avg ${fmtSecCompact(q.avg)} · You ${q.st === "skip" && !q.t ? "—" : fmtSecCompact(q.t)}`
      : `Your time ${fmtSecCompact(q.t)}`;
  }
  return q.avg != null ? `${fmtSecCompact(q.t)} vs avg ${fmtSecCompact(q.avg)}` : `Spent ${fmtSecCompact(q.t)}`;
}

function myStatusText(q: AnalyzedQuestion): string {
  if (q.st === "skip") return "Skipped";
  const myLet = LETTERS[Math.max(0, Number(q.my || 1) - 1)] || q.my;
  return q.st === "right" ? `You: ${myLet} ✓` : `You: ${myLet} ✗`;
}

function DonutRing({
  pct,
  color,
  val,
  label,
  sub,
}: {
  pct: number;
  color: string;
  val: string;
  label: string;
  sub: string;
}) {
  const clamped = Math.max(0, Math.min(100, pct));
  const r = 42;
  const c = 2 * Math.PI * r;
  const offset = c - (clamped / 100) * c;
  return (
    <div className="res-ring-card">
      <div className="res-ring-box">
        <svg className="res-ring-svg" viewBox="0 0 100 100">
          <circle cx="50" cy="50" r={r} fill="none" stroke="var(--res-track)" strokeWidth="8" />
          <circle
            cx="50"
            cy="50"
            r={r}
            fill="none"
            stroke={color}
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={offset}
            transform="rotate(-90 50 50)"
          />
        </svg>
        <div className="res-ring-center">
          <span className="res-ring-val">{val}</span>
          <span className="res-ring-lbl">{label}</span>
        </div>
      </div>
      <div className="res-ring-sub">{sub}</div>
    </div>
  );
}

export interface AttemptListEntry {
  atNo: number;
  score: number;
  timeTaken: number;
  createdAt: string;
}

export function ResultDashboard({
  quizTitle,
  totalDurationSec,
  sectionNames,
  sections,
  answers,
  qTime,
  record,
  attemptList,
  onSelectAttempt,
  onBack,
  onViewSolutions,
  onOpenScopedSolution,
  onLaunchMiniDrill,
  onReattempt,
  onRetryWrong,
}: {
  quizTitle: string;
  totalDurationSec: number;
  sectionNames: string[];
  sections: Record<string, QuizQuestion[]>;
  answers: Record<string, string>;
  qTime: Record<string, number>;
  record: StoredResultRecord;
  attemptList: AttemptListEntry[];
  onSelectAttempt: (atNo: number) => void;
  onBack: () => void;
  onViewSolutions: (filter?: "all" | "right" | "wrong" | "skip") => void;
  onOpenScopedSolution?: (
    scope: SolutionPaletteScope,
    targetSection: string,
    targetQIdx: number,
    startPractice?: boolean
  ) => void;
  onLaunchMiniDrill?: (title: string, qs: QuizQuestion[], attemptsKey?: string) => void;
  onReattempt: () => void;
  onRetryWrong: () => void;
}) {
  const { payload, rankData, toppersList } = record;
  const [cutoffOverride, setCutoffOverride] = useState<number | null>(null);
  const [cutoffEditing, setCutoffEditing] = useState(false);
  const [cutoffInput, setCutoffInput] = useState("");
  const [cmpScope, setCmpScope] = useState<string>("overall");

  // Detailed Analysis Drawer / View state
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const [analysisTab, setAnalysisTab] = useState<"topics" | "questions">("topics");
  const [topicTierFilter, setTopicTierFilter] = useState<"all" | TopicTier>("all");
  const [insightCat, setInsightCat] = useState<InsightCatKey>("easy");
  const [analysisSec, setAnalysisSec] = useState<string>("all");
  const [openTopicKey, setOpenTopicKey] = useState<string | null>(null);

  const [aiDiagOpen, setAiDiagOpen] = useState(false);
  const aiShortLabel = useAiShortLabel();

  // Overall analysis for main dashboard cards
  const overallAnalysis = useMemo(
    () =>
      buildTestAnalysis({
        sectionNames,
        sections,
        answers,
        qTime,
        questionStats: record.questionStats,
        rankData,
        score: payload.score,
        maxScore: payload.total,
        correct: payload.correct,
        wrong: payload.wrong,
        secFilter: "all",
      }),
    [sectionNames, sections, answers, qTime, record.questionStats, rankData, payload]
  );

  // Scoped analysis inside the Detailed Analysis Screen (respects section dropdown)
  const detailAnalysis = useMemo(
    () =>
      analysisSec === "all"
        ? overallAnalysis
        : buildTestAnalysis({
            sectionNames,
            sections,
            answers,
            qTime,
            questionStats: record.questionStats,
            rankData,
            score: payload.score,
            maxScore: payload.total,
            correct: payload.correct,
            wrong: payload.wrong,
            secFilter: analysisSec,
          }),
    [analysisSec, overallAnalysis, sectionNames, sections, answers, qTime, record.questionStats, rankData, payload]
  );

  const basicStats = useMemo(() => {
    const total = overallAnalysis.qs.length;
    const att = payload.correct + payload.wrong;
    const skip = Math.max(0, total - att);
    const acc = att ? +((payload.correct / att) * 100).toFixed(1) : 0;
    const timedCount = overallAnalysis.qs.filter((q) => q.t > 0).length;
    const avgPace = timedCount > 0 ? +(payload.timeTaken / timedCount).toFixed(1) : 0;
    const negLost = +overallAnalysis.qs
      .filter((q) => q.st === "wrong")
      .reduce((a, q) => a + q.neg, 0)
      .toFixed(2);
    const wrongOrSkipQs = overallAnalysis.qs.filter((q) => q.st !== "right").map((q) => q.q);
    return { total, att, skip, acc, timedCount, avgPace, negLost, wrongOrSkipQs };
  }, [overallAnalysis, payload]);

  const cutoff = cutoffOverride ?? +(payload.total * 0.65).toFixed(1);
  const passedCut = payload.score >= cutoff;
  const diffCut = +(payload.score - cutoff).toFixed(2);
  const scorePct = payload.total > 0 ? Math.max(0, Math.round((payload.score / payload.total) * 100)) : 0;
  const attPct = basicStats.total > 0 ? Math.round((basicStats.att / basicStats.total) * 100) : 0;
  const timePct = totalDurationSec > 0 ? Math.min(100, Math.round((payload.timeTaken / totalDurationSec) * 100)) : 0;
  const pacePct = basicStats.avgPace > 0 ? Math.min(100, Math.round((Math.min(60, basicStats.avgPace) / 60) * 100)) : 0;

  const topicCounts = useMemo(() => {
    const c = { all: overallAnalysis.topics.length, weak: 0, moderate: 0, strong: 0 };
    for (const t of overallAnalysis.topics) c[t.status]++;
    return c;
  }, [overallAnalysis.topics]);

  const detailTopicCounts = useMemo(() => {
    const c = { all: detailAnalysis.topics.length, weak: 0, moderate: 0, strong: 0 };
    for (const t of detailAnalysis.topics) c[t.status]++;
    return c;
  }, [detailAnalysis.topics]);

  const focusFirstTopics = useMemo(
    () => overallAnalysis.topics.filter((t) => t.status === "weak" || t.status === "moderate").slice(0, 3),
    [overallAnalysis.topics]
  );

  // Scoped Solution Mode Launchers
  const openTopicInSolution = (topic: AnalyzedTopic, startQ?: AnalyzedQuestion, retry = false) => {
    if (!onOpenScopedSolution) {
      onViewSolutions("all");
      return;
    }
    const groups: SolutionPaletteGroup[] = detailAnalysis.topics.map((t) => ({
      key: t.key,
      name: t.topic,
      status: t.status,
      sub: `${t.r}/${t.n}`,
      items: t.qs.map((q) => ({ id: q.id, qNo: q.no, sName: q.sName, qIdxInSec: q.qIdxInSec })),
    }));
    const first = startQ || topic.qs[0];
    if (!first) return;
    setAnalysisOpen(false);
    onOpenScopedSolution(
      {
        title: `Topic Analysis${analysisSec === "all" ? "" : ` · ${analysisSec}`}`,
        kind: "topics",
        groups,
      },
      first.sName,
      first.qIdxInSec,
      retry
    );
  };

  const openInsightInSolution = (cat: InsightCatKey, startQ: AnalyzedQuestion) => {
    if (!onOpenScopedSolution) {
      onViewSolutions(cat === "skip" ? "skip" : "wrong");
      return;
    }
    const groups: SolutionPaletteGroup[] = INSIGHT_CATEGORIES.map((meta) => ({
      key: meta.key,
      name: meta.title,
      status: null,
      sub: `${detailAnalysis.lists[meta.key].length} Qs`,
      items: detailAnalysis.lists[meta.key].map((q) => ({
        id: q.id,
        qNo: q.no,
        sName: q.sName,
        qIdxInSec: q.qIdxInSec,
      })),
    })).filter((g) => g.items.length > 0);
    setAnalysisOpen(false);
    onOpenScopedSolution(
      {
        title: `Question Analysis${analysisSec === "all" ? "" : ` · ${analysisSec}`}`,
        kind: "questions",
        groups,
      },
      startQ.sName,
      startQ.qIdxInSec,
      false
    );
  };

  const openQuadrantInSolution = (title: string, items: AnalyzedQuestion[]) => {
    if (!items.length) return;
    if (!onOpenScopedSolution) {
      onViewSolutions("all");
      return;
    }
    const first = items[0];
    onOpenScopedSolution(
      {
        title: `Speed × Accuracy: ${title}`,
        kind: "questions",
        groups: [
          {
            key: title.toLowerCase().replace(/\s+/g, "_"),
            name: title,
            status: null,
            sub: `${items.length} Qs`,
            items: items.map((q) => ({
              id: q.id,
              qNo: q.no,
              sName: q.sName,
              qIdxInSec: q.qIdxInSec,
            })),
          },
        ],
      },
      first.sName,
      first.qIdxInSec,
      false
    );
  };

  // Topper & Average comparison metrics
  const activeSecName = cmpScope.startsWith("sec:") ? cmpScope.slice(4) : null;
  const activeSecStat = activeSecName ? payload.sections[activeSecName] : null;
  const cmpUserScore = activeSecStat ? activeSecStat.score : payload.score;
  const cmpMaxScore = activeSecStat ? activeSecStat.total : payload.total;
  const cmpUserAcc = activeSecStat
    ? activeSecStat.correct + activeSecStat.wrong > 0
      ? +((activeSecStat.correct / (activeSecStat.correct + activeSecStat.wrong)) * 100).toFixed(1)
      : 0
    : basicStats.acc;
  const cmpUserTime = activeSecStat ? activeSecStat.timeTaken : payload.timeTaken;
  const cmpCutScore = +(cmpMaxScore * (cutoff / Math.max(1, payload.total))).toFixed(2);

  const topperOne = toppersList[0] || null;
  const topperSec = activeSecName && topperOne?.sections ? topperOne.sections[activeSecName] : null;
  const cmpTopScore = activeSecName
    ? typeof topperSec?.score === "number"
      ? topperSec.score
      : +(cmpMaxScore * 0.9).toFixed(2)
    : typeof topperOne?.score === "number"
    ? topperOne.score
    : rankData.topperScore ?? +(cmpMaxScore * 0.9).toFixed(2);
  const cmpTopAcc = (() => {
    if (activeSecName && topperSec) {
      const c = Number(topperSec.correct || 0);
      const w = Number(topperSec.wrong || 0);
      return c + w > 0 ? +((c / (c + w)) * 100).toFixed(1) : 90;
    }
    if (topperOne) {
      const attT = Number(topperOne.correct || 0) + Number(topperOne.wrong || 0);
      return attT > 0 ? +((Number(topperOne.correct || 0) / attT) * 100).toFixed(1) : 90;
    }
    return 90;
  })();
  const cmpTopTime = activeSecName ? Number(topperSec?.timeTaken || 0) : Number(topperOne?.timeTaken || 0);
  const cmpAvgScore = activeSecName
    ? +(cmpMaxScore * ((rankData.avgScore ?? payload.score) / Math.max(1, payload.total))).toFixed(2)
    : rankData.avgScore ?? payload.score;
  const cmpAvgAcc = rankData.avgAcc ?? basicStats.acc;
  const cmpAvgTime = rankData.avgTime ?? payload.timeTaken;
  const maxTimeCmp = Math.max(1, cmpUserTime, cmpTopTime, cmpAvgTime);
  const gapToTopper = +(cmpTopScore - cmpUserScore).toFixed(2);
  const maxBucketCount = Math.max(1, ...(rankData.buckets || []).map((b) => b.count));

  const openDetailedAnalysis = (
    tab: "topics" | "questions",
    opts?: { tier?: "all" | TopicTier; cat?: InsightCatKey; topicKey?: string | null }
  ) => {
    setAnalysisTab(tab);
    if (opts?.tier) setTopicTierFilter(opts.tier);
    if (opts?.cat) setInsightCat(opts.cat);
    if (opts?.topicKey !== undefined) setOpenTopicKey(opts.topicKey);
    setAnalysisOpen(true);
  };

  // Detailed Analysis Full-Screen View (MockMatrixHub Topic & Question Analysis View)
  if (analysisOpen) {
    const visibleTopics = detailAnalysis.topics.filter(
      (t) => topicTierFilter === "all" || t.status === topicTierFilter
    );
    const groupedSubjects = new Map<string, AnalyzedTopic[]>();
    for (const t of visibleTopics) {
      const arr = groupedSubjects.get(t.subj) || [];
      arr.push(t);
      groupedSubjects.set(t.subj, arr);
    }

    const activeInsightMeta = INSIGHT_CATEGORIES.find((c) => c.key === insightCat) || INSIGHT_CATEGORIES[0];
    const activeInsightList = detailAnalysis.lists[insightCat] || [];

    return (
      <div className="res-wrap ta-view-wrap">
        <div className="ta-view-top">
          <div>
            <h2 style={{ margin: 0, fontSize: 20 }}>
              {analysisTab === "topics" ? "Topic Analysis" : "Question Analysis"}
            </h2>
            <small style={{ color: "var(--muted)", fontSize: 12.5 }}>{quizTitle}</small>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <button
              type="button"
              className="sp-btn sp-btn-primary"
              onClick={() => {
                setAnalysisOpen(false);
                onViewSolutions("all");
              }}
            >
              📖 Solution
            </button>
            <button
              type="button"
              className="ta-close-btn"
              onClick={() => setAnalysisOpen(false)}
              aria-label="Close analysis"
              title="Back to Result Summary"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Summary KPI Tiles */}
        {analysisTab === "topics" ? (
          <div className="ta-kpi-tiles cols-4">
            {[
              { id: "all" as const, count: detailTopicCounts.all, label: "Topics", cls: "is-all" },
              { id: "weak" as const, count: detailTopicCounts.weak, label: "Weak", cls: "is-weak" },
              { id: "moderate" as const, count: detailTopicCounts.moderate, label: "Moderate", cls: "is-mod" },
              { id: "strong" as const, count: detailTopicCounts.strong, label: "Strong", cls: "is-strong" },
            ].map((tile) => (
              <button
                key={tile.id}
                type="button"
                className={`ta-kpi-tile ${tile.cls} ${topicTierFilter === tile.id ? "active" : ""}`}
                onClick={() => setTopicTierFilter(tile.id)}
              >
                <b>{tile.count}</b>
                <span>{tile.label}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="ta-kpi-tiles cols-6">
            {INSIGHT_CATEGORIES.map((cat) => (
              <button
                key={cat.key}
                type="button"
                className={`ta-kpi-tile ${cat.bgClass} ${insightCat === cat.key ? "active" : ""}`}
                onClick={() => setInsightCat(cat.key)}
              >
                <b style={{ color: cat.color }}>{detailAnalysis.lists[cat.key].length}</b>
                <span>{cat.title}</span>
              </button>
            ))}
          </div>
        )}

        {/* Topics | Questions Toggle Tabs */}
        <div className="ta-seg-tabs">
          <button
            type="button"
            className={analysisTab === "topics" ? "on" : ""}
            onClick={() => {
              setAnalysisTab("topics");
              setOpenTopicKey(null);
            }}
          >
            Topics ({detailTopicCounts.all})
          </button>
          <button
            type="button"
            className={analysisTab === "questions" ? "on" : ""}
            onClick={() => {
              setAnalysisTab("questions");
              setOpenTopicKey(null);
            }}
          >
            Questions ({detailAnalysis.qs.length})
          </button>
        </div>

        {/* Section Picker */}
        {sectionNames.length > 1 && (
          <div className="ta-sec-row">
            <label htmlFor="taSecSel">Section</label>
            <select
              id="taSecSel"
              value={analysisSec}
              onChange={(e) => {
                setAnalysisSec(e.target.value);
                setOpenTopicKey(null);
              }}
            >
              <option value="all">All sections</option>
              {sectionNames.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        )}

        {analysisTab === "topics" ? (
          <>
            <div className="ta-filter-chips">
              {(
                [
                  ["all", "All", detailTopicCounts.all],
                  ["weak", "Weak", detailTopicCounts.weak],
                  ["moderate", "Moderate", detailTopicCounts.moderate],
                  ["strong", "Strong", detailTopicCounts.strong],
                ] as const
              ).map(([k, lbl, cnt]) => (
                <button
                  key={k}
                  type="button"
                  className={topicTierFilter === k ? "on" : ""}
                  onClick={() => setTopicTierFilter(k)}
                >
                  {lbl} <em>{cnt}</em>
                </button>
              ))}
            </div>

            {visibleTopics.length === 0 ? (
              <div className="ta-empty-box">
                <b>No topics match this filter</b>
                <span>Try switching back to All topics or selecting All sections.</span>
              </div>
            ) : (
              <div className="ta-topic-groups">
                {Array.from(groupedSubjects.entries()).map(([subjName, tList]) => (
                  <div key={subjName} className="ta-subj-block">
                    <div className="ta-subj-hdr">{subjName}</div>
                    {tList.map((t) => {
                      const isOpen = openTopicKey === t.key;
                      const dotColor =
                        t.status === "strong" ? "#16a34a" : t.status === "moderate" ? "#f59e0b" : "#ef4444";
                      const badgeLabel =
                        t.status === "strong" ? "Strong" : t.status === "moderate" ? "Moderate" : "Weak";
                      return (
                        <div key={t.key} className={`ta-topic-card ${isOpen ? "open" : ""}`}>
                          <button
                            type="button"
                            className="ta-topic-head"
                            onClick={() => setOpenTopicKey(isOpen ? null : t.key)}
                          >
                            <span className="ta-dot" style={{ background: dotColor }} />
                            <div className="ta-topic-meta">
                              <b>{t.topic}</b>
                              <small>
                                <span>
                                  <strong>
                                    {t.r}/{t.n}
                                  </strong>{" "}
                                  correct · avg {fmtSecCompact(t.avgTime)}/Q
                                </span>
                                <span>
                                  You {t.acc}%
                                  {t.others != null ? ` · All ${t.others}%` : ""}
                                </span>
                              </small>
                              <div className="ta-bar-track">
                                <div
                                  className="ta-bar-fill"
                                  style={{ width: `${t.acc}%`, background: dotColor }}
                                />
                                {t.others != null && (
                                  <span
                                    className="ta-bar-peer-mark"
                                    style={{ left: `calc(${t.others}% - 1px)` }}
                                    title={`All aspirants average: ${t.others}%`}
                                  />
                                )}
                              </div>
                            </div>
                            <span className={`ta-tier-pill tier-${t.status}`}>{badgeLabel}</span>
                            <ChevronRight size={16} className="ta-chev" />
                          </button>

                          {isOpen && (
                            <div className="ta-topic-body">
                              <div className={`ta-why-box tier-${t.status}`}>
                                {badgeLabel}: {t.why}
                              </div>
                              <div className="ta-topic-kpis">
                                <div className="k-ok">
                                  <b>{t.r}</b>
                                  <span>Correct</span>
                                </div>
                                <div className="k-bad">
                                  <b>{t.w}</b>
                                  <span>Wrong</span>
                                </div>
                                <div className="k-skip">
                                  <b>{t.s}</b>
                                  <span>Skipped</span>
                                </div>
                                <div className="k-score">
                                  <b>{t.score}</b>
                                  <span>of {t.max} marks</span>
                                </div>
                              </div>
                              <div className="ta-dots-lbl">Questions (tap any number to inspect solution)</div>
                              <div className="ta-q-dots">
                                {t.qs.map((q) => (
                                  <button
                                    key={q.id}
                                    type="button"
                                    className={`ta-q-dot q-${q.st}`}
                                    onClick={() => openTopicInSolution(t, q, false)}
                                  >
                                    {q.no}
                                  </button>
                                ))}
                              </div>
                              <div className="ta-topic-actions">
                                <button
                                  type="button"
                                  className="ta-act-pri"
                                  onClick={() => openTopicInSolution(t, undefined, false)}
                                >
                                  Review in Solution
                                </button>
                                <button
                                  type="button"
                                  className="ta-act-sec"
                                  onClick={() => openTopicInSolution(t, undefined, true)}
                                >
                                  Retry in Practice
                                </button>
                                {onLaunchMiniDrill && (
                                  <button
                                    type="button"
                                    className="ta-act-drill"
                                    onClick={() => onLaunchMiniDrill(`${t.topic} Drill`, t.qs.map((x) => x.q), "mistakes")}
                                  >
                                    <Play size={13} /> Drill {t.qs.length} Qs
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            <div className="ta-filter-chips">
              {INSIGHT_CATEGORIES.map((cat) => (
                <button
                  key={cat.key}
                  type="button"
                  className={insightCat === cat.key ? "on" : ""}
                  onClick={() => setInsightCat(cat.key)}
                >
                  {cat.title} <em>{detailAnalysis.lists[cat.key].length}</em>
                </button>
              ))}
            </div>

            <div className="ta-cat-hint">
              <span>
                {activeInsightMeta.icon} <strong>{activeInsightMeta.title}:</strong> {activeInsightMeta.desc}. Tap any row to open Solution.
              </span>
              {onLaunchMiniDrill && activeInsightList.length > 0 && (
                <button
                  type="button"
                  className="sp-btn sp-btn-primary"
                  style={{ padding: "6px 12px", fontSize: 12 }}
                  onClick={() =>
                    onLaunchMiniDrill(
                      `${activeInsightMeta.title} (${quizTitle})`,
                      activeInsightList.map((x) => x.q),
                      "mistakes"
                    )
                  }
                >
                  <Play size={12} /> Drill {activeInsightList.length} Qs
                </button>
              )}
            </div>

            {detailAnalysis.peerSampleSize === 0 && (insightCat === "easy" || insightCat === "trap" || insightCat === "hard" || insightCat === "skip") ? (
              <div className="ta-empty-box">
                <b>Peer comparison stats are building</b>
                <span>
                  As more aspirants submit this paper, Easy Marks Lost, Trap Questions, Hardest &amp; Most Skipped populate automatically. Your personal Time Sinks &amp; Speed–Accuracy quadrants are already live!
                </span>
              </div>
            ) : activeInsightList.length === 0 ? (
              <div className="ta-empty-box">
                <b>0 questions in {activeInsightMeta.title}</b>
                <span>
                  {insightCat === "easy"
                    ? "Great! You didn't lose easy marks that peers solved."
                    : insightCat === "trap"
                    ? "Nice discipline — you avoided the peer distractor traps."
                    : "No questions fell into this bucket for your current section filter."}
                </span>
              </div>
            ) : (
              <div className="ta-q-list">
                {activeInsightList.map((q) => (
                  <button
                    key={q.id}
                    type="button"
                    className="ta-q-row"
                    onClick={() => openInsightInSolution(insightCat, q)}
                  >
                    <span className={`ta-q-dot q-${q.st}`}>{q.no}</span>
                    <div className="ta-q-row-body">
                      <b>{q.topic}</b>
                      <small>
                        {insightReason(insightCat, q)} · {myStatusText(q)}
                      </small>
                    </div>
                    <span className="ta-q-open">Open ›</span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="res-wrap">
      <div className="res-topbar">
        <button type="button" className="sp-btn" onClick={onBack}>
          ← Go to Tests
        </button>
        <div className="res-top-right">
          {attemptList.length > 0 && (
            <select
              className="res-att-sel"
              value={payload.atNo || attemptList[0]?.atNo || 1}
              onChange={(e) => onSelectAttempt(Number(e.target.value))}
            >
              {attemptList.map((a) => (
                <option key={a.atNo} value={a.atNo}>
                  Attempt #{a.atNo} · {a.score}/{payload.total}
                </option>
              ))}
            </select>
          )}
          <button type="button" className="sp-btn ai-trigger-btn" onClick={() => setAiDiagOpen(true)}>
            <Sparkles size={15} /> AI Diagnosis · {aiShortLabel}
          </button>
          <button type="button" className="sp-btn sp-btn-primary" onClick={() => onViewSolutions("all")}>
            📖 Solution
          </button>
        </div>
      </div>

      <div className="res-title-row">
        <div className="res-title-main">
          <h2>{quizTitle}</h2>
          <div className="res-title-sub">
            <span>Attempt #{payload.atNo || 1}</span>
            <span>·</span>
            {rankData.isFirstAttempt === false ? (
              <span>Unranked (Reattempt · 1st-Attempt Pool: #{rankData.projectedRank || 1}/{Math.max(1, rankData.total)})</span>
            ) : (
              <>
                <span>Rank {rankData.rank}/{rankData.total}</span>
                <span>·</span>
                <span>Percentile {rankData.percentile}%</span>
                {rankData.stateName && (rankData.stateTotal || 0) > 0 && (
                  <>
                    <span>·</span>
                    <span>
                      {rankData.stateName} #{rankData.stateRank || 1}/{rankData.stateTotal}
                    </span>
                  </>
                )}
              </>
            )}
            {rankData.avgScore !== null && (
              <>
                <span>·</span>
                <span>Avg {rankData.avgScore}</span>
              </>
            )}
          </div>
        </div>
        <div className="res-sub-acts">
          {basicStats.wrongOrSkipQs.length > 0 && (
            <button type="button" className="sp-btn" onClick={onRetryWrong}>
              🔁 Retry {basicStats.wrongOrSkipQs.length} Wrong/Skip
            </button>
          )}
          <button type="button" className="sp-btn" onClick={onReattempt}>
            ↺ Reattempt
          </button>
        </div>
      </div>

      {/* All-India Rank, Percentile & Topper Gap Strip */}
      <div className="att-stats-grid" style={{ marginBottom: 14 }}>
        <div className="att-stat">
          {rankData.isFirstAttempt === false ? (
            <>
              <b style={{ color: "var(--muted)", fontSize: 15 }}>Unranked</b>
              <span>
                Reattempt (Practice #{rankData.projectedRank || 1}/{Math.max(1, rankData.total)})
              </span>
            </>
          ) : (
            <>
              <b style={{ color: "var(--primary)" }}>
                #{rankData.rank || 1}{" "}
                <small style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)" }}>
                  / {Math.max(1, rankData.total)}
                </small>
              </b>
              <span>All-India Rank</span>
            </>
          )}
        </div>
        {rankData.stateName && (rankData.stateTotal || 0) > 0 && (
          <div className="att-stat">
            {rankData.isFirstAttempt === false ? (
              <>
                <b style={{ color: "var(--muted)", fontSize: 15 }}>Unranked</b>
                <span>
                  {rankData.stateName} (Practice #{rankData.stateProjectedRank || 1}/{rankData.stateTotal})
                </span>
              </>
            ) : (
              <>
                <b style={{ color: "#06b6d4" }}>
                  #{rankData.stateRank || 1}{" "}
                  <small style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)" }}>
                    / {rankData.stateTotal}
                  </small>
                </b>
                <span>{rankData.stateName} Rank</span>
              </>
            )}
          </div>
        )}
        <div className="att-stat">
          {rankData.isFirstAttempt === false ? (
            <>
              <b style={{ color: "var(--muted)" }}>—</b>
              <span>Percentile (Practice {rankData.projectedPercentile ?? "0.00"}%)</span>
            </>
          ) : (
            <>
              <b style={{ color: "var(--emerald)" }}>{rankData.percentile}%</b>
              <span>Percentile</span>
            </>
          )}
        </div>
        <div className="att-stat">
          <b style={{ color: "var(--amber)" }}>
            {topperOne ? topperOne.score : rankData.topperScore ?? payload.score}
            <small style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)" }}>/{payload.total}</small>
          </b>
          <span>Topper #1 Score</span>
        </div>
        <div className="att-stat">
          <b>{rankData.avgScore !== null ? rankData.avgScore : payload.score}</b>
          <span>Class Average</span>
        </div>
        <div className="att-stat">
          <b style={{ color: topperOne && topperOne.score > payload.score ? "var(--rose)" : "var(--emerald)" }}>
            {topperOne && topperOne.score > payload.score
              ? `-${+(topperOne.score - payload.score).toFixed(2)}`
              : rankData.isFirstAttempt === false
              ? "Reattempt ≥ Top #1"
              : "Rank #1 🏆"}
          </b>
          <span>Gap to Topper</span>
        </div>
        <div className="att-stat">
          <b>{rankData.avgAcc !== null && rankData.avgAcc !== undefined ? `${rankData.avgAcc}%` : `${basicStats.acc}%`}</b>
          <span>Avg Accuracy</span>
        </div>
      </div>

      {/* 6 SVG Donut Rings */}
      <section className="res-panel">
        <div className="res-sec-head">
          <h3>Overall Performance</h3>
          {cutoffEditing ? (
            <form
              style={{ display: "flex", gap: 6, alignItems: "center" }}
              onSubmit={(e) => {
                e.preventDefault();
                const val = Number(cutoffInput);
                if (!Number.isNaN(val) && val >= 0) setCutoffOverride(val);
                setCutoffEditing(false);
              }}
            >
              <input
                type="number"
                step="0.5"
                value={cutoffInput}
                onChange={(e) => setCutoffInput(e.target.value)}
                style={{
                  width: 74,
                  padding: "4px 8px",
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                  background: "var(--surface-2)",
                  color: "var(--text)",
                  fontSize: 12.5,
                  fontWeight: 700,
                }}
                autoFocus
              />
              <button type="submit" className="sp-btn sp-btn-primary" style={{ padding: "4px 10px", fontSize: 12 }}>
                Save
              </button>
              <button
                type="button"
                className="sp-btn"
                style={{ padding: "4px 8px", fontSize: 12 }}
                onClick={() => setCutoffEditing(false)}
              >
                ✕
              </button>
            </form>
          ) : (
            <button
              type="button"
              className={`res-cutoff-pill ${passedCut ? "pass" : ""}`}
              onClick={() => {
                setCutoffInput(String(cutoff));
                setCutoffEditing(true);
              }}
            >
              {passedCut ? "✓ Cut Off Cleared" : "Cut Off"}: {cutoff} ✎
            </button>
          )}
        </div>
        <div className="res-rings-grid">
          <DonutRing pct={scorePct} color="#10b981" val={`${payload.score}/${payload.total}`} label="Score" sub={`${scorePct}% of max`} />
          <DonutRing pct={attPct} color="#2563eb" val={`${basicStats.att}/${basicStats.total}`} label="Attempted" sub={`${basicStats.skip} skipped`} />
          <DonutRing pct={basicStats.acc} color="#ec4899" val={`${basicStats.acc}%`} label="Accuracy" sub={`${payload.correct}✓ · ${payload.wrong}✗`} />
          <DonutRing
            pct={payload.total ? Math.min(100, (basicStats.negLost / payload.total) * 100) : 0}
            color="#7c3aed"
            val={`-${basicStats.negLost}`}
            label="Negative Lost"
            sub={`Rank #${rankData.rank}/${rankData.total}`}
          />
          <DonutRing
            pct={pacePct}
            color="#f59e0b"
            val={basicStats.avgPace > 0 ? `${basicStats.avgPace}s/Q` : "N/A"}
            label="Avg Pace"
            sub={`${basicStats.timedCount} Qs timed`}
          />
          <DonutRing
            pct={timePct}
            color="#ef4444"
            val={fmtTime(payload.timeTaken)}
            label="Time Spent"
            sub={`of ${fmtTime(totalDurationSec)}`}
          />
        </div>
      </section>

      {/* Coach Performance Card + What-If Rank Simulator */}
      <div className={`res-diag ${overallAnalysis.coach.tier === "top" || overallAnalysis.coach.tier === "good" ? "good" : overallAnalysis.coach.tier === "avg" ? "warn" : ""}`}>
        <div className="res-diag-ic">
          {overallAnalysis.coach.tier === "top"
            ? "🏆"
            : overallAnalysis.coach.tier === "good"
            ? "⭐"
            : overallAnalysis.coach.tier === "avg"
            ? "🎯"
            : "📈"}
        </div>
        <div className="res-diag-body">
          <h4 className="res-diag-title">{overallAnalysis.coach.headline}</h4>
          <p className="res-diag-sub">
            {overallAnalysis.coach.subtitle}{" "}
            <span style={{ fontWeight: 700 }}>
              ({diffCut >= 0 ? `${diffCut} marks above` : `${Math.abs(diffCut)} marks below`} Target Cut Off {cutoff})
            </span>
          </p>

          <div className="res-diag-bullets">
            {overallAnalysis.coach.tips.map((tip, i) => (
              <div key={i} className="res-diag-bullet">
                <span>{tip.icon}</span>
                <div>{tip.text}</div>
              </div>
            ))}
          </div>

          {overallAnalysis.whatIf.projectedScore > payload.score && (
            <div className="res-whatif-bar">
              <div>
                <strong>What-If Score Simulator:</strong> Recovering{" "}
                {overallAnalysis.whatIf.easyLostCount > 0 && (
                  <span>
                    <b>{overallAnalysis.whatIf.easyLostCount}</b> Easy Marks Lost (+{overallAnalysis.whatIf.easyRecoverMarks})
                    {overallAnalysis.whatIf.hastyWrongCount > 0 ? " & " : ""}
                  </span>
                )}
                {overallAnalysis.whatIf.hastyWrongCount > 0 && (
                  <span>
                    <b>{overallAnalysis.whatIf.hastyWrongCount}</b> Hasty Wrongs (+{overallAnalysis.whatIf.hastyRecoverMarks})
                  </span>
                )}{" "}
                lifts your score to <b>{overallAnalysis.whatIf.projectedScore}/{payload.total}</b>
                {overallAnalysis.whatIf.projectedRank != null && (
                  <span>
                    {" "}
                    (Projected <b>Rank #{overallAnalysis.whatIf.projectedRank}</b> · <b>{overallAnalysis.whatIf.projectedPercentile}%ile</b>)
                  </span>
                )}
              </div>
              {onLaunchMiniDrill && basicStats.wrongOrSkipQs.length > 0 && (
                <button
                  type="button"
                  className="sp-btn sp-btn-primary"
                  style={{ padding: "6px 12px", fontSize: 12, whiteSpace: "nowrap" }}
                  onClick={() => {
                    const easyAndHasty = [
                      ...overallAnalysis.lists.easy.map((x) => x.q),
                      ...overallAnalysis.quadrants.hasty_wrong.map((x) => x.q),
                    ];
                    const seen = new Set<string>();
                    const unique = easyAndHasty.filter((q) => {
                      if (seen.has(q.id)) return false;
                      seen.add(q.id);
                      return true;
                    });
                    const drillQs = unique.length > 0 ? unique : basicStats.wrongOrSkipQs;
                    onLaunchMiniDrill(`Recovery Drill · ${quizTitle}`, drillQs, "mistakes");
                  }}
                >
                  <Play size={12} /> Drill Recoverable Qs
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Section Wise Table */}
      <section className="res-panel">
        <div className="res-sec-head">
          <h3>Section Wise Table</h3>
        </div>
        <div className="res-tbl-scroll">
          <table className="res-table">
            <thead>
              <tr>
                <th>Section</th>
                <th>Marks</th>
                <th>Correct</th>
                <th>Wrong</th>
                <th>Skip</th>
                <th>Accuracy</th>
                <th>Time</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(payload.sections).map(([name, s]) => {
                const sAtt = s.correct + s.wrong;
                const sAcc = sAtt > 0 ? ((s.correct / sAtt) * 100).toFixed(1) : "0.0";
                return (
                  <tr key={name}>
                    <td><b>{name}</b></td>
                    <td><b>{s.score}</b>/{s.total}</td>
                    <td className="res-num-ok">{s.correct}</td>
                    <td className="res-num-bad">{s.wrong}</td>
                    <td>{s.unattempted}</td>
                    <td><b>{sAcc}%</b></td>
                    <td>{fmtTime(s.timeTaken)}</td>
                  </tr>
                );
              })}
              <tr className="total-row">
                <td>Total</td>
                <td>{payload.score}/{payload.total}</td>
                <td className="res-num-ok">{payload.correct}</td>
                <td className="res-num-bad">{payload.wrong}</td>
                <td>{basicStats.skip}</td>
                <td>{basicStats.acc}%</td>
                <td>{fmtTime(payload.timeTaken)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Topic Snapshot + 6-Category Question Insights (MockMatrixHub Style) */}
      <div className="res-two-col">
        <div className="res-panel">
          <div className="res-card-subhead">
            <div className="res-card-ic">📊</div>
            <div>
              <h4>Topic Snapshot</h4>
              <span>
                {overallAnalysis.hasTopics
                  ? `${topicCounts.all} normalized topics in this test`
                  : `${topicCounts.all} section groups`}
              </span>
            </div>
          </div>
          <div className="res-snap-pills">
            <button
              type="button"
              className="res-snap-pill strong"
              style={{ border: 0, cursor: "pointer" }}
              onClick={() => openDetailedAnalysis("topics", { tier: "strong" })}
            >
              <strong>{topicCounts.strong}</strong>
              <small>Strong</small>
            </button>
            <button
              type="button"
              className="res-snap-pill moderate"
              style={{ border: 0, cursor: "pointer" }}
              onClick={() => openDetailedAnalysis("topics", { tier: "moderate" })}
            >
              <strong>{topicCounts.moderate}</strong>
              <small>Moderate</small>
            </button>
            <button
              type="button"
              className="res-snap-pill weak"
              style={{ border: 0, cursor: "pointer" }}
              onClick={() => openDetailedAnalysis("topics", { tier: "weak" })}
            >
              <strong>{topicCounts.weak}</strong>
              <small>Weak</small>
            </button>
          </div>
          <div className="res-focus-lbl">
            {focusFirstTopics.length ? "Focus First" : "No Weak Topics — Well Done!"}
          </div>
          <div className="res-focus-list">
            {focusFirstTopics.map((t) => (
              <button
                key={t.key}
                type="button"
                className="res-focus-row res-focus-btn"
                onClick={() => openDetailedAnalysis("topics", { tier: "all", topicKey: t.key })}
              >
                <span className="res-focus-name">
                  {t.topic}
                  {t.others != null && (
                    <small style={{ display: "block", fontSize: 10.5, color: "var(--muted)", fontWeight: 600 }}>
                      You {t.acc}% · All {t.others}%
                    </small>
                  )}
                </span>
                <div className="res-focus-track">
                  <div
                    className="res-focus-fill"
                    style={{
                      width: `${Math.max(4, t.acc)}%`,
                      background: t.status === "weak" ? "#ef4444" : "#f59e0b",
                    }}
                  />
                </div>
                <span className="res-focus-cnt">
                  {t.r}/{t.n}
                </span>
              </button>
            ))}
          </div>
          <button
            type="button"
            className="res-cta-dark"
            onClick={() => openDetailedAnalysis("topics", { tier: "all", topicKey: null })}
          >
            View topic analysis →
          </button>
        </div>

        <div className="res-panel">
          <div className="res-card-subhead">
            <div className="res-card-ic">⚡</div>
            <div>
              <h4>Question Insights</h4>
              <span>
                {overallAnalysis.peerSampleSize > 0
                  ? `Compared with ${overallAnalysis.peerSampleSize} aspirant attempt${overallAnalysis.peerSampleSize === 1 ? "" : "s"}`
                  : "Speed & timing breakdown (peer buckets grow as aspirants submit)"}
              </span>
            </div>
          </div>
          <div className="res-ins-grid">
            {INSIGHT_CATEGORIES.map((cat) => (
              <button
                key={cat.key}
                type="button"
                className={`res-ins-tile ${cat.bgClass}`}
                onClick={() => openDetailedAnalysis("questions", { cat: cat.key })}
              >
                <span className="it-ic">{cat.icon}</span>
                <strong>{overallAnalysis.lists[cat.key].length}</strong>
                <small>{cat.title}</small>
              </button>
            ))}
          </div>
          <button
            type="button"
            className="res-cta-dark"
            onClick={() => openDetailedAnalysis("questions", { cat: "easy" })}
          >
            View question analysis →
          </button>
        </div>
      </div>

      {/* Speed × Accuracy 4-Quadrant Diagnostic */}
      <section className="res-panel">
        <div className="res-sec-head">
          <h3>Speed × Accuracy Quadrants</h3>
          <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 600 }}>
            Tap any quadrant to inspect those exact questions in Solution Mode
          </span>
        </div>
        <div className="ta-quad-grid">
          <button
            type="button"
            className="ta-quad q-ok"
            onClick={() => openQuadrantInSolution("Mastered (Fast & Right)", overallAnalysis.quadrants.mastered)}
          >
            <div className="ta-quad-top">
              <span>⚡ Mastered</span>
              <b>{overallAnalysis.quadrants.mastered.length}</b>
            </div>
            <small>Fast &amp; correct — retain this tempo</small>
          </button>
          <button
            type="button"
            className="ta-quad q-slow"
            onClick={() => openQuadrantInSolution("Slow & Sure", overallAnalysis.quadrants.slow_right)}
          >
            <div className="ta-quad-top">
              <span>🐢 Slow &amp; Sure</span>
              <b>{overallAnalysis.quadrants.slow_right.length}</b>
            </div>
            <small>Right but slow — learn shorter methods</small>
          </button>
          <button
            type="button"
            className="ta-quad q-hasty"
            onClick={() => openQuadrantInSolution("Hasty Traps (<12s Wrong)", overallAnalysis.quadrants.hasty_wrong)}
          >
            <div className="ta-quad-top">
              <span>⚠️ Hasty Mistake</span>
              <b>{overallAnalysis.quadrants.hasty_wrong.length}</b>
            </div>
            <small>Wrong under 12s — silly/reading slip</small>
          </button>
          <button
            type="button"
            className="ta-quad q-gap"
            onClick={() => openQuadrantInSolution("Concept Gaps", overallAnalysis.quadrants.concept_gap)}
          >
            <div className="ta-quad-top">
              <span>📉 Concept Gap</span>
              <b>{overallAnalysis.quadrants.concept_gap.length}</b>
            </div>
            <small>Thoughtful wrong — needs concept revision</small>
          </button>
        </div>
      </section>

      {/* Compare With Topper, Average & Cut Off */}
      <section className="res-panel">
        <div className="res-sec-head">
          <h3>Compare With Topper &amp; Average</h3>
          <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 700 }}>
            {gapToTopper > 0 ? `${gapToTopper} marks behind #1` : "Matching #1 Score 🏆"}
          </span>
        </div>
        <div className="res-cmp-tabs">
          <button
            type="button"
            className={`sp-btn ${cmpScope === "overall" ? "sp-btn-primary" : ""}`}
            style={{ padding: "5px 12px", fontSize: 12 }}
            onClick={() => setCmpScope("overall")}
          >
            Overall
          </button>
          {sectionNames.map((n) => (
            <button
              key={n}
              type="button"
              className={`sp-btn ${cmpScope === `sec:${n}` ? "sp-btn-primary" : ""}`}
              style={{ padding: "5px 12px", fontSize: 12 }}
              onClick={() => setCmpScope(`sec:${n}`)}
            >
              {n}
            </button>
          ))}
        </div>
        <div className="res-cmp-legend">
          <span><i style={{ background: "#2563eb" }} /> YOU</span>
          <span><i style={{ background: "#10b981" }} /> TOPPER #1</span>
          <span><i style={{ background: "#f59e0b" }} /> AVERAGE</span>
          <span><i style={{ background: "#7c3aed" }} /> CUT OFF</span>
        </div>
        <div className="res-cmp-list">
          <div className="res-cmp-row">
            <div className="res-cmp-lbl">Score</div>
            <div className="res-cmp-bars">
              <div className="res-cmp-track"><div className="res-cmp-fill" style={{ width: `${cmpMaxScore ? Math.max(2, (cmpUserScore / cmpMaxScore) * 100) : 2}%`, background: "#2563eb" }} /></div>
              <div className="res-cmp-track"><div className="res-cmp-fill" style={{ width: `${cmpMaxScore ? Math.max(2, (cmpTopScore / cmpMaxScore) * 100) : 2}%`, background: "#10b981" }} /></div>
              <div className="res-cmp-track"><div className="res-cmp-fill" style={{ width: `${cmpMaxScore ? Math.max(2, (cmpAvgScore / cmpMaxScore) * 100) : 2}%`, background: "#f59e0b" }} /></div>
              <div className="res-cmp-track"><div className="res-cmp-fill" style={{ width: `${cmpMaxScore ? Math.max(2, (cmpCutScore / cmpMaxScore) * 100) : 2}%`, background: "#7c3aed" }} /></div>
            </div>
            <div className="res-cmp-vals">
              <span>{cmpUserScore}</span>
              <span style={{ color: "#10b981" }}>{cmpTopScore}</span>
              <span style={{ color: "#d97706" }}>{cmpAvgScore}</span>
              <span style={{ color: "#7c3aed" }}>{cmpCutScore}</span>
            </div>
          </div>
          <div className="res-cmp-row">
            <div className="res-cmp-lbl">Accuracy</div>
            <div className="res-cmp-bars">
              <div className="res-cmp-track"><div className="res-cmp-fill" style={{ width: `${Math.max(2, cmpUserAcc)}%`, background: "#2563eb" }} /></div>
              <div className="res-cmp-track"><div className="res-cmp-fill" style={{ width: `${Math.max(2, cmpTopAcc)}%`, background: "#10b981" }} /></div>
              <div className="res-cmp-track"><div className="res-cmp-fill" style={{ width: `${Math.max(2, cmpAvgAcc)}%`, background: "#f59e0b" }} /></div>
              <div className="res-cmp-track"><div className="res-cmp-fill" style={{ width: "65%", background: "#7c3aed" }} /></div>
            </div>
            <div className="res-cmp-vals">
              <span>{cmpUserAcc}%</span>
              <span style={{ color: "#10b981" }}>{cmpTopAcc}%</span>
              <span style={{ color: "#d97706" }}>{cmpAvgAcc}%</span>
              <span style={{ color: "#7c3aed" }}>65%</span>
            </div>
          </div>
          <div className="res-cmp-row">
            <div className="res-cmp-lbl">Time</div>
            <div className="res-cmp-bars">
              <div className="res-cmp-track"><div className="res-cmp-fill" style={{ width: `${Math.max(4, (cmpUserTime / maxTimeCmp) * 100)}%`, background: "#2563eb" }} /></div>
              <div className="res-cmp-track"><div className="res-cmp-fill" style={{ width: `${Math.max(4, (cmpTopTime / maxTimeCmp) * 100)}%`, background: "#10b981" }} /></div>
              <div className="res-cmp-track"><div className="res-cmp-fill" style={{ width: `${Math.max(4, (cmpAvgTime / maxTimeCmp) * 100)}%`, background: "#f59e0b" }} /></div>
            </div>
            <div className="res-cmp-vals">
              <span>{fmtTime(cmpUserTime)}</span>
              <span style={{ color: "#10b981" }}>{cmpTopTime > 0 ? fmtTime(cmpTopTime) : "—"}</span>
              <span style={{ color: "#d97706" }}>{cmpAvgTime > 0 ? fmtTime(cmpAvgTime) : "—"}</span>
            </div>
          </div>
        </div>

        {(rankData.buckets || []).length > 0 && (
          <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--border)" }}>
            <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 8, color: "var(--muted)" }}>
              Score Distribution Across {Math.max(1, rankData.total)} Attempt(s)
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 8, alignItems: "end" }}>
              {(rankData.buckets || []).map((b, bi) => {
                const userPct = payload.total > 0 ? Math.max(0, Math.min(100, (payload.score / payload.total) * 100)) : 0;
                const isMine = Math.min(4, Math.floor(userPct / 20)) === bi;
                const barH = Math.max(6, Math.round((b.count / maxBucketCount) * 44));
                return (
                  <div key={b.label} style={{ textAlign: "center", display: "grid", gap: 4 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: isMine ? "var(--primary)" : "var(--muted)" }}>{b.count}</div>
                    <div style={{ height: 48, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
                      <div
                        style={{
                          width: "70%",
                          height: barH,
                          borderRadius: 6,
                          background: isMine ? "var(--primary)" : "var(--surface-2)",
                          border: `1px solid ${isMine ? "var(--primary)" : "var(--border)"}`,
                        }}
                      />
                    </div>
                    <div style={{ fontSize: 10.5, fontWeight: isMine ? 800 : 600, color: isMine ? "var(--primary)" : "var(--muted)" }}>
                      {b.label}{isMine ? " • You" : ""}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Toppers Leaderboard */}
      <section className="res-panel">
        <div className="res-sec-head">
          <h3 style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Trophy size={16} color="var(--amber)" /> Toppers Leaderboard (Top 10 · 1st Attempts)
          </h3>
          <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 700 }}>
            {rankData.isFirstAttempt === false
              ? `Reattempt Unranked (Practice: #${rankData.projectedRank || 1} of ${Math.max(1, rankData.total)})`
              : `Your Rank: #${rankData.rank || 1} of ${Math.max(1, rankData.total)}`}
          </span>
        </div>
        {toppersList.length === 0 ? (
          <div style={{ fontSize: 13, color: "var(--muted)" }}>Submit an online attempt to appear on the leaderboard.</div>
        ) : (
          <div style={{ display: "grid", gap: 8 }}>
            {toppersList.map((t, i) => {
              const tAtt = Number(t.correct || 0) + Number(t.wrong || 0);
              const tAcc = tAtt > 0 ? Math.round((Number(t.correct || 0) / tAtt) * 100) : 0;
              const isMe = t.name === payload.name && Math.abs(t.score - payload.score) < 0.01;
              return (
                <div
                  key={`${t.name}-${i}`}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 10,
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: isMe ? "color-mix(in srgb, var(--primary) 12%, var(--surface-2))" : "var(--surface-2)",
                    border: isMe ? "1px solid var(--primary)" : "1px solid var(--border)",
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span className={`sp-badge ${i === 0 ? "sp-badge-pro" : ""}`}>#{i + 1}</span>
                    <span style={{ fontWeight: 800, fontSize: 13.5 }}>
                      {t.name} {isMe ? "(You)" : ""}
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: 12, fontSize: 12.5, alignItems: "center", flexWrap: "wrap" }}>
                    <b style={{ color: i === 0 ? "var(--emerald)" : "var(--text)" }}>
                      {t.score}/{payload.total}
                    </b>
                    {tAtt > 0 && (
                      <span style={{ color: "var(--muted)" }}>
                        {t.correct}✓ · {t.wrong}✗ ({tAcc}%)
                      </span>
                    )}
                    <span style={{ color: "var(--muted)" }}>{fmtTime(t.timeTaken)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <AiTestReportModal
        open={aiDiagOpen}
        onClose={() => setAiDiagOpen(false)}
        quizTitle={quizTitle}
        quizId={payload.quizId}
        examKey={payload.attemptsKey}
        runKey={payload.atNo ?? payload.submittedAt}
        submittedAt={payload.submittedAt}
        analysis={overallAnalysis}
        score={payload.score}
        maxScore={payload.total}
        rankData={rankData}
      />
    </div>
  );
}
