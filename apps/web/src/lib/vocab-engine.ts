"use client";

import type { AssembledQuiz, QuizQuestion } from "@/lib/types";

export interface VocabWordItem {
  id: string;
  no: number | string;
  w: string;
  ul?: Array<[string, number | boolean]>;
  l?: string;
  st?: number | boolean;
  r?: number;
  em?: string;
  hm?: string;
  sw?: Array<[string, number | boolean]>;
  inc?: string[];
  items?: Array<[string, string, string?]>;
  senses?: Array<[string, string?]>;
  _tId?: string;
  _tName?: string;
}

export interface VocabWordsPayload {
  meta?: { title?: string; updated?: string; sourceQuestionsAnalysed?: number };
  topics: Record<string, VocabWordItem[]>;
}

export interface VocabQuizQuestion {
  q: string;
  qh?: string;
  o: string[];
  oh?: string[];
  a: number;
  s?: string;
  tp?: string;
}

export interface VocabQuizSection {
  label: string;
  total: number;
  all: string[];
  star?: string[];
  letters?: Array<{ l: string; qids: string[] }>;
}

export interface VocabQuizPayload {
  topics: Record<string, VocabQuizSection>;
  qbank: Record<string, VocabQuizQuestion>;
}

export interface VocabMasterRecord {
  key: string;
  w: string;
  ul?: Array<[string, number | boolean]> | null;
  l: string;
  no: number | string;
  st: number;
  r: number;
  em: string;
  hm: string;
  ids: string[];
  records: Array<{ topicId: string; topicName: string; icon: string; num: string; item: VocabWordItem }>;
  quizIds: string[];
}

export interface VocabProg {
  known: Record<string, 1>;
  revise: Record<string, 1>;
}

export const VOCAB_TOPICS_META = [
  { id: "synant", num: "01", name: "Synonyms & Antonyms", icon: "🔄", desc: "A-Z words, English + Hindi meanings & bold exam similar words", quizKeys: ["syn", "ant"] },
  { id: "ows", num: "02", name: "One Word Substitution", icon: "💎", desc: "Exam definitions, Hindi meanings & repeat frequency", quizKeys: ["ows"] },
  { id: "spelling", num: "03", name: "Spelling Check", icon: "✍️", desc: "Underlined tricky letters, misspellings asked & 789 PYQs", quizKeys: ["spell"] },
  { id: "idioms", num: "04", name: "Idioms & Phrases", icon: "💬", desc: "Core idioms with simple English + Hindi meanings", quizKeys: ["idiom"] },
  { id: "homophones", num: "05", name: "Homophones", icon: "🔊", desc: "Grouped sound-alike word sets with meanings & traps", quizKeys: ["homophone"] },
  { id: "homonyms", num: "06", name: "Homonyms", icon: "🎭", desc: "Multi-meaning words tested across different contexts", quizKeys: ["homonym"] },
  { id: "phrasal", num: "07", name: "Phrasal Verbs", icon: "🔗", desc: "High-yield verb + preposition meanings & usage PYQs", quizKeys: ["phrasal"] },
] as const;

const VOCAB_PROG_KEY = "mmh_vocab_prog_v1";

export function loadVocabProg(): VocabProg {
  if (typeof window === "undefined") return { known: {}, revise: {} };
  try {
    const raw = JSON.parse(localStorage.getItem(VOCAB_PROG_KEY) || "{}");
    return {
      known: raw?.known && typeof raw.known === "object" ? raw.known : {},
      revise: raw?.revise && typeof raw.revise === "object" ? raw.revise : {},
    };
  } catch {
    return { known: {}, revise: {} };
  }
}

export function saveVocabProg(prog: VocabProg): void {
  try {
    localStorage.setItem(VOCAB_PROG_KEY, JSON.stringify(prog));
  } catch {}
}

export function getVocabItemState(id: string, prog: VocabProg): "known" | "revise" | "" {
  if (prog.known[id]) return "known";
  if (prog.revise[id]) return "revise";
  return "";
}

export function toggleVocabItemState(id: string, st: "known" | "revise", prog: VocabProg): VocabProg {
  const next: VocabProg = { known: { ...prog.known }, revise: { ...prog.revise } };
  if (st === "known") {
    if (next.known[id]) delete next.known[id];
    else {
      next.known[id] = 1;
      delete next.revise[id];
    }
  } else {
    if (next.revise[id]) delete next.revise[id];
    else {
      next.revise[id] = 1;
      delete next.known[id];
    }
  }
  saveVocabProg(next);
  return next;
}

