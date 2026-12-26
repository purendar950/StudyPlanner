import type { AssembledQuiz, QuizQuestion } from "@/lib/types";
import type { TopicRef } from "@/lib/english-review";

export type RawQuestion = { id: string; q: string; o: string[]; a: number; s?: string; e?: string; y?: string; passage?: string };
export type Question = RawQuestion & { key: string; exam: string };
type Part = { id: string; title: string; questions: RawQuestion[] };
export type Topic = Part & { parts?: Part[] };
export type Category = { id: string; name: string; subs: Topic[] };
export type Unit = { id: string; title: string; questions: Question[] };
export type Bank = ReturnType<typeof indexTopic>;
export const emptyFilters = { term: "", year: "", exam: "", chapter: "" };
export type Filters = typeof emptyFilters;
export const testMinutes = (count: number) => Math.max(5, Math.round(count * 0.72));

export const fmt = (value: number) => value.toLocaleString("en-IN");

export function chunks<T>(list: T[], count: number) {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += count) out.push(list.slice(i, i + count));
  return out;
}

export function questionSource(q: RawQuestion) {
  const exam = (q.e || "").replace(/[:_]/g, " ").replace(/\s+/g, " ").trim()
    .replace(/^(\S+) \1\b/i, "$1");
  const title = q.e?.includes(":") ? exam.toUpperCase() : exam;
  return [title, q.y && !title.includes(q.y) ? q.y : ""].filter(Boolean).join(" · ");
}

export function passageText(text = "", jumbled = false) {
  const clean = text.replace(/\{\{(\d+)\}\}/g, "____ ($1)");
  if (!jumbled) return clean;
  const lines = clean.split("\n").map(s => s.trim()).filter(Boolean);
  if (lines.length < 2 || lines.length > 8 || /^[A-Z][.):–-]\s*/.test(lines[0])) return clean;
  return lines.map((line, i) => String.fromCharCode(65 + i) + ". " + line).join("\n");
}

const sscNames: Record<string, string> = {
  delhi_police: "Delhi Police", gd_constable: "GD Constable", ldce_steno: "LDCE Steno",
  selpost: "Selection Post", steno: "Stenographer",
};

function sourceFilters(q: RawQuestion) {
  const source = q.e?.trim() || "";
  // Comprehension sources encode exam, year and paper separately, e.g. ssc:cgl:2025:tier1.
  const code = /^ssc:([\w-]+)(?::|$)/i.exec(source)?.[1].toLowerCase();
  if (code) {
    const exam = "SSC " + (sscNames[code] ?? code.replace(/[_-]/g, " ").toUpperCase());
    return { exam, y: q.y || source.match(/:(\d{4})(?::|$)/)?.[1] };
  }
  const exam = !source ? "Unspecified" : /\bssc\b/i.test(source) ? "SSC" : "Other exams";
  return { exam, y: q.y };
}

export function indexTopic(sub: Topic) {
  const used = new Map<string, number>();
  const byKey = new Map<string, Question>();
  const examYears = new Map<string, Set<string>>();
  const add = (q: RawQuestion) => {
    // Several different Synonyms and Spelling questions share an upstream ID.
    const n = (used.get(q.id) ?? 0) + 1;
    used.set(q.id, n);
    const item = { ...q, ...sourceFilters(q), key: n === 1 ? q.id : q.id + "#" + n };
    if (!examYears.has(item.exam)) examYears.set(item.exam, new Set());
    if (item.y) examYears.get(item.exam)!.add(item.y);
    byKey.set(item.key, item);
    return item;
  };
  const units: Unit[] = (sub.parts || []).map(part => ({ ...part, questions: part.questions.map(add) }));
  const flat = sub.questions.map(add);
  const passages = sub.id === "rc" || sub.id === "cloze";
  if (passages) {
    const groups = new Map<string, Question[]>();
    for (const q of flat) {
      const cut = q.id.lastIndexOf(":");
      const group = cut > q.id.indexOf(":") ? q.id.slice(0, cut) : q.passage || q.key;
      const qs = groups.get(group) || [];
      qs.push(q);
      groups.set(group, qs);
    }
    for (const [id, questions] of groups) {
      const title = (sub.id === "rc" ? "Passage " : "Cloze ") + (units.length + 1);
      units.push({ id, title, questions });
    }
  } else {
    for (const [i, questions] of chunks(flat, 20).entries()) {
      units.push({ id: "set-" + i, title: "Set " + (i + 1), questions });
    }
  }
  const questions = units.flatMap(u => u.questions);
  const years = [...new Set(questions.map(q => q.y || "").filter(y => /^\d{4}$/.test(y)))].sort().reverse();
  const exams = [...examYears.keys()].sort();
  return { ...sub, questions, units, byKey, years, exams, examYears, passages, chapters: Boolean(sub.parts?.length) };
}

