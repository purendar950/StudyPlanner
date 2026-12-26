import { getLocalProfile } from "./supabase";
import type { QuizMeta, QuizQuestion, TestInterfaceMode, TestRunMode } from "./types";

export type TopicRef = { category: string; topic: string };
export type PracticeRun = { title: string; keys: string[]; at: number; picks: Record<string, number> };
export type EnglishProgress = {
  saved: Record<string, boolean>;
  // A choice is zero-based. -1 means explicitly skipped. Missing means unseen.
  choices: Record<string, number>;
  run?: PracticeRun;
  paused?: { title: string; timed: boolean; keys: string[]; iface?: TestInterfaceMode; runMode?: TestRunMode; mins?: number };
  history: { time: number; title: string; right: number; wrong: number; skipped: number; keys: string[] }[];
};

export function reviewKey(ref: TopicRef) {
  return ["sp_english_v1", getLocalProfile()?.id || "guest", ref.category, ref.topic].join(":");
}

export function readEnglishProgress(key: string): EnglishProgress {
  const empty: EnglishProgress = { saved: {}, choices: {}, history: [] };
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    if (value?.saved && value?.choices && Array.isArray(value.history)) return value;
  } catch { /* The reader also works with storage disabled. */ }
  return empty;
}

export function storeEnglishProgress(key: string, value: EnglishProgress) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch { return false; }
}

export function englishBackPath(meta?: QuizMeta, review = false) {
  const ref = meta?.englishTopic;
  if (meta?.attemptsKey !== "english-pyqs" || !ref ||
      !["vocabulary", "grammar", "comprehension"].includes(ref.category) || !/^[a-z0-9-]+$/.test(ref.topic)) return null;
  return "/english-pyqs/" + ref.category + "/" + ref.topic + (review ? "#review" : "#tests");
}

export function recordEnglishTest(meta: QuizMeta, sections: Record<string, QuizQuestion[]>, answers: Record<string, string>, time: number) {
  if (!meta.englishTopic || !englishBackPath(meta)) return;
  const key = reviewKey(meta.englishTopic);
  const data = readEnglishProgress(key);
  delete data.paused;
  const entry = { time, title: meta.title, right: 0, wrong: 0, skipped: 0, keys: [] as string[] };
  for (const q of Object.values(sections).flat()) {
    const pick = answers[q.id];
    data.choices[q.quid] = pick ? Number(pick) - 1 : -1;
    if (!pick) entry.skipped++;
    else if (pick === q.answer) entry.right++;
    else entry.wrong++;
    entry.keys.push(q.quid);
  }
  data.history = [entry, ...data.history].slice(0, 10);
  storeEnglishProgress(key, data);
}