export function getVocabEntryState(ids: string[], prog: VocabProg): "known" | "revise" | "" {
  if (ids.some((id) => prog.known[id])) return "known";
  if (ids.some((id) => prog.revise[id])) return "revise";
  return "";
}

export function toggleVocabEntryState(ids: string[], st: "known" | "revise", prog: VocabProg): VocabProg {
  if (!ids.length) return prog;
  const cur = getVocabEntryState(ids, prog);
  const next: VocabProg = { known: { ...prog.known }, revise: { ...prog.revise } };
  for (const id of ids) {
    delete next.known[id];
    delete next.revise[id];
  }
  if (st === "known" && cur !== "known") {
    for (const id of ids) next.known[id] = 1;
  } else if (st === "revise" && cur !== "revise") {
    for (const id of ids) next.revise[id] = 1;
  }
  saveVocabProg(next);
  return next;
}

export function normVocabKey(w?: string): string {
  return String(w || "")
    .toLowerCase()
    .replace(/[^\w'\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function detectWordLetter(w?: string): string {
  const m = String(w || "").match(/[A-Za-z]/);
  return m ? m[0].toUpperCase() : "A";
}

const VOCAB_IDB_NAME = "sp_vocab_cache";
const VOCAB_IDB_STORE = "datasets";
const VOCAB_CACHE_VERSION = "2026-12-16-v1";

function openVocabIdb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(VOCAB_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(VOCAB_IDB_STORE)) {
          db.createObjectStore(VOCAB_IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGetVocab<T>(key: string): Promise<T | null> {
  const db = await openVocabIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(VOCAB_IDB_STORE, "readonly");
      const req = tx.objectStore(VOCAB_IDB_STORE).get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPutVocab<T>(key: string, val: T): Promise<void> {
  const db = await openVocabIdb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(VOCAB_IDB_STORE, "readwrite");
      tx.objectStore(VOCAB_IDB_STORE).put(val, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadVocabDatasetCached<T>(kind: "words" | "quiz", url: string): Promise<T> {
  const idbKey = `${kind}:${VOCAB_CACHE_VERSION}`;
  const cached = await idbGetVocab<T>(idbKey);
  if (cached) return cached;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load Vocab ${kind} dataset`);
  const data = (await res.json()) as T;
  void idbPutVocab(idbKey, data);
  return data;
}

export function buildVocabMasterIndex(
  words: VocabWordsPayload,
  quiz?: VocabQuizPayload | null
): { byKey: Map<string, VocabMasterRecord>; list: VocabMasterRecord[] } {
  const wordsObj = words?.topics || {};
  const qbank = quiz?.qbank || {};
  const byKey = new Map<string, VocabMasterRecord>();
  const list: VocabMasterRecord[] = [];

  for (const meta of VOCAB_TOPICS_META) {
    for (const it of wordsObj[meta.id] || []) {
      const key = normVocabKey(it.w);
      if (!key) continue;
      let rec = byKey.get(key);
      if (!rec) {
        rec = {
          key,
          w: it.w,
          ul: it.ul || null,
          l: it.l || detectWordLetter(it.w),
          no: it.no,
          st: it.st ? 1 : 0,
          r: it.r || 0,
          em: it.em || "",
          hm: it.hm || "",
          ids: [],
          records: [],
          quizIds: [],
        };
        byKey.set(key, rec);
        list.push(rec);
      }
      rec.ids.push(it.id);
      rec.records.push({ topicId: meta.id, topicName: meta.name, icon: meta.icon, num: meta.num, item: it });
      if (it.ul && !rec.ul) rec.ul = it.ul;
      if (it.st) rec.st = 1;
      if ((it.r || 0) > rec.r) rec.r = it.r || 0;
      if (!rec.em && it.em) rec.em = it.em;
      if (!rec.hm && it.hm) rec.hm = it.hm;
    }
  }

  for (const rec of list) {
    for (const r of rec.records) {
      if (Array.isArray(r.item.items)) {
        for (const sub of r.item.items) {
          const sk = normVocabKey(sub?.[0]);
          if (sk && !byKey.has(sk)) byKey.set(sk, rec);
        }
      }
    }
  }

  list.sort((a, b) => a.l.localeCompare(b.l) || a.w.localeCompare(b.w, "en", { sensitivity: "base" }));

  const seen = new Set<string>();
  const linkQ = (rawTok: string, qid: string) => {
    const k = normVocabKey(rawTok);
    const entry = k ? byKey.get(k) : undefined;
    if (entry && entry.quizIds.length < 8) {
      const sig = `${entry.key}|${qid}`;
      if (!seen.has(sig)) {
        seen.add(sig);
        entry.quizIds.push(qid);
      }
    }
  };

  for (const [qid, q] of Object.entries(qbank)) {
    if (!q?.q) continue;
    if (Array.isArray(q.o) && typeof q.a === "number" && q.o[q.a]) linkQ(q.o[q.a], qid);
    const tags = q.q.match(/<(?:u|b)>([^<]+)<\/(?:u|b)>/gi) || [];
    for (const tg of tags) linkQ(tg.replace(/<[^>]+>/g, ""), qid);
    const lines = String(q.q).split(/<br\s*\/?>/i);
    const tail = lines[lines.length - 1].replace(/<[^>]+>/g, "").replace(/\[[^\]]+\]/g, "").trim();
    if (tail.length <= 45) {
      linkQ(tail, qid);
      const lastTok = tail.replace(/^.*?(?:of|for|word|synonym|antonym)\s*[:“"']?\s*/i, "").replace(/[“”"'?.:]+$/g, "").trim();
      if (lastTok && lastTok !== tail) linkQ(lastTok, qid);
    }
  }

  return { byKey, list };
}

export function vocabItemMatchesQuery(it: VocabWordItem | VocabMasterRecord, ql: string): boolean {
  if (!ql) return true;
  if ((it.w || "").toLowerCase().includes(ql) || (it.em || "").toLowerCase().includes(ql) || (it.hm || "").toLowerCase().includes(ql)) {
    return true;
  }
  const asWord = it as VocabWordItem;
  if (Array.isArray(asWord.sw) && asWord.sw.some((s) => s[0].toLowerCase().includes(ql))) return true;
  if (Array.isArray(asWord.inc) && asWord.inc.some((x) => x.toLowerCase().includes(ql))) return true;
  if (Array.isArray(asWord.items) && asWord.items.some((x) => x.join(" ").toLowerCase().includes(ql))) return true;
  if (Array.isArray(asWord.senses) && asWord.senses.some((x) => x.join(" ").toLowerCase().includes(ql))) return true;
  const asMaster = it as VocabMasterRecord;
  if (Array.isArray(asMaster.records) && asMaster.records.some((r) => vocabItemMatchesQuery(r.item, ql))) return true;
  return false;
}

export function vocabPracticeChunks(sec?: VocabQuizSection): Array<{ key: string; label: string; qids: string[] }> {
  if (!sec) return [];
  const chunks: Array<{ key: string; label: string; qids: string[] }> = [
    { key: "all", label: `📚 All (${sec.total})`, qids: sec.all || [] },
    { key: "star", label: `⭐ 4×+ High-Freq (${(sec.star || []).length})`, qids: sec.star || [] },
  ];
  if (Array.isArray(sec.letters) && sec.letters.length) {
    for (const lt of sec.letters) {
      chunks.push({ key: `L_${lt.l}`, label: `${lt.l} Words (${lt.qids.length})`, qids: lt.qids });
    }
  } else if ((sec.all || []).length > 60) {
    const all = sec.all || [];
    for (let i = 0; i < all.length; i += 50) {
      const part = all.slice(i, i + 50);
      chunks.push({ key: `P_${i / 50 + 1}`, label: `Part ${i / 50 + 1} (${i + 1}-${i + part.length})`, qids: part });
    }
  }
  return chunks;
}

export function buildVocabQuizObject(
  title: string,
  qids: string[],
  qbank: Record<string, VocabQuizQuestion>,
  subjectLabel: string
): AssembledQuiz | null {
  const list: QuizQuestion[] = [];
  qids.forEach((qid, idx) => {
    const q = qbank[qid];
    if (!q) return;
    list.push({
      id: `vq_${idx + 1}`,
      quid: qid,
      subject: subjectLabel || "English Vocab",
      topic: q.tp || subjectLabel || "Vocab Matrix",
      question: { en: q.q, hi: q.qh || q.q },
      option_1: { en: q.o?.[0] || "", hi: q.oh?.[0] || q.o?.[0] || "" },
      option_2: { en: q.o?.[1] || "", hi: q.oh?.[1] || q.o?.[1] || "" },
      option_3: { en: q.o?.[2] || "", hi: q.oh?.[2] || q.o?.[2] || "" },
      option_4: { en: q.o?.[3] || "", hi: q.oh?.[3] || q.o?.[3] || "" },
      answer: String((Number(q.a) || 0) + 1),
      solution_text: { en: q.s || "", hi: q.s || "" },
      correct_score: 2,
      negative_score: 0.5,
    });
  });

  if (!list.length) return null;
  const secName = subjectLabel || "Vocab Practice";
  return {
    meta: {
      id: "saved-custom",
      title,
      attemptsKey: "vocab",
      type: "free",
      duration_seconds: Math.max(5, Math.round(list.length * 0.72)) * 60,
      section_order: [secName],
      qualifying_sections: [],
      optional_subject: "",
    },
    sections: { [secName]: list },
  };
}

export function buildVocabWordAiContext(entry: VocabMasterRecord, qbank: Record<string, VocabQuizQuestion>) {
  const recLines = entry.records.map((r) => {
    const it = r.item;
    const parts = [`Topic: ${r.topicName} (#${it.no})`];
    if (it.em) parts.push(`Meaning: ${it.em}`);
    if (it.hm) parts.push(`Hindi: ${it.hm}`);
    if (Array.isArray(it.senses) && it.senses.length) {
      parts.push(`Senses: ${it.senses.map(([e, h]) => (h ? `${e} (${h})` : e)).join(" | ")}`);
    }
    if (Array.isArray(it.items) && it.items.length) {
      parts.push(`Pairs: ${it.items.map(([w, e, h]) => `${w}: ${e}${h ? " / " + h : ""}`).join(" | ")}`);
    }
    if (Array.isArray(it.sw) && it.sw.length) {
      parts.push(`Related: ${it.sw.slice(0, 10).map(([w]) => w).join(", ")}`);
    }
    if (Array.isArray(it.inc) && it.inc.length) {
      parts.push(`Misspellings: ${it.inc.join(", ")}`);
    }
    return `- ${parts.join(" · ")}`;
  });

  const pyqLines = (entry.quizIds || [])
    .slice(0, 3)
    .map((qid, i) => {
      const q = qbank[qid];
      if (!q?.q) return "";
      const stem = q.q.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      const ans = Array.isArray(q.o) && typeof q.a === "number" ? q.o[q.a] : "";
      return `PYQ ${i + 1}: ${stem}${ans ? ` [Ans: ${ans}]` : ""}`;
    })
    .filter(Boolean);

  const contextDigest = [
    `Target Word / Entry: ${entry.w}`,
    entry.st ? "Exam Priority: High-Frequency (4x+ repeated in SSC)" : "",
    entry.r > 0 ? `Asked Count: ${entry.r}x` : "",
    ...recLines,
    ...pyqLines,
  ]
    .filter(Boolean)
    .join("\n");

  const sysPrompt =
    `You are an expert SSC (CGL, CHSL, CPO, MTS, Steno) English Vocabulary Tutor helping a student master "${entry.w}". ` +
    "Respond concisely in clear English with Hindi meanings/hinglish memory hooks. Use clean Markdown headings (##), crisp '-' bullets, and **bold** terms.\n\n" +
    contextDigest;

  const pills = [
    {
      id: "root",
      label: "🧠 Memory Trick & Root",
      prompt: `Give a vivid memory trick/mnemonic for "${entry.w}", explain its root word/prefix/suffix etymology if applicable, and list 4-6 SSC-useful derivative or root-related words.`,
    },
    {
      id: "grammar",
      label: "📌 Collocations & Grammar",
      prompt: `Show the part of speech forms of "${entry.w}", key fixed prepositions/collocations tested in SSC Cloze & Error Spotting, and common grammar traps.`,
    },
    {
      id: "traps",
      label: "🆚 Confusing Words & Traps",
      prompt: `Contrast "${entry.w}" with easily confused lookalikes/homophones and highlight common SSC synonym-antonym distractor traps.`,
    },
    {
      id: "sentences",
      label: "📝 3 Sentences + Hindi",
      prompt: `Give 3 concise SSC-exam style example sentences using "${entry.w}" with simple Hindi translations.`,
    },
    {
      id: "drills",
      label: "🎯 3 Mini Drills",
      prompt: `Create 3 quick SSC practice mini-questions (1 synonym/antonym, 1 fill-in-the-blank/cloze, 1 usage/spelling check) for "${entry.w}" with a brief Answer Key at the bottom.`,
    },
  ];

  return {
    sysPrompt,
    externalPrompt: `${sysPrompt}\n\n${pills[0].prompt}`,
    pills,
  };
}
