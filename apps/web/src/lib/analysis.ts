import type { QuestionStatEntry, QuizQuestion, RankSummary } from "./types";

export type QStatus = "right" | "wrong" | "skip";
export type TopicTier = "weak" | "moderate" | "strong";
export type InsightCatKey = "easy" | "trap" | "time" | "slow" | "hard" | "skip";
export type QuadrantKey = "mastered" | "slow_right" | "hasty_wrong" | "concept_gap" | "skipped";

export interface AnalyzedQuestion {
  q: QuizQuestion;
  id: string;
  no: number;
  sIdx: number;
  sName: string;
  qIdxInSec: number;
  subj: string;
  topic: string;
  topicKey: string;
  st: QStatus;
  my: string;
  ans: number;
  t: number;
  cor: number;
  neg: number;
  pc: number | null;
  pw: number | null;
  ps: number | null;
  trapOpt: number;
  trapPct: number;
  isTrap: boolean;
  avg: number | null;
  optPcts: Record<string, number> | null;
  quadrant: QuadrantKey;
}

export interface AnalyzedTopic {
  key: string;
  subj: string;
  topic: string;
  n: number;
  r: number;
  w: number;
  s: number;
  acc: number;
  others: number | null;
  score: number;
  max: number;
  status: TopicTier;
  why: string;
  avgTime: number;
  qs: AnalyzedQuestion[];
}

export interface InsightCategoryMeta {
  key: InsightCatKey;
  title: string;
  desc: string;
  color: string;
  bgClass: string;
  icon: string;
}

export const INSIGHT_CATEGORIES: InsightCategoryMeta[] = [
  {
    key: "easy",
    title: "Easy Marks Lost",
    desc: "65%+ of peers solved these correctly, but you missed them",
    color: "#dc2626",
    bgClass: "ins-rose",
    icon: "🎯",
  },
  {
    key: "trap",
    title: "Trap Questions",
    desc: "A wrong distractor option fooled more peers than the answer",
    color: "#c2410c",
    bgClass: "ins-amber",
    icon: "🪤",
  },
  {
    key: "time",
    title: "Time Sinks",
    desc: "You spent ≥2× peer average time (or ≥45s without peer time)",
    color: "#7c3aed",
    bgClass: "ins-violet",
    icon: "⏳",
  },
  {
    key: "slow",
    title: "Time Taking",
    desc: "Top 10% slowest questions across all aspirants (>60s avg)",
    color: "#b45309",
    bgClass: "ins-blue",
    icon: "🐢",
  },
  {
    key: "hard",
    title: "Hardest",
    desc: "Fewer than 50% of aspirants answered these correctly",
    color: "#0f766e",
    bgClass: "ins-mint",
    icon: "🏔️",
  },
  {
    key: "skip",
    title: "Most Skipped",
    desc: "Over 30% of aspirants skipped these questions",
    color: "#475569",
    bgClass: "ins-slate",
    icon: "⏭️",
  },
];

export interface QuadrantSummary {
  mastered: AnalyzedQuestion[];
  slow_right: AnalyzedQuestion[];
  hasty_wrong: AnalyzedQuestion[];
  concept_gap: AnalyzedQuestion[];
  skipped: AnalyzedQuestion[];
}

export interface WhatIfProjection {
  easyLostCount: number;
  easyRecoverMarks: number;
  hastyWrongCount: number;
  hastyRecoverMarks: number;
  projectedScore: number;
  projectedRank: number | null;
  projectedPercentile: string | null;
}

export interface CoachSummary {
  tier: "top" | "good" | "avg" | "low";
  headline: string;
  subtitle: string;
  tips: Array<{ icon: string; text: string }>;
}

export interface TestAnalysisResult {
  qs: AnalyzedQuestion[];
  topics: AnalyzedTopic[];
  subjectGroups: Array<{ subj: string; topics: AnalyzedTopic[] }>;
  lists: Record<InsightCatKey, AnalyzedQuestion[]>;
  quadrants: QuadrantSummary;
  whatIf: WhatIfProjection;
  coach: CoachSummary;
  hasTopics: boolean;
  peerSampleSize: number;
  hasOptionBreakdown: boolean;
  hasPeerTiming: boolean;
}

