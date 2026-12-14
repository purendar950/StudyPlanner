import type { QuizQuestion, SectionScore } from "./types";

export interface EncodedState {
  answers: Record<string, string>;
  questionTime: Record<string, number>;
  marked: Record<string, boolean>;
}

/** Encode answers, per-question time (s), and marked flags into `ans:time[:Y]|...`. */
export function encodeResponseStream(
  sectionNames: string[],
  sections: Record<string, QuizQuestion[]>,
  answers: Record<string, string>,
  questionTime: Record<string, number>,
  marked: Record<string, boolean>
): string {
  const parts: string[] = [];
  for (const sName of sectionNames) {
    for (const q of sections[sName] || []) {
      const ans = answers[q.id] || "0";
      const t = Math.max(0, Math.round(questionTime[q.id] || 0));
      const m = marked[q.id] ? ":Y" : "";
      parts.push(`${ans}:${t}${m}`);
    }
  }
  return parts.join("|");
}

/** Decode `ans:time[:Y]|...` back into per-question maps. */
export function decodeResponseStream(
  stream: string,
  sectionNames: string[],
  sections: Record<string, QuizQuestion[]>
): EncodedState {
  const tokens = stream ? stream.split("|") : [];
  const answers: Record<string, string> = {};
  const questionTime: Record<string, number> = {};
  const marked: Record<string, boolean> = {};

  let idx = 0;
  for (const sName of sectionNames) {
    for (const q of sections[sName] || []) {
      const tok = tokens[idx++] || "";
      if (!tok) continue;
      const [ans, tStr, mFlag] = tok.split(":");
      if (ans && ans !== "0") answers[q.id] = ans;
      const t = Number(tStr || 0);
      if (!Number.isNaN(t) && t > 0) questionTime[q.id] = t;
      if (mFlag === "Y") marked[q.id] = true;
    }
  }
  return { answers, questionTime, marked };
}

/** Score sections identically to MMH (1/3 negative marking detection + qualifying sections). */
export function computeQuizScores(
  sectionNames: string[],
  sections: Record<string, QuizQuestion[]>,
  answers: Record<string, string>,
  sectionTime: Record<string, number>,
  qualifyingSections: string[] = []
) {
  const qualSet = new Set(qualifyingSections.map((s) => s.toLowerCase()));
  const sectionalData: Record<string, SectionScore> = {};

  let totalCorrect = 0;
  let totalWrong = 0;
  let totalMarks = 0;
  let maxTotalMarks = 0;
  let totalQuestions = 0;

  for (const sName of sectionNames) {
    const qs = sections[sName] || [];
    totalQuestions += qs.length;
    let sCor = 0;
    let sWr = 0;
    let sScore = 0;
    let sMax = 0;

    for (const q of qs) {
      const cor = Number(q.correct_score ?? 2);
      const neg = Number(q.negative_score ?? 0.5);
      sMax += cor;
      const ans = answers[q.id];
      if (ans && ans === String(q.answer)) {
        sCor++;
        sScore += cor;
      } else if (ans) {
        sWr++;
        const isThird = Math.abs(neg - cor / 3) < 0.01;
        sScore -= isThird ? cor / 3 : neg;
      }
    }

    sScore = Math.round(sScore * 100) / 100;
    sectionalData[sName] = {
      score: sScore,
      total: sMax,
      correct: sCor,
      wrong: sWr,
      unattempted: qs.length - (sCor + sWr),
      timeTaken: sectionTime[sName] || 0,
    };

    if (!qualSet.has(sName.toLowerCase())) {
      totalCorrect += sCor;
      totalWrong += sWr;
      totalMarks += sScore;
      maxTotalMarks += sMax;
    }
  }

  totalMarks = Math.round(totalMarks * 100) / 100;
  const attempted = totalCorrect + totalWrong;
  const accuracy = attempted ? ((totalCorrect / attempted) * 100).toFixed(2) : "0.00";

  return {
    totalCorrect,
    totalWrong,
    totalMarks,
    maxTotalMarks,
    totalQuestions,
    attempted,
    accuracy,
    sectionalData,
  };
}
