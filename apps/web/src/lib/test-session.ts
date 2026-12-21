import type {
  AssembledQuiz,
  LangText,
  QuizMeta,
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
    stateName: r.stateName ?? null,
    stateRank: r.stateRank ?? null,
    stateProjectedRank: r.stateProjectedRank ?? null,
    stateTotal: r.stateTotal ?? null,
    statePercentile: r.statePercentile ?? null,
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

export interface ParsedSolutionVideo {
  kind: "youtube" | "video" | "link";
  src: string;
  href: string;
}

/** Parse and validate `solution_video` URLs for safe rendering in Solution Mode. */
export function parseSolutionVideo(raw?: string | null): ParsedSolutionVideo | null {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;

  const isRelPath = trimmed.startsWith("/") && !trimmed.startsWith("//");
  if (!isRelPath && !/^https?:\/\//i.test(trimmed)) return null;

  if (isRelPath) {
    const isMedia = /\.(mp4|webm|ogg|m4v)(\?.*)?$/i.test(trimmed);
    return { kind: isMedia ? "video" : "link", src: trimmed, href: trimmed };
  }

  try {
    const url = new URL(trimmed);
    const host = url.hostname.toLowerCase();
    let ytId = "";
    if (host === "youtu.be") {
      ytId = url.pathname.replace(/^\/+/, "").split("/")[0] || "";
    } else if (host.endsWith("youtube.com") || host.endsWith("youtube-nocookie.com")) {
      if (url.pathname === "/watch") {
        ytId = url.searchParams.get("v") || "";
      } else {
        const segs = url.pathname.split("/").filter(Boolean);
        if (segs.length >= 2 && (segs[0] === "embed" || segs[0] === "shorts" || segs[0] === "live")) {
          ytId = segs[1];
        }
      }
    }
    if (ytId && /^[A-Za-z0-9_-]{6,20}$/.test(ytId)) {
      return {
        kind: "youtube",
        src: `https://www.youtube-nocookie.com/embed/${ytId}?rel=0`,
        href: trimmed,
      };
    }

    const isDirectVideo = /\.(mp4|webm|ogg|m4v)(\?.*)?$/i.test(url.pathname);
    return {
      kind: isDirectVideo ? "video" : "link",
      src: trimmed,
      href: trimmed,
    };
  } catch {
    return null;
  }
}

/** Resolve the catalog board id (`ssc`, `railway`, `ib`, `dsssb`, `cop`) for Back navigation. */
export function resolveExamBoard(meta?: Partial<QuizMeta> | null, urlBoard?: string | null): string {
  const cleanParam = String(urlBoard || "").trim().toLowerCase();
  if (cleanParam) return cleanParam;

  const pkgRaw = meta?.pkg;
  const pkgs = (Array.isArray(pkgRaw) ? pkgRaw : pkgRaw ? [pkgRaw] : [])
    .map((p) => String(p || "").trim().toLowerCase());
  const ak = String(meta?.attemptsKey || "").trim().toLowerCase();
  const id = String(meta?.id || "").trim().toLowerCase();

  if (
    pkgs.some((p) => p === "rrb" || p === "railway") ||
    /^(rrb|ntpc|group-d|alp)/.test(ak) ||
    /^(rrb|ntpc|group-d|alp)/.test(id)
  ) {
    return "railway";
  }
  if (pkgs.includes("cop") || ak.includes("cop") || id.startsWith("upp-cop")) return "cop";
  if (pkgs.includes("ib") || ak.startsWith("ib")) return "ib";
  if (pkgs.includes("dsssb") || ak.startsWith("dsssb")) return "dsssb";
  return "ssc";
}

export interface ReleaseLockState {
  manual: boolean;
  byDate: boolean;
  date: string;
}

/** Mirror MMH Hub.lockState: "locked" or future DD-MM-YYYY / YYYY-MM-DD releaseDate. */
export function parseReleaseLock(releaseDate?: string | null, now = new Date()): ReleaseLockState {
  const rd = releaseDate != null ? String(releaseDate).trim() : "";
  if (!rd) return { manual: false, byDate: false, date: "" };
  if (rd.toLowerCase() === "locked") return { manual: true, byDate: false, date: rd };

  let target: Date | null = null;
  if (/^\d{1,2}-\d{1,2}-\d{4}$/.test(rd)) {
    const [d, m, y] = rd.split("-").map(Number);
    target = new Date(y, m - 1, d);
  } else if (/^\d{4}-\d{1,2}-\d{1,2}/.test(rd)) {
    const [y, m, d] = rd.slice(0, 10).split("-").map(Number);
    target = new Date(y, m - 1, d);
  }
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const byDate = Boolean(target && !Number.isNaN(target.getTime()) && target > today);
  return { manual: false, byDate, date: rd };
}

/** Mirror MMH pickRecommendedIndex: mock after latest completed -> first unattempted -> weakest score. */
export function pickRecommendedIndex<T extends { id: string; marks: number }>(
  items: T[],
  attempted: Record<string, { status?: string; score?: number }>
): number {
  const n = items.length;
  if (!n) return -1;
  const isSubmitted = (id: string) => {
    const a = attempted[id];
    return Boolean(a && a.status !== "in_progress");
  };
  let lastDone = -1;
  for (let i = n - 1; i >= 0; i--) {
    if (isSubmitted(items[i].id)) {
      lastDone = i;
      break;
    }
  }
  if (lastDone !== -1 && lastDone + 1 < n && !isSubmitted(items[lastDone + 1].id)) {
    return lastDone + 1;
  }
  const firstUnattempted = items.findIndex((it) => !isSubmitted(it.id));
  if (firstUnattempted !== -1) return firstUnattempted;

  let weakestIdx = -1;
  let weakestPct = Infinity;
  for (let i = 0; i < n; i++) {
    const rec = attempted[items[i].id];
    const marks = Number(items[i].marks || 0);
    if (rec && typeof rec.score === "number" && marks > 0) {
      const pct = rec.score / marks;
      if (pct < weakestPct) {
        weakestPct = pct;
        weakestIdx = i;
      }
    }
  }
  return weakestIdx !== -1 ? weakestIdx : 0;
}
