import type {
  AssembledQuiz,
  LangText,
  QuizQuestion,
  RankSummary,
} from "./types";

export interface QuestionSolutionPatch {
  answer: string;
  solution_text: LangText;
  solution_image?: string | LangText;
  solution_video?: string;
}

export function normalizeSections(quiz: AssembledQuiz): { names: string[]; map: Record<string, QuizQuestion[]> } {
  const rawNames = Object.keys(quiz.sections || {});
  const order = quiz.meta.section_order || [];
  const names = [...order.filter((n) => rawNames.includes(n)), ...rawNames.filter((n) => !order.includes(n))];
  const map: Record<string, QuizQuestion[]> = {};
  for (const name of names) {
    const val = quiz.sections[name];
    map[name] = Array.isArray(val) ? val : val.questions || [];
  }
  return { names, map };
}

export function applySolutionsMap(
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

export function toRankSummary(r: RankSummary): RankSummary {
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

export function makeAttemptSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `s_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function fmtTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`
    : `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}
