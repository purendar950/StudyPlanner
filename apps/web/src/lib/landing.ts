/**
 * Pure helpers for the signed-out landing page.
 * Exam coverage is derived from the real catalog (boards.json + <board>.json),
 * so the landing page never advertises an exam that has no mock series.
 */

export interface LandingExamInput {
  id: string;
  title: string;
  boardId?: string;
  hidden?: boolean;
  comingSoon?: boolean;
}

export interface LandingBoardInput {
  id: string;
  title: string;
  hidden?: boolean;
  comingSoon?: boolean;
}

export interface LandingExamGroup {
  boardId: string;
  board: string;
  exams: string[];
}

/** Catalog entries that are practice banks / challenges rather than a named exam. */
const NON_EXAM = /\b(PYQS?|CHAPTER|TOP QUESTIONS|CHALLENGE|BANK|PHASE)\b/i;
/** Third-party series labels inside an exam family (e.g. "PREPP COMPUTER OPERATOR 2026"). */
const SERIES_PREFIX = /^(PREPP|TWA|RWA)\b/i;

const ACRONYMS = new Set([
  "SSC", "CGL", "CHSL", "MTS", "CPO", "GD", "JE", "RRB", "NTPC", "UG", "ALP", "UP", "DP", "IB", "DSSSB", "COP", "I", "II", "III",
]);

/** "DELHI POLICE CONSTABLE" -> "Delhi Police Constable", keeping exam acronyms upper-case. */
export function prettyExamName(raw: string): string {
  const words = raw.trim().replace(/\s+/g, " ").split(" ");
  return words
    .map((w) => {
      const up = w.toUpperCase();
      if (ACRONYMS.has(up)) return up;
      if (/^\d/.test(w)) return w;
      if (up === "GROUP") return "Group";
      if (w.length === 1) return up;
      return up.charAt(0) + up.slice(1).toLowerCase();
    })
    .join(" ")
    .replace(/\bDP Head Constable\b/, "Delhi Police Head Constable");
}

/** Board title "SSC EXAMS" -> "SSC". */
export function prettyBoardName(raw: string): string {
  const t = raw.replace(/\bEXAMS?\b/i, "").trim();
  return t.length <= 6 ? t.toUpperCase() : prettyExamName(t);
}

/**
 * Group the live catalog into named exams per board for the landing page.
 * Skips hidden / coming-soon items, practice banks, duplicate names and boards without exams.
 */
export function landingExamGroups(boards: LandingBoardInput[], exams: LandingExamInput[]): LandingExamGroup[] {
  const groups: LandingExamGroup[] = [];
  for (const b of boards) {
    if (b.hidden || b.comingSoon) continue;
    const seen = new Set<string>();
    const names: string[] = [];
    for (const e of exams) {
      if (e.boardId !== b.id || e.hidden || e.comingSoon) continue;
      if (NON_EXAM.test(e.title) || SERIES_PREFIX.test(e.title.trim())) continue;
      const name = prettyExamName(e.title);
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      names.push(name);
    }
    if (names.length) groups.push({ boardId: b.id, board: prettyBoardName(b.title), exams: names });
  }
  return groups;
}

/** Fallback when the catalog cannot be read on the server (mirrors the previous static list). */
export const FALLBACK_EXAM_GROUPS: LandingExamGroup[] = [
  { boardId: "ssc", board: "SSC", exams: ["SSC CGL", "SSC CHSL", "SSC MTS", "SSC CPO", "SSC Steno", "Delhi Police Constable"] },
  { boardId: "railway", board: "Railway", exams: ["RRB NTPC", "RRB Group D", "RRB ALP", "RRB JE"] },
  { boardId: "cop", board: "Computer Operator", exams: ["UP Police Computer Operator"] },
];