function r1(x: number): number {
  return Math.round(x * 10) / 10;
}

function r2(x: number): number {
  return Math.round(x * 100) / 100;
}

const UPPER_KEEP = new Set(["GK", "GS", "CA", "LCM", "HCF", "SI", "CI", "DI", "BODMAS", "DPSP", "RBI", "CPU", "OS", "RAM", "ROM", "HTML", "SQL", "HTTP", "HTTPS", "URL", "IP", "TCP", "OSI", "2D", "3D", "II", "III", "IV"]);

/**
 * Normalize topic casing cleanly so duplicates like
 * "SIMPLIFICATION AND APPROXIMATION" and "Simplification and Approximation" merge into one bucket.
 */
export function normalizeTopicName(raw: string): string {
  const cleaned = String(raw || "").replace(/\s+/g, " ").trim();
  if (!cleaned) return "Miscellaneous";
  const words = cleaned.split(" ");
  const hasLower = /[a-z]/.test(cleaned);
  if (hasLower) {
    // Preserve deliberate mixed casing, just trim extra spaces & normalize leading char
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }
  const smallWords = new Set(["and", "or", "of", "the", "in", "on", "to", "for", "with", "by", "at", "from"]);
  return words
    .map((w, idx) => {
      const bare = w.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
      if (UPPER_KEEP.has(bare)) return w.toUpperCase();
      const lower = w.toLowerCase();
      if (idx > 0 && smallWords.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

function splitSubjectAndTopic(rawTopic: string | undefined, fallbackSubj: string): { subj: string; topic: string; normKey: string } {
  const raw = String(rawTopic || "").trim();
  if (!raw) {
    return {
      subj: fallbackSubj,
      topic: "Miscellaneous",
      normKey: `${fallbackSubj.toLowerCase()}|miscellaneous`,
    };
  }
  const colonIdx = raw.indexOf(":");
  if (colonIdx > 0) {
    const sj = normalizeTopicName(raw.slice(0, colonIdx));
    const tp = normalizeTopicName(raw.slice(colonIdx + 1) || "Miscellaneous");
    return {
      subj: sj,
      topic: tp,
      normKey: `${sj.toLowerCase()}|${tp.toLowerCase()}`,
    };
  }
  const tp = normalizeTopicName(raw);
  return {
    subj: fallbackSubj,
    topic: tp,
    normKey: `${fallbackSubj.toLowerCase()}|${tp.toLowerCase()}`,
  };
}

function classifyTopic(t: { r: number; w: number; n: number; others: number | null }): { status: TopicTier; why: string } {
  const att = t.r + t.w;
  const acc = att ? (t.r / att) * 100 : 0;
  const cov = t.n ? att / t.n : 0;
  const avg = t.others;

  if (att === 0) return { status: "weak", why: "Not attempted" };
  if (acc < 50) return { status: "weak", why: "Accuracy below 50%" };
  if (t.r === t.n) return { status: "strong", why: "All correct" };
  if (acc >= 80) {
    return cov >= 0.6
      ? { status: "strong", why: "80%+ accuracy" }
      : { status: "moderate", why: `Good accuracy, but only ${att} of ${t.n} attempted` };
  }
  if (avg != null && acc < avg - 10) return { status: "weak", why: `Below average (all students ${avg}%)` };
  if (avg != null) {
    return {
      status: "moderate",
      why: acc >= avg ? `At or above average (all students ${avg}%)` : `Close to average (all students ${avg}%)`,
    };
  }
  return { status: "moderate", why: "Accuracy 50–80%" };
}

export function fmtSecCompact(sec: number): string {
  const s = Math.max(0, Math.round(sec || 0));
  if (s >= 60) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${s}s`;
}

export function buildTestAnalysis(params: {
  sectionNames: string[];
  sections: Record<string, QuizQuestion[]>;
  answers: Record<string, string>;
  qTime: Record<string, number>;
  questionStats?: Record<string, QuestionStatEntry>;
  rankData: RankSummary;
  score: number;
  maxScore: number;
  correct: number;
  wrong: number;
  secFilter?: string;
}): TestAnalysisResult {
  const { sectionNames, sections, answers, qTime, questionStats, rankData, score, maxScore, correct, wrong, secFilter = "all" } = params;

  // Detect dominant subject per section
  const subjOf: Record<string, string> = {};
  let hasTopics = false;
  for (const sName of sectionNames) {
    const cnt: Record<string, number> = {};
    for (const q of sections[sName] || []) {
      const raw = String(q.topic || "").trim();
      if (!raw) continue;
      hasTopics = true;
      const idx = raw.indexOf(":");
      if (idx > 0) {
        const sj = normalizeTopicName(raw.slice(0, idx));
        cnt[sj] = (cnt[sj] || 0) + 1;
      }
    }
    let best: string | null = null;
    for (const k of Object.keys(cnt)) {
      if (!best || cnt[k] > cnt[best]) best = k;
    }
    subjOf[sName] = best || sName;
  }

  let peerSampleSize = 0;
  let hasOptionBreakdown = false;
  let hasPeerTiming = false;

  const qs: AnalyzedQuestion[] = [];
  const topicBuckets = new Map<
    string,
    {
      key: string;
      subj: string;
      topic: string;
      n: number;
      r: number;
      w: number;
      s: number;
      oc: number;
      oa: number;
      timeSum: number;
      corSum: number;
      negSum: number;
      qs: AnalyzedQuestion[];
    }
  >();

  let qno = 0;
  sectionNames.forEach((sName, sIdx) => {
    const list = sections[sName] || [];
    list.forEach((q, idxInSec) => {
      qno++;
      if (secFilter !== "all" && secFilter !== sName) return;

      const { subj, topic, normKey } = splitSubjectAndTopic(q.topic, subjOf[sName] || sName);
      const my = answers[q.id] || "";
      const ansNum = Number(q.answer || 0);
      const st: QStatus = !my ? "skip" : Number(my) === ansNum ? "right" : "wrong";
      const t = Math.max(0, Math.round(qTime[q.id] || 0));
      const cor = Number(q.correct_score ?? 2);
      const neg = Number(q.negative_score ?? 0.5);

      const pStat = questionStats?.[q.id];
      const qTot = pStat ? Number(pStat.correct || 0) + Number(pStat.wrong || 0) + Number(pStat.skip || 0) : 0;
      if (qTot > peerSampleSize) peerSampleSize = qTot;

      const cCnt = pStat ? Number(pStat.correct || 0) : 0;
      const wCnt = pStat ? Number(pStat.wrong || 0) : 0;
      const skCnt = pStat ? Number(pStat.skip || 0) : 0;

      const o1 = Number(pStat?.opt1 || 0);
      const o2 = Number(pStat?.opt2 || 0);
      const o3 = Number(pStat?.opt3 || 0);
      const o4 = Number(pStat?.opt4 || 0);
      const optSum = o1 + o2 + o3 + o4;
      if (optSum > 0) hasOptionBreakdown = true;

      let wm = 0;
      let wo = 0;
      const optArr = [o1, o2, o3, o4];
      for (let o = 1; o <= 4; o++) {
        if (o !== ansNum && optArr[o - 1] > wm) {
          wm = optArr[o - 1];
          wo = o;
        }
      }
      const pc = qTot > 0 ? Math.round((cCnt / qTot) * 100) : null;
      const pw = qTot > 0 ? Math.round((wCnt / qTot) * 100) : null;
      const ps = qTot > 0 ? Math.round((skCnt / qTot) * 100) : null;
      const trapBase = Math.max(qTot, optSum);
      const trapPct = trapBase > 0 && wo > 0 ? Math.round((wm / trapBase) * 100) : 0;
      const isTrap = optSum > 0 && qTot > 0 && wm > cCnt && wo > 0;
      const avg = pStat?.avgTime != null && Number.isFinite(pStat.avgTime) ? Math.round(pStat.avgTime) : null;
      if (avg != null && avg > 0) hasPeerTiming = true;

      const optPcts =
        optSum > 0 && qTot > 0
          ? {
              "1": Math.round((o1 / qTot) * 100),
              "2": Math.round((o2 / qTot) * 100),
              "3": Math.round((o3 / qTot) * 100),
              "4": Math.round((o4 / qTot) * 100),
            }
          : null;

      let quadrant: QuadrantKey = "skipped";
      if (st === "right") {
        const fastThreshold = avg && avg > 0 ? Math.max(25, Math.round(avg * 1.25)) : 25;
        const slowThreshold = avg && avg > 0 ? Math.max(45, Math.round(avg * 1.75)) : 45;
        quadrant = t > slowThreshold ? "slow_right" : t <= fastThreshold || t === 0 ? "mastered" : "mastered";
      } else if (st === "wrong") {
        quadrant = t > 0 && t < 12 ? "hasty_wrong" : "concept_gap";
      }

      const aq: AnalyzedQuestion = {
        q,
        id: q.id,
        no: qno,
        sIdx,
        sName,
        qIdxInSec: idxInSec,
        subj,
        topic,
        topicKey: normKey,
        st,
        my,
        ans: ansNum,
        t,
        cor,
        neg,
        pc,
        pw,
        ps,
        trapOpt: wo,
        trapPct,
        isTrap,
        avg,
        optPcts,
        quadrant,
      };
      qs.push(aq);

      let tb = topicBuckets.get(normKey);
      if (!tb) {
        tb = {
          key: normKey,
          subj,
          topic,
          n: 0,
          r: 0,
          w: 0,
          s: 0,
          oc: 0,
          oa: 0,
          timeSum: 0,
          corSum: 0,
          negSum: 0,
          qs: [],
        };
        topicBuckets.set(normKey, tb);
      }
      tb.n++;
      tb.timeSum += t;
      if (st === "right") {
        tb.r++;
        tb.corSum += cor;
      } else if (st === "wrong") {
        tb.w++;
        tb.negSum += neg;
      } else {
        tb.s++;
      }
      if (qTot > 0) {
        tb.oc += cCnt;
        tb.oa += Math.max(0, qTot - skCnt);
      }
      tb.qs.push(aq);
    });
  });

  const topics: AnalyzedTopic[] = Array.from(topicBuckets.values()).map((tb) => {
    const att = tb.r + tb.w;
    const acc = att ? Math.round((tb.r / att) * 100) : 0;
    const rawOthers = tb.oa > 0 && peerSampleSize >= 5 ? Math.round((tb.oc / tb.oa) * 100) : null;
    const { status, why } = classifyTopic({ r: tb.r, w: tb.w, n: tb.n, others: rawOthers });
    const topicScore = r1(tb.corSum - tb.negSum);
    const topicMax = r1(tb.qs.reduce((a, x) => a + x.cor, 0));
    return {
      key: tb.key,
      subj: tb.subj,
      topic: tb.topic,
      n: tb.n,
      r: tb.r,
      w: tb.w,
      s: tb.s,
      acc,
      others: rawOthers,
      score: topicScore,
      max: topicMax,
      status,
      why,
      avgTime: tb.n ? Math.round(tb.timeSum / tb.n) : 0,
      qs: tb.qs,
    };
  });

  const tierOrder: Record<TopicTier, number> = { weak: 0, moderate: 1, strong: 2 };
  topics.sort((a, b) => tierOrder[a.status] - tierOrder[b.status] || a.acc - b.acc || b.n - a.n);

  const subjMap = new Map<string, AnalyzedTopic[]>();
  for (const t of topics) {
    const arr = subjMap.get(t.subj) || [];
    arr.push(t);
    subjMap.set(t.subj, arr);
  }
  const subjectGroups = Array.from(subjMap.entries()).map(([subj, items]) => ({ subj, topics: items }));

  const cap40 = Math.max(1, Math.round(qs.length * 0.4));
  const cap10 = Math.max(1, Math.round(qs.length * 0.1));

  const lists: Record<InsightCatKey, AnalyzedQuestion[]> = {
    easy: qs.filter((q) => q.pc != null && q.pc >= 65 && q.st !== "right").sort((a, b) => (b.pc ?? 0) - (a.pc ?? 0)),
    trap: qs.filter((q) => q.isTrap && q.st !== "right").sort((a, b) => b.trapPct - a.trapPct),
    time: qs
      .filter((q) => (q.avg && q.avg > 0 ? q.t >= 2 * q.avg && q.st !== "skip" : q.t >= 45))
      .sort((a, b) => {
        const ra = a.avg ? a.t / a.avg : a.t / 45;
        const rb = b.avg ? b.t / b.avg : b.t / 45;
        return rb - ra;
      }),
    slow: hasPeerTiming
      ? qs
          .filter((q) => q.avg != null && q.avg > 60)
          .sort((a, b) => (b.avg ?? 0) - (a.avg ?? 0))
          .slice(0, cap10)
      : qs
          .filter((q) => q.st === "right" && q.t >= 45)
          .sort((a, b) => b.t - a.t)
          .slice(0, cap10),
    hard: qs
      .filter((q) => q.pc != null && q.pc < 50)
      .sort((a, b) => (a.pc ?? 999) - (b.pc ?? 999))
      .slice(0, cap40),
    skip: qs
      .filter((q) => q.ps != null && q.ps > 30)
      .sort((a, b) => (b.ps ?? 0) - (a.ps ?? 0))
      .slice(0, cap40),
  };

  const quadrants: QuadrantSummary = {
    mastered: qs.filter((q) => q.quadrant === "mastered"),
    slow_right: qs.filter((q) => q.quadrant === "slow_right"),
    hasty_wrong: qs.filter((q) => q.quadrant === "hasty_wrong"),
    concept_gap: qs.filter((q) => q.quadrant === "concept_gap"),
    skipped: qs.filter((q) => q.quadrant === "skipped"),
  };

  // What-If Score & Projected Rank Simulator
  const easyRecoverMarks = r2(
    lists.easy.reduce((acc, q) => acc + (q.st === "wrong" ? q.cor + q.neg : q.cor), 0)
  );
  const hastyRecoverMarks = r2(
    quadrants.hasty_wrong.reduce((acc, q) => acc + q.cor + q.neg, 0)
  );
  // Deduplicate if a hasty wrong was also in easy lost
  const easyIds = new Set(lists.easy.map((x) => x.id));
  const extraHasty = r2(
    quadrants.hasty_wrong
      .filter((q) => !easyIds.has(q.id))
      .reduce((acc, q) => acc + q.cor + q.neg, 0)
  );
  const totalRecover = r2(easyRecoverMarks + extraHasty);
  const projectedScore = r2(Math.min(maxScore || 9999, score + totalRecover));

  let projectedRank: number | null = null;
  let projectedPercentile: string | null = null;
  const pool = rankData.scorePool;
  if (pool && pool.length >= 2) {
    const betterCount = pool.filter((s) => s > projectedScore).length;
    projectedRank = betterCount + 1;
    const tot = Math.max(pool.length, rankData.total || pool.length);
    projectedPercentile = ((Math.max(0, tot - projectedRank) / (tot - 1)) * 100).toFixed(1);
  }

  const whatIf: WhatIfProjection = {
    easyLostCount: lists.easy.length,
    easyRecoverMarks,
    hastyWrongCount: quadrants.hasty_wrong.length,
    hastyRecoverMarks,
    projectedScore,
    projectedRank,
    projectedPercentile,
  };

  // Coach Card Logic (matching MockMatrixHub + StudyPlanner upgrades)
  const totalPeers = Number(rankData.total || 0);
  const rank = Number(rankData.rank || 0);
  const reliable = totalPeers >= 20 && rank > 0;
  const parsedPct = parseFloat(String(rankData.percentile || ""));
  const pct = reliable
    ? Number.isFinite(parsedPct)
      ? r1(Math.max(0, Math.min(100, parsedPct)))
      : Math.max(0, Math.min(100, Math.round(((totalPeers - rank) / Math.max(1, totalPeers - 1)) * 100)))
    : null;
  const sp = maxScore > 0 ? (score / maxScore) * 100 : 0;
  const avg = rankData.avgScore;

  let tier: "top" | "good" | "avg" | "low";
  if (pct != null) {
    tier = pct >= 90 ? "top" : pct >= 70 ? "good" : pct >= 40 ? "avg" : "low";
  } else {
    tier = sp >= 75 ? "top" : sp >= 55 ? "good" : sp >= 35 ? "avg" : "low";
  }
  if (avg != null && !reliable) {
    if (score >= avg * 1.25 && tier === "avg") tier = "good";
    if (score < avg * 0.75 && tier === "avg") tier = "low";
  }

  const diffAvg = avg != null ? r1(score - avg) : null;
  const headlineMap: Record<typeof tier, [string, string]> = {
    top: [
      "Outstanding performance!",
      pct != null
        ? `You are in the top ${Math.max(1, Math.round(100 - pct))}% of ${totalPeers} aspirants.`
        : `You scored ${Math.round(sp)}% of maximum marks. Keep this momentum going.`,
    ],
    good: [
      "Great job, well done!",
      pct != null
        ? `You outperformed ${Math.round(pct)}% of aspirants${diffAvg != null && diffAvg > 0 ? ` (${diffAvg} marks above average)` : ""}.`
        : `You scored ${Math.round(sp)}% of maximum marks. Small accuracy gains will push you into Top 10%.`,
    ],
    avg: [
      "Good effort, keep pushing",
      diffAvg != null
        ? diffAvg >= 0
          ? `You are ${diffAvg} marks above average. Clean up weak topics below to climb faster.`
          : `You are ${Math.abs(diffAvg)} marks below average. Recovering easy questions below will flip this.`
        : `You scored ${Math.round(sp)}% of maximum marks. Focus on your priority topics below.`,
    ],
    low: [
      "Time to rebuild weak areas",
      diffAvg != null
        ? `You scored ${Math.abs(diffAvg)} marks below average. Start with the Weak Topics & Mistake Notebook drill below.`
        : `You scored ${Math.round(sp)}% of maximum marks. Drill weak concepts first before taking full mocks.`,
    ],
  };

  const att = correct + wrong;
  const totalQ = qs.length;
  const acc = att ? Math.round((correct / att) * 100) : 0;
  const attPct = totalQ ? Math.round((att / totalQ) * 100) : 0;
  const negLost = r1(qs.filter((q) => q.st === "wrong").reduce((a, q) => a + q.neg, 0));
  const weakList = topics.filter((t) => t.status === "weak").sort((a, b) => b.n - a.n);
  const strongList = topics.filter((t) => t.status === "strong").sort((a, b) => b.n - a.n);

  const tips: Array<{ icon: string; text: string }> = [];
  if (att >= 5 && acc < 65 && wrong >= 3) {
    tips.push({
      icon: "⚠️",
      text: `Accuracy is ${acc}%. You lost ${negLost} marks to negative marking — avoid guessing when unsure.`,
    });
  }
  if (attPct < 70 && acc >= 75) {
    tips.push({
      icon: "➕",
      text: `Your accuracy is solid (${acc}%), but you left ${qs.filter((q) => q.st === "skip").length} questions skipped. Push attempts slightly higher.`,
    });
  }
  if (hasTopics && weakList.length > 0) {
    tips.push({
      icon: "📚",
      text: `Focus first on: ${weakList
        .slice(0, 3)
        .map((t) => t.topic)
        .join(", ")}.`,
    });
  }
  if (lists.easy.length >= 2) {
    tips.push({
      icon: "🎯",
      text: `${lists.easy.length} high-accuracy peer questions (Easy Marks Lost) were missed for +${easyRecoverMarks} recoverable marks.`,
    });
  } else if (quadrants.hasty_wrong.length >= 2) {
    tips.push({
      icon: "⚡",
      text: `${quadrants.hasty_wrong.length} hasty mistakes (<12s) cost ${hastyRecoverMarks} marks — slow down on final option checks.`,
    });
  }
  if (tier !== "low" && hasTopics && strongList.length > 0) {
    tips.push({
      icon: "💪",
      text: `Strongest topics: ${strongList
        .slice(0, 3)
        .map((t) => t.topic)
        .join(", ")}.`,
    });
  }
  if (tips.length === 0) {
    tips.push({
      icon: "✅",
      text: "Balanced attempt across topics. Drill your flagged items and take the next mock to lock consistency.",
    });
  }

  return {
    qs,
    topics,
    subjectGroups,
    lists,
    quadrants,
    whatIf,
    coach: {
      tier,
      headline: headlineMap[tier][0],
      subtitle: headlineMap[tier][1],
      tips: tips.slice(0, 4),
    },
    hasTopics,
    peerSampleSize,
    hasOptionBreakdown,
    hasPeerTiming,
  };
}