export function matchesQuestion(q: Question, term: string) {
  return [q.q, ...q.o, q.e, q.passage].some(t => t?.toLowerCase().includes(term));
}

export function filterTopic(bank: Bank, { term, exam, year, chapter }: Filters) {
  const query = term.trim().toLowerCase();
  if (!query && !exam && !year && !chapter) {
    return { filtered: false, units: bank.units, pool: bank.questions };
  }
  const units = bank.units.flatMap(unit => {
    if (chapter && unit.id !== chapter) return [];
    const byTitle = unit.title.toLowerCase().includes(query);
    const questions = unit.questions.filter(q => (!exam || q.exam === exam) && (!year || q.y === year)
      && (byTitle || matchesQuestion(q, query)));
    return questions.length ? [{ ...unit, questions }] : [];
  });
  const pool = units.flatMap(u => u.questions);
  // Flat sets are arbitrary groups of 20. Repack the matches without mixing in excluded questions.
  const cards = bank.passages || bank.chapters ? units : chunks(pool, 20).map((questions, i) => ({
    id: "filtered-" + i, title: "Set " + (i + 1), questions,
  }));
  return { filtered: true, units: cards, pool };
}

export function pickQuestions(bank: Bank, pool: Question[], limit: number) {
  if (pool.length <= limit) return pool;
  const selected = new Set(pool);
  const groups = bank.passages
    ? bank.units.map(u => u.questions.filter(q => selected.has(q))).filter(g => g.length)
    : pool.map(q => [q]);
  const result: Question[] = [];
  for (let n = groups.length; n > 0 && result.length < limit; n--) {
    const i = Math.floor(Math.random() * n);
    const group = groups[i];
    groups[i] = groups[n - 1];
    if (result.length + group.length <= limit) result.push(...group);
  }
  // A selected passage can exceed the requested size. Keep it intact.
  return result.length ? result : groups[0] ?? [];
}

export function buildQuiz(ref: TopicRef, title: string, section: string, questions: Question[]): AssembledQuiz {
  const list: QuizQuestion[] = questions.map((q, idx) => ({
    id: "ep_" + (idx + 1), quid: q.key, subject: "English PYQs", topic: section,
    question: { en: [passageText(q.passage, ref.topic === "pj"), q.q].filter(Boolean).join("\n\n"), hi: "" },
    option_1: { en: q.o[0] || "", hi: "" },
    option_2: { en: q.o[1] || "", hi: "" },
    option_3: { en: q.o[2] || "", hi: "" },
    option_4: { en: q.o[3] || "", hi: "" },
    answer: String(q.a + 1), solution_text: { en: [questionSource(q), q.s].filter(Boolean).join(" · "), hi: "" },
    correct_score: 2, negative_score: 0.5,
  }));
  return {
    meta: {
      id: "saved-custom", title, attemptsKey: "english-pyqs", englishTopic: ref, type: "free",
      duration_seconds: testMinutes(list.length) * 60,
      section_order: [section], qualifying_sections: [], optional_subject: "",
    },
    sections: { [section]: list },
  };
}
