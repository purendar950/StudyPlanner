import type { AssembledQuiz, QuizMeta, QuizQuestion, QuizSectionObject } from "./types";

export function parseOptionalGroups(meta: QuizMeta | undefined, allSectionNames: string[]): string[][] {
  if (!meta) return [];
  const nameByLower = new Map(allSectionNames.map((n) => [n.toLowerCase(), n]));

  if (Array.isArray(meta.optional_groups) && meta.optional_groups.length > 0) {
    return meta.optional_groups
      .map((grp) =>
        (Array.isArray(grp) ? grp : [])
          .map((g) => nameByLower.get(String(g).trim().toLowerCase()) || "")
          .filter(Boolean)
      )
      .filter((grp) => grp.length > 1);
  }

  const rawOpt = String(meta.optional_subject || "").trim();
  if (rawOpt) {
    const parts = rawOpt
      .split(/[/,|]+/)
      .map((s) => nameByLower.get(s.trim().toLowerCase()) || "")
      .filter(Boolean);
    if (parts.length > 1) return [parts];
  }

  return [];
}

export function getDefaultOptionalSelection(groups: string[][]): Record<number, string> {
  const out: Record<number, string> = {};
  groups.forEach((grp, idx) => {
    if (grp.length > 0) out[idx] = grp[0];
  });
  return out;
}

export function deriveOptionalSelectionFromNames(
  groups: string[][],
  presentNames: string[]
): Record<number, string> {
  const presentLower = new Set(presentNames.map((n) => n.toLowerCase()));
  const out = getDefaultOptionalSelection(groups);
  groups.forEach((grp, idx) => {
    const hit = grp.find((n) => presentLower.has(n.toLowerCase()));
    if (hit) out[idx] = hit;
  });
  return out;
}

export function getEffectiveSections(
  allSectionNames: string[],
  groups: string[][],
  selected: Record<number, string>
): string[] {
  if (groups.length === 0) return allSectionNames;
  const hidden = new Set<string>();
  groups.forEach((grp, idx) => {
    const chosen = selected[idx] || grp[0];
    for (const candidate of grp) {
      if (candidate !== chosen) hidden.add(candidate);
    }
  });
  return allSectionNames.filter((n) => !hidden.has(n));
}

export function buildSectionTimers(quiz: AssembledQuiz | null, names: string[]): Record<string, number> {
  if (!quiz) return {};
  const metaTimers = quiz.meta.section_timers || {};
  const out: Record<string, number> = {};
  for (const name of names) {
    const metaVal = Number(metaTimers[name] || 0);
    const secVal = quiz.sections[name];
    const objVal = !Array.isArray(secVal) && secVal ? Number((secVal as QuizSectionObject).time_seconds || 0) : 0;
    const sec = metaVal > 0 ? metaVal : objVal;
    if (sec > 0) out[name] = Math.round(sec);
  }
  return out;
}

/**
 * Time taken on a section-timed mock: the sum of time used in every timed
 * section (configured seconds minus seconds left). A section with no entry in
 * `left` was never opened and counts as 0.
 */
export function computeSectionTimeTaken(
  timers: Record<string, number>,
  left: Record<string, number>
): number {
  let total = 0;
  for (const [name, configured] of Object.entries(timers)) {
    const cfg = Math.max(0, Number(configured) || 0);
    if (cfg <= 0) continue;
    const rawLeft = left[name];
    const secLeft = typeof rawLeft === "number" && Number.isFinite(rawLeft) ? rawLeft : cfg;
    total += Math.min(cfg, Math.max(0, cfg - secLeft));
  }
  return Math.round(total);
}

export function countSectionStatuses(
  qs: QuizQuestion[],
  answers: Record<string, string>,
  marked: Record<string, boolean>,
  visited: Record<string, boolean>
) {
  let answered = 0;
  let notAnswered = 0;
  let markedCount = 0;
  let notVisited = 0;
  for (const q of qs) {
    const hasAns = answers[q.id] != null;
    const isMarked = Boolean(marked[q.id]);
    const isVis = Boolean(visited[q.id]);
    if (isMarked) markedCount++;
    if (hasAns) answered++;
    else if (isVis || isMarked) notAnswered++;
    else notVisited++;
  }
  return {
    total: qs.length,
    answered,
    notAnswered,
    marked: markedCount,
    notVisited,
  };
}
