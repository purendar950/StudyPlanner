/**
 * Pure logic behind the AI Test Diagnosis modal.
 *
 * Everything here is deterministic and works without any AI call: the modal
 * turns a `buildTestAnalysis` result into a verdict, a ranked weak-topic list,
 * concept groups (from cached AI notes), a cross-mock progress view and a
 * 7-day action plan. AI is only used to classify mistakes into concepts and to
 * expand/translate the plan in the coach chat.
 */
import type { AnalyzedQuestion, TestAnalysisResult, TopicTier } from "./analysis";

export const SLOW_SEC = 45;
export const HASTY_SEC = 12;
export const HISTORY_KEY = "sp_diag_history_v1";
export const TARGET_KEY = "sp_diag_target_v1";
export const NOTES_KEY = "sp_ai_notes_v1";
const HISTORY_CAP = 40;

type KV = Pick<Storage, "getItem" | "setItem">;

function store(s?: KV | null): KV | null {
  if (s) return s;
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function readJson<T>(key: string, fallback: T, s?: KV | null): T {
  const st = store(s);
  if (!st) return fallback;
  try {
    const raw = st.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown, s?: KV | null): void {
  const st = store(s);
  if (!st) return;
  try {
    st.setItem(key, JSON.stringify(value));
  } catch {
    /* quota / private mode — diagnosis still works without persistence */
  }
}

const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

/* ------------------------------------------------------------------ */
/* Model label                                                         */
/* ------------------------------------------------------------------ */

/** "models/gemini-3.6-flash" → "gemini-3.6-flash", "@cf/meta/llama-3.1-8b" → "llama-3.1-8b". */
export function cleanModelName(model?: string | null): string {
  const m = String(model || "").trim();
  if (!m) return "auto";
  const parts = m.replace(/^models\//i, "").split("/").filter(Boolean);
  return parts[parts.length - 1] || m;
}

/* ------------------------------------------------------------------ */
/* Question-level helpers                                              */
/* ------------------------------------------------------------------ */

/** A question the student spent too long on (vs peers when known, else ≥45s). Skips never count. */
export function isSlow(q: AnalyzedQuestion): boolean {
  if (q.st === "skip") return false;
  if (q.avg && q.avg > 0) return q.t >= Math.max(20, 2 * q.avg);
  return q.t >= SLOW_SEC;
}

export function isHasty(q: AnalyzedQuestion): boolean {
  return q.st === "wrong" && q.t > 0 && q.t < HASTY_SEC;
}

/** Marks this question cost compared with getting it right. */
export function marksLost(q: AnalyzedQuestion): number {
  if (q.st === "right") return 0;
  return q.st === "wrong" ? q.cor + q.neg : q.cor;
}

export function plainText(v: unknown): string {
  const o = v as { en?: string; hi?: string } | undefined;
  const raw = typeof v === "string" ? v : o?.en || o?.hi || "";
  return raw
    .replace(/<img[^>]*>/gi, " [figure] ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

export function questionLabel(q: AnalyzedQuestion, multiSection: boolean): string {
  return multiSection ? `${q.sName} Q${q.qIdxInSec + 1}` : `Q${q.qIdxInSec + 1}`;
}

/* ------------------------------------------------------------------ */
/* Verdict                                                             */
/* ------------------------------------------------------------------ */

export interface Verdict {
  score: number;
  maxScore: number;
  scorePct: number;
  totalQ: number;
  right: number;
  wrong: number;
  skipped: number;
  attempted: number;
  attemptRate: number;
  accuracy: number;
  /** Marks deducted by negative marking. */
  negLost: number;
  /** Marks the wrong answers would have earned. */
  wrongForgone: number;
  /** Marks left on the table by not attempting. */
  skippedForgone: number;
  slowCount: number;
  /** Seconds spent beyond par on slow questions. */
  slowExtraSec: number;
  hastyWrong: number;
  hastyLost: number;
  /** Quick wins: easy-for-peers misses + hasty wrongs (whatIf projection). */
  quickWin: number;
  target: number | null;
  gap: number | null;
  /** Expected marks per extra attempt at the current accuracy. */
  marksPerAttempt: number;
  avgCor: number;
  avgNeg: number;
}

export function buildVerdict(
  a: TestAnalysisResult,
  p: { score: number; maxScore: number; target?: number | null }
): Verdict {
  const qs = a.qs;
  const right = qs.filter((q) => q.st === "right").length;
  const wrongQs = qs.filter((q) => q.st === "wrong");
  const skipQs = qs.filter((q) => q.st === "skip");
  const attempted = right + wrongQs.length;
  const accuracy = pct(right, attempted);
  const slowQs = qs.filter(isSlow);
  const hasty = qs.filter(isHasty);
  const avgCor = qs.length ? qs.reduce((s, q) => s + q.cor, 0) / qs.length : 1;
  const avgNeg = qs.length ? qs.reduce((s, q) => s + q.neg, 0) / qs.length : 0;
  const accF = attempted ? right / attempted : 0.5;
  const target = p.target != null && Number.isFinite(p.target) && p.target > 0 ? p.target : null;
  return {
    score: p.score,
    maxScore: p.maxScore,
    scorePct: p.maxScore > 0 ? r1((p.score / p.maxScore) * 100) : 0,
    totalQ: qs.length,
    right,
    wrong: wrongQs.length,
    skipped: skipQs.length,
    attempted,
    attemptRate: pct(attempted, qs.length),
    accuracy,
    negLost: r2(wrongQs.reduce((s, q) => s + q.neg, 0)),
    wrongForgone: r2(wrongQs.reduce((s, q) => s + q.cor, 0)),
    skippedForgone: r2(skipQs.reduce((s, q) => s + q.cor, 0)),
    slowCount: slowQs.length,
    slowExtraSec: Math.round(slowQs.reduce((s, q) => s + Math.max(0, q.t - (q.avg && q.avg > 0 ? q.avg : SLOW_SEC)), 0)),
    hastyWrong: hasty.length,
    hastyLost: r2(hasty.reduce((s, q) => s + q.cor + q.neg, 0)),
    quickWin: r2(Math.max(0, a.whatIf.projectedScore - p.score)),
    target,
    gap: target != null ? r2(target - p.score) : null,
    marksPerAttempt: r2(accF * avgCor - (1 - accF) * avgNeg),
    avgCor: r2(avgCor),
    avgNeg: r2(avgNeg),
  };
}

/* ------------------------------------------------------------------ */
/* Weak topics                                                         */
/* ------------------------------------------------------------------ */

export type WeakTag = "not_attempted" | "attempted_wrong" | "slow";

export const WEAK_TAG_META: Record<WeakTag, { label: string; color: string; hint: string }> = {
  not_attempted: { label: "Not attempted", color: "#f59e0b", hint: "You skipped most of it — a coverage gap, not an accuracy problem." },
  attempted_wrong: { label: "Attempted-wrong", color: "#f43f5e", hint: "You tried but got them wrong — concept gaps cost negative marks here." },
  slow: { label: "Slow", color: "#3b82f6", hint: "You know it but take too long — needs speed drills." },
};

export interface WeakTopic {
  key: string;
  name: string;
  subj: string;
  n: number;
  r: number;
  w: number;
  s: number;
  attempted: number;
  /** Accuracy on attempted questions; null when nothing was attempted. */
  acc: number | null;
  peerAcc: number | null;
  /** Marks between the topic score and its maximum. */
  recoverable: number;
  negLost: number;
  skippedMarks: number;
  wrongMarks: number;
  slowCount: number;
  avgTime: number;
  tags: WeakTag[];
  primary: WeakTag;
  tier: TopicTier;
  qs: AnalyzedQuestion[];
}

export function rankWeakTopics(a: TestAnalysisResult, limit = 12): WeakTopic[] {
  const multiSubj = new Set(a.topics.map((t) => t.subj)).size > 1;
  const out: WeakTopic[] = [];
  for (const t of a.topics) {
    const attempted = t.r + t.w;
    const acc = attempted ? Math.round((t.r / attempted) * 100) : null;
    const wrongQs = t.qs.filter((q) => q.st === "wrong");
    const negLost = r2(wrongQs.reduce((s, q) => s + q.neg, 0));
    const wrongMarks = r2(wrongQs.reduce((s, q) => s + q.cor + q.neg, 0));
    const skippedMarks = r2(t.qs.filter((q) => q.st === "skip").reduce((s, q) => s + q.cor, 0));
    const recoverable = r2(wrongMarks + skippedMarks);
    const slowCount = t.qs.filter(isSlow).length;

    const tags: WeakTag[] = [];
    if (t.n > 0 && t.s / t.n >= 0.5) tags.push("not_attempted");
    if (t.w > 0 && acc != null && (acc < 75 || (t.others != null && acc < t.others - 5))) tags.push("attempted_wrong");
    if (attempted > 0 && slowCount >= Math.max(1, Math.ceil(attempted * 0.3))) tags.push("slow");
    if (!tags.length || recoverable <= 0) continue;

    let primary: WeakTag = tags[0];
    if (tags.includes("not_attempted") && tags.includes("attempted_wrong")) {
      primary = skippedMarks >= wrongMarks ? "not_attempted" : "attempted_wrong";
    }
    out.push({
      key: t.key,
      name: t.topic,
      subj: multiSubj ? t.subj : "",
      n: t.n,
      r: t.r,
      w: t.w,
      s: t.s,
      attempted,
      acc,
      peerAcc: t.others,
      recoverable,
      negLost,
      skippedMarks,
      wrongMarks,
      slowCount,
      avgTime: t.avgTime,
      tags,
      primary,
      tier: t.status,
      qs: t.qs,
    });
  }
  out.sort((x, y) => y.recoverable - x.recoverable || (x.acc ?? -1) - (y.acc ?? -1) || y.n - x.n);
  return out.slice(0, limit);
}

/* ------------------------------------------------------------------ */
/* Sections                                                            */
/* ------------------------------------------------------------------ */

export interface SectionStat {
  name: string;
  n: number;
  r: number;
  w: number;
  s: number;
  attempted: number;
  acc: number | null;
  score: number;
  max: number;
  timeSec: number;
}

export function sectionStats(a: TestAnalysisResult): SectionStat[] {
  const m = new Map<string, SectionStat>();
  for (const q of a.qs) {
    const s =
      m.get(q.sName) ||
      ({ name: q.sName, n: 0, r: 0, w: 0, s: 0, attempted: 0, acc: null, score: 0, max: 0, timeSec: 0 } as SectionStat);
    s.n++;
    s.max += q.cor;
    s.timeSec += q.t;
    if (q.st === "right") {
      s.r++;
      s.score += q.cor;
    } else if (q.st === "wrong") {
      s.w++;
      s.score -= q.neg;
    } else s.s++;
    m.set(q.sName, s);
  }
  return Array.from(m.values()).map((s) => {
    const attempted = s.r + s.w;
    return { ...s, attempted, acc: attempted ? pct(s.r, attempted) : null, score: r2(s.score), max: r2(s.max) };
  });
}

/* ------------------------------------------------------------------ */
/* Exam family + target score                                          */
/* ------------------------------------------------------------------ */

const MONTHS = /\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)\b/g;

const GENERIC_KEYS = new Set(["default", "ai-builder", "mistakes", "custom", "saved", "saved-custom"]);

/** Groups mocks of the same exam: "UP Police Computer Operator (13 December 2026)" → "up police computer operator". */
export function examFamily(title: string, examKey?: string | null): string {
  const key = String(examKey || "").trim().toLowerCase();
  if (key && !GENERIC_KEYS.has(key)) return `k:${key}`;
  const fam = String(title || "")
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(MONTHS, " ")
    .replace(/\b(full|mock|test|set|paper|shift|practice|no|series|part)\b/g, " ")
    .replace(/[0-9]+(st|nd|rd|th)?/g, " ")
    .replace(/[^a-z\u0900-\u097f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return `t:${fam || "general"}`;
}

export function loadTarget(family: string, s?: KV | null): number | null {
  const map = readJson<Record<string, number>>(TARGET_KEY, {}, s);
  const v = Number(map[family]);
  return Number.isFinite(v) && v > 0 ? v : null;
}

export function saveTarget(family: string, value: number | null, s?: KV | null): void {
  const map = readJson<Record<string, number>>(TARGET_KEY, {}, s);
  if (value == null || !Number.isFinite(value) || value <= 0) delete map[family];
  else map[family] = r2(value);
  writeJson(TARGET_KEY, map, s);
}

/* ------------------------------------------------------------------ */
/* Cross-mock history                                                  */
/* ------------------------------------------------------------------ */

export interface MockSummary {
  id: string;
  quizId: string;
  title: string;
  family: string;
  date: number;
  score: number;
  max: number;
  acc: number;
  attemptRate: number;
  negLost: number;
  /** topic name → [right, wrong, skipped] */
  topics: Record<string, [number, number, number]>;
}

export function summarizeAttempt(params: {
  analysis: TestAnalysisResult;
  verdict: Verdict;
  quizId: string;
  runKey: string | number;
  title: string;
  family: string;
  date: number;
}): MockSummary {
  const topics: Record<string, [number, number, number]> = {};
  for (const t of params.analysis.topics) {
    const prev = topics[t.topic] || [0, 0, 0];
    topics[t.topic] = [prev[0] + t.r, prev[1] + t.w, prev[2] + t.s];
  }
  return {
    id: `${params.quizId || params.title}#${params.runKey}`,
    quizId: params.quizId,
    title: params.title,
    family: params.family,
    date: params.date,
    score: r2(params.verdict.score),
    max: params.verdict.maxScore,
    acc: params.verdict.accuracy,
    attemptRate: params.verdict.attemptRate,
    negLost: params.verdict.negLost,
    topics,
  };
}

export function loadHistory(s?: KV | null): MockSummary[] {
  const list = readJson<unknown>(HISTORY_KEY, [], s);
  return Array.isArray(list) ? (list.filter((x) => x && typeof x === "object" && "id" in x) as MockSummary[]) : [];
}

/** Insert or replace (same quiz + run) and keep the newest HISTORY_CAP entries. */
export function saveHistoryEntry(entry: MockSummary, s?: KV | null): MockSummary[] {
  const next = loadHistory(s).filter((x) => x.id !== entry.id);
  next.push(entry);
  next.sort((a, b) => a.date - b.date);
  const capped = next.slice(-HISTORY_CAP);
  writeJson(HISTORY_KEY, capped, s);
  return capped;
}

export function topicWeakIn(rws: [number, number, number]): boolean {
  const [r, w, sk] = rws;
  const n = r + w + sk;
  if (!n) return false;
  const att = r + w;
  return att === 0 || sk / n >= 0.5 || r / att < 0.5;
}

export interface ProgressInsight {
  mocks: MockSummary[];
  scorePctDelta: number | null;
  accDelta: number | null;
  attemptDelta: number | null;
  recurring: Array<{ topic: string; weakIn: number; of: number }>;
  bestScorePct: number | null;
}

export function buildProgress(all: MockSummary[], family: string, window = 8): ProgressInsight {
  const mocks = all.filter((m) => m.family === family).sort((a, b) => a.date - b.date).slice(-window);
  const last = mocks[mocks.length - 1];
  const prev = mocks[mocks.length - 2];
  const sp = (m: MockSummary) => (m.max > 0 ? (m.score / m.max) * 100 : 0);
  const recent = mocks.slice(-5);
  const counts = new Map<string, { weakIn: number; of: number }>();
  for (const m of recent) {
    for (const [topic, rws] of Object.entries(m.topics || {})) {
      const c = counts.get(topic) || { weakIn: 0, of: 0 };
      c.of++;
      if (topicWeakIn(rws)) c.weakIn++;
      counts.set(topic, c);
    }
  }
  const recurring = Array.from(counts.entries())
    .filter(([, c]) => c.weakIn >= 2)
    .map(([topic, c]) => ({ topic, weakIn: c.weakIn, of: recent.length }))
    .sort((a, b) => b.weakIn - a.weakIn || a.topic.localeCompare(b.topic));
  return {
    mocks,
    scorePctDelta: last && prev ? r1(sp(last) - sp(prev)) : null,
    accDelta: last && prev ? last.acc - prev.acc : null,
    attemptDelta: last && prev ? last.attemptRate - prev.attemptRate : null,
    recurring,
    bestScorePct: mocks.length ? r1(Math.max(...mocks.map(sp))) : null,
  };
}

/* ------------------------------------------------------------------ */
/* AI concept notes                                                    */
/* ------------------------------------------------------------------ */

export const CAUSES = ["Concept gap", "Misread", "Mixed up", "Calculation", "Recall", "Not attempted", "Too slow"] as const;
export type Cause = (typeof CAUSES)[number];

export interface ConceptNote {
  cause: Cause;
  concept: string;
  why: string;
  fix: string;
  topic?: string;
}

export function normalizeCause(raw: unknown): Cause {
  const s = String(raw || "").toLowerCase();
  if (/misread|read|question.*(wrong|not)|overlook/.test(s)) return "Misread";
  if (/mix|confus|similar|interchang/.test(s)) return "Mixed up";
  if (/calc|arith|comput|silly/.test(s)) return "Calculation";
  if (/recall|memor|forgot|fact/.test(s)) return "Recall";
  if (/not attempt|skip|unattempt/.test(s)) return "Not attempted";
  if (/slow|time/.test(s)) return "Too slow";
  return "Concept gap";
}

function stripFences(s: string): string {
  return s.replace(/```(?:json|JSON)?/g, "").trim();
}

function tryParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    const repaired = s
      .replace(/[\u201c\u201d]/g, '"')
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/,\s*([\]}])/g, "$1")
      .replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)\s*:/g, '$1"$2":');
    try {
      return JSON.parse(repaired);
    } catch {
      return undefined;
    }
  }
}

/**
 * Robustly pulls an array of objects out of a model reply: tolerates code
 * fences, prose around the JSON, trailing commas, smart quotes, unquoted keys,
 * `{ "items": [...] }` wrappers and — as a last resort — loose `{...}` objects.
 */
export function parseAiJsonArray(reply: string): Array<Record<string, unknown>> {
  const text = stripFences(String(reply || ""));
  const asList = (v: unknown): Array<Record<string, unknown>> | null => {
    if (Array.isArray(v)) return v.filter((x) => x && typeof x === "object") as Array<Record<string, unknown>>;
    if (v && typeof v === "object") {
      const arr = Object.values(v as Record<string, unknown>).find(Array.isArray);
      if (arr) return asList(arr);
      return [v as Record<string, unknown>];
    }
    return null;
  };
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start >= 0 && end > start) {
    const got = asList(tryParse(text.slice(start, end + 1)));
    if (got && got.length) return got;
  }
  const whole = asList(tryParse(text));
  if (whole && whole.length) return whole;
  const objs: Array<Record<string, unknown>> = [];
  const re = /\{[^{}]*\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const o = tryParse(m[0]);
    if (o && typeof o === "object" && !Array.isArray(o)) objs.push(o as Record<string, unknown>);
  }
  return objs;
}

/** Maps parsed AI items back onto the batch (by `n`, else by position). */
export function notesFromAiItems(items: Array<Record<string, unknown>>, batchSize: number): Array<{ idx: number; note: ConceptNote }> {
  const used = new Set<number>();
  const out: Array<{ idx: number; note: ConceptNote }> = [];
  items.forEach((x, pos) => {
    const n = Number(x.n ?? x.q ?? x.id ?? x.question);
    const free = (i: number) => i >= 0 && i < batchSize && !used.has(i);
    let idx = Number.isFinite(n) && free(n - 1) ? n - 1 : pos;
    if (!free(idx)) idx = Array.from({ length: batchSize }, (_, i) => i).find(free) ?? -1;
    if (!free(idx)) return;
    const concept = String(x.concept ?? x.topic ?? "").trim();
    if (!concept) return;
    used.add(idx);
    out.push({
      idx,
      note: {
        cause: normalizeCause(x.cause),
        concept: concept.slice(0, 120),
        why: String(x.why ?? x.reason ?? "").trim().slice(0, 240),
        fix: String(x.fix ?? x.rule ?? x.remember ?? "").trim().slice(0, 240),
      },
    });
  });
  return out;
}

export function noteKey(q: AnalyzedQuestion): string {
  return `${q.id}:${q.my || ""}`;
}

export function loadNotes(s?: KV | null): Record<string, ConceptNote> {
  const v = readJson<Record<string, ConceptNote>>(NOTES_KEY, {}, s);
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
}

export function saveNotes(notes: Record<string, ConceptNote>, s?: KV | null): void {
  writeJson(NOTES_KEY, notes, s);
}

export function conceptKey(concept: string): string {
  return String(concept || "")
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f]+/g, " ")
    .replace(/\b(the|of|a|an|and|in|on|to|for|its|their)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface ConceptGroup {
  key: string;
  concept: string;
  topic: string;
  cause: Cause;
  causes: Partial<Record<Cause, number>>;
  why: string;
  fix: string;
  qs: AnalyzedQuestion[];
  marksLost: number;
}

export function groupConcepts(qs: AnalyzedQuestion[], notes: Record<string, ConceptNote>): ConceptGroup[] {
  const m = new Map<string, ConceptGroup>();
  for (const q of qs) {
    const note = notes[noteKey(q)];
    if (!note) continue;
    const key = `${q.topic.toLowerCase()}|${conceptKey(note.concept)}`;
    const g =
      m.get(key) ||
      ({ key, concept: note.concept, topic: q.topic, cause: note.cause, causes: {}, why: note.why, fix: note.fix, qs: [], marksLost: 0 } as ConceptGroup);
    g.causes[note.cause] = (g.causes[note.cause] || 0) + 1;
    if (!g.fix && note.fix) g.fix = note.fix;
    if (!g.why && note.why) g.why = note.why;
    g.qs.push(q);
    g.marksLost = r2(g.marksLost + marksLost(q));
    m.set(key, g);
  }
  const groups = Array.from(m.values());
  for (const g of groups) {
    g.cause = (Object.entries(g.causes).sort((a, b) => (b[1] || 0) - (a[1] || 0))[0]?.[0] as Cause) || g.cause;
  }
  return groups.sort((a, b) => b.qs.length - a.qs.length || b.marksLost - a.marksLost);
}

/** Questions worth sending to the AI, most valuable first: wrong → slow-but-right → skipped. */
export function questionsToDiagnose(a: TestAnalysisResult): { wrong: AnalyzedQuestion[]; slow: AnalyzedQuestion[]; skipped: AnalyzedQuestion[] } {
  return {
    wrong: a.qs.filter((q) => q.st === "wrong"),
    slow: a.qs.filter((q) => q.st === "right" && isSlow(q)),
    skipped: a.qs.filter((q) => q.st === "skip"),
  };
}

export function questionDetail(q: AnalyzedQuestion, label: string): string {
  const opts = [q.q.option_1, q.q.option_2, q.q.option_3, q.q.option_4, q.q.option_5].map(plainText);
  const mine = q.my ? opts[Number(q.my) - 1] || q.my : "Not answered";
  const right = opts[q.ans - 1] || String(q.ans);
  const status = q.st === "skip" ? "SKIPPED" : q.st === "wrong" ? "WRONG" : "RIGHT but slow";
  return [
    `${label} | ${q.topic} | ${status} | ${q.t}s${q.avg ? ` (peer avg ${q.avg}s)` : ""}${q.pc != null ? ` | ${q.pc}% of peers right` : ""}`,
    `Question: ${plainText(q.q.question)}${q.q.question_image ? " [has a figure you cannot see]" : ""}`,
    `Options: ${opts.filter(Boolean).map((o, i) => `${i + 1}) ${o}`).join("; ")}`,
    `Student chose: ${mine} | Correct: ${right}`,
    `Solution: ${plainText(q.q.solution_text).slice(0, 260)}`,
  ].join("\n");
}

export const CONCEPT_SYSTEM_PROMPT =
  'You are an SSC/RRB/UP Police exam coach. Classify each question the student missed. Reply with ONLY a JSON array, one object per question: {"n": question number in this message starting at 1, "cause": one of "Concept gap","Misread","Mixed up","Calculation","Recall","Not attempted","Too slow", "concept": the specific underlying concept in 2-6 words (reuse the same wording for questions that test the same concept), "why": one short sentence (say "likely" when inferring), "fix": a one-line rule, fact or formula to remember}. Plain text values, no markdown, no LaTeX.';

/* ------------------------------------------------------------------ */
/* 7-day action plan                                                   */
/* ------------------------------------------------------------------ */

export interface PlanTask {
  text: string;
  mins: number;
}
export interface PlanDay {
  day: number;
  title: string;
  focus: string;
  tasks: PlanTask[];
}
export interface AttemptStrategy {
  order: string[];
  rules: string[];
}
export interface ActionPlan {
  days: PlanDay[];
  strategy: AttemptStrategy;
  headline: string;
}

function learnTasks(t: WeakTopic): PlanTask[] {
  if (t.primary === "not_attempted") {
    return [
      { text: `Learn ${t.name} from basics — short notes + one lesson; write 5 key facts/formulas`, mins: 45 },
      { text: `Solve 20 easy ${t.name} questions untimed; read every solution`, mins: 40 },
    ];
  }
  if (t.primary === "slow") {
    return [
      { text: `Collect shortcuts/tricks for ${t.name}; redo this mock's ${t.slowCount} slow question${t.slowCount === 1 ? "" : "s"}`, mins: 30 },
      { text: `Timed sprint: 15 ${t.name} questions at ≤ 40s each`, mins: 15 },
    ];
  }
  return [
    { text: `Revise the concepts behind your ${t.w} wrong answer${t.w === 1 ? "" : "s"} in ${t.name}; write a one-line rule for each`, mins: 35 },
    { text: `Drill 25 ${t.name} questions — aim for ≥ 80% accuracy before speed`, mins: 40 },
  ];
}

function drillTask(t: WeakTopic): PlanTask {
  return t.primary === "slow"
    ? { text: `Speed drill: 20 ${t.name} questions in 13 minutes`, mins: 15 }
    : { text: `Timed drill: 25 ${t.name} questions, target ≥ 80% accuracy`, mins: 25 };
}

export function buildAttemptStrategy(v: Verdict, sections: SectionStat[], weak: WeakTopic[]): AttemptStrategy {
  const blank = sections.filter((s) => s.attempted === 0 && s.n > 0);
  const attempted = sections.filter((s) => s.attempted > 0).sort((a, b) => (b.acc ?? 0) - (a.acc ?? 0) || a.n - b.n);
  const order = sections.length > 1 ? [...attempted, ...blank].map((s) => s.name) : [];
  const rules: string[] = [];
  if (order.length > 1) rules.push(`Start with your most accurate section (${order[0]}) to bank sure marks early.`);
  for (const s of blank) {
    rules.push(`You left ${s.name} completely blank (${s.max} marks). Give it a fixed slot and attempt every question you are sure of — don't leave it untouched.`);
  }
  const ratio = v.avgCor > 0 ? v.avgNeg / v.avgCor : 0;
  if (ratio === 0) rules.push("No negative marking in this exam — never leave a question blank at the end.");
  else if (ratio <= 0.26) rules.push(`Negative marking is ${v.avgNeg} per wrong: attempt when you can eliminate at least 1–2 options; skip pure blind guesses.`);
  else rules.push(`Negative marking is heavy (${v.avgNeg} per wrong): attempt only when you can narrow it down to 2 options.`);
  if (v.hastyWrong >= 2) rules.push(`${v.hastyWrong} answers marked in under ${HASTY_SEC}s were wrong (−${v.hastyLost} marks). Read "NOT / EXCEPT / incorrect" and all options before marking.`);
  if (v.slowCount >= 3) rules.push(`${v.slowCount} questions ate extra time. If stuck after ~45s, mark for review and move on.`);
  if (v.attempted > 0 && v.accuracy < 60) rules.push(`Accuracy on attempted is ${v.accuracy}%: attempt fewer, surer questions until accuracy is ≥ 75%.`);
  else if (v.accuracy >= 75 && v.attemptRate < 70) rules.push(`Accuracy is good (${v.accuracy}%) but you attempted only ${v.attemptRate}%. Push to ${Math.min(95, v.attemptRate + 15)}% attempts.`);
  if (v.gap != null && v.gap > 0 && v.marksPerAttempt > 0) {
    const need = Math.ceil(v.gap / v.marksPerAttempt);
    rules.push(`To reach your target you need +${v.gap} marks ≈ ${need} more attempt${need === 1 ? "" : "s"} at your current accuracy (or fix the weak topics first).`);
  }
  const notAtt = weak.filter((w) => w.primary === "not_attempted").slice(0, 2).map((w) => w.name);
  if (notAtt.length && !blank.length) rules.push(`Don't skip ${notAtt.join(" and ")} wholesale next time — attempt at least the direct, fact-based ones.`);
  return { order, rules };
}

export function buildActionPlan(input: { weak: WeakTopic[]; verdict: Verdict; sections: SectionStat[] }): ActionPlan {
  const { weak, verdict, sections } = input;
  const strategy = buildAttemptStrategy(verdict, sections, weak);
  const top = weak.slice(0, 3);
  const review: PlanTask = { text: "Revise yesterday's one-line rules and mistakes (spaced repetition)", mins: 15 };
  const mistakes: PlanTask = {
    text: `Redo all ${verdict.wrong} wrong answer${verdict.wrong === 1 ? "" : "s"} of this mock without looking at solutions`,
    mins: Math.min(60, Math.max(20, verdict.wrong * 2)),
  };

  if (!top.length) {
    const days: PlanDay[] = [
      { day: 1, title: "Mistake review", focus: "This mock", tasks: [mistakes] },
      { day: 2, title: "Speed", focus: "Mixed", tasks: [{ text: "Sectional test at 10% less time than allowed", mins: 30 }, review] },
      { day: 3, title: "Mixed practice", focus: "All sections", tasks: [{ text: "50 mixed questions, timed", mins: 40 }, review] },
      { day: 4, title: "Revision", focus: "Formulas & facts", tasks: [{ text: "Revise formula / fact sheets for every section", mins: 40 }, review] },
      { day: 5, title: "Previous year paper", focus: "Exam pattern", tasks: [{ text: "Solve one previous-year paper section-wise", mins: 60 }] },
      { day: 6, title: "Light revision", focus: "Weak spots", tasks: [review, { text: "Re-attempt questions marked for review", mins: 30 }] },
      { day: 7, title: "Full mock", focus: "Exam simulation", tasks: [{ text: "Full mock with the attempt strategy, then run this diagnosis again", mins: 120 }] },
    ];
    return { days, strategy, headline: "No major weak topic — keep accuracy high and build speed." };
  }

  const T = (i: number) => top[i % top.length];
  const days: PlanDay[] = [
    { day: 1, title: "Fix the biggest leak", focus: T(0).name, tasks: learnTasks(T(0)) },
    { day: 2, title: top.length > 1 ? "Second weak topic" : "Practice", focus: T(1).name, tasks: [...(top.length > 1 ? learnTasks(T(1)) : [drillTask(T(1))]), review] },
    { day: 3, title: top.length > 2 ? "Third weak topic" : "Consolidate", focus: T(2).name, tasks: [...(top.length > 2 ? learnTasks(T(2)) : [drillTask(T(2))]), review] },
    { day: 4, title: "Mistake notebook", focus: "This mock", tasks: [mistakes, drillTask(T(0))] },
    {
      day: 5,
      title: "Mixed timed drill",
      focus: top.slice(0, 3).map((t) => t.name).join(" + "),
      tasks: [{ text: `40 mixed questions from ${top.map((t) => t.name).join(", ")} in 30 minutes`, mins: 30 }, review],
    },
    {
      day: 6,
      title: "Sectional test",
      focus: T(0).subj || T(0).name,
      tasks: [
        { text: `Sectional test on ${T(0).subj || T(0).name}; apply the attempt rules below`, mins: 40 },
        { text: "Analyse it: every wrong answer gets a one-line rule", mins: 20 },
      ],
    },
    {
      day: 7,
      title: "Full mock",
      focus: "Exam simulation",
      tasks: [
        { text: "Full mock under exam conditions, following the next-mock strategy", mins: 120 },
        { text: "Open AI Diagnosis again to compare with this mock", mins: 15 },
      ],
    },
  ];
  const lead = top[0];
  const headline =
    lead.primary === "not_attempted"
      ? `Start with ${lead.name}: you skipped it, so it's worth up to +${lead.recoverable} marks.`
      : lead.primary === "slow"
        ? `Start with ${lead.name}: you know it but are slow there.`
        : `Start with ${lead.name}: wrong answers there cost you ${lead.recoverable} marks.`;
  return { days, strategy, headline };
}

/* ------------------------------------------------------------------ */
/* Coach digest                                                        */
/* ------------------------------------------------------------------ */

export function buildCoachDigest(input: {
  title: string;
  verdict: Verdict;
  weak: WeakTopic[];
  sections: SectionStat[];
  concepts: ConceptGroup[];
  progress: ProgressInsight;
  plan: ActionPlan;
  peerAvgScore?: number | null;
  topperScore?: number | null;
}): string {
  const { title, verdict: v, weak, sections, concepts, progress, plan } = input;
  const lines: string[] = [];
  lines.push(`TEST: ${title}`);
  lines.push(
    `SCORE: ${v.score}/${v.maxScore} (${v.scorePct}%) | Right ${v.right}, Wrong ${v.wrong}, Skipped ${v.skipped} of ${v.totalQ} | Attempt rate ${v.attemptRate}% | Accuracy on attempted ${v.accuracy}%`
  );
  if (v.target != null) lines.push(`STUDENT TARGET: ${v.target} (gap ${v.gap! > 0 ? `+${v.gap} needed` : "target met"})`);
  if (input.peerAvgScore != null) lines.push(`PEER AVERAGE SCORE: ${input.peerAvgScore}${input.topperScore != null ? ` | Topper ${input.topperScore}` : ""}`);
  lines.push(
    `MARKS LOST: negative marking −${v.negLost}, wrong answers forgone ${v.wrongForgone}, not attempted ${v.skippedForgone} | Hasty wrongs (<${HASTY_SEC}s) ${v.hastyWrong} | Slow questions ${v.slowCount} | Quick-win recoverable +${v.quickWin}`
  );
  if (sections.length > 1) {
    lines.push(
      "SECTIONS:\n" +
        sections
          .map((s) => `- ${s.name}: ${s.score}/${s.max}, attempted ${s.attempted}/${s.n}, accuracy ${s.acc == null ? "n/a (not attempted)" : `${s.acc}%`}`)
          .join("\n")
    );
  }
  if (weak.length) {
    lines.push(
      "WEAK TOPICS (ranked by marks at stake):\n" +
        weak
          .slice(0, 8)
          .map(
            (t) =>
              `- ${t.name}: ${t.tags.map((x) => WEAK_TAG_META[x].label).join(", ")} | attempted ${t.attempted}/${t.n}, accuracy ${t.acc == null ? "n/a" : `${t.acc}%`}${t.peerAcc != null ? ` (peers ${t.peerAcc}%)` : ""} | up to +${t.recoverable} marks`
          )
          .join("\n")
    );
  }
  if (concepts.length) {
    lines.push(
      "CONCEPT GAPS (AI-classified):\n" +
        concepts
          .slice(0, 10)
          .map((c) => `- ${c.concept} [${c.topic}, ${c.cause}, ${c.qs.length} Q]${c.fix ? ` — rule: ${c.fix}` : ""}`)
          .join("\n")
    );
  }
  if (progress.mocks.length > 1) {
    lines.push(
      `PROGRESS (last ${progress.mocks.length} mocks, oldest→newest): scores ${progress.mocks.map((m) => `${m.score}/${m.max}`).join(", ")}; accuracy ${progress.mocks.map((m) => `${m.acc}%`).join(", ")}`
    );
    if (progress.recurring.length) {
      lines.push(`RECURRING WEAK TOPICS: ${progress.recurring.slice(0, 6).map((r) => `${r.topic} (weak in ${r.weakIn} of ${r.of})`).join(", ")}`);
    }
  } else lines.push("PROGRESS: first diagnosed mock in this exam — no trend yet.");
  lines.push(
    "CURRENT 7-DAY PLAN:\n" + plan.days.map((d) => `Day ${d.day} (${d.focus}): ${d.tasks.map((t) => t.text).join("; ")}`).join("\n")
  );
  if (plan.strategy.rules.length) lines.push("NEXT-MOCK RULES:\n" + plan.strategy.rules.map((r) => `- ${r}`).join("\n"));
  return lines.join("\n\n");
}

export const COACH_SYSTEM_PREFIX =
  "You are an expert mentor for Indian government job exams (SSC, RRB, UP Police, banking). The student wants to find weak topics and concept gaps from this mock and improve enough to get selected. Be honest and specific: use the exact numbers below, prioritise by marks at stake, and end with concrete next actions. Distinguish questions the student skipped (coverage gap) from questions answered wrong (concept gap). Use short headings and bullet points.\n\n";
