import type { AssembledQuiz, QuizQuestion } from "@/lib/types";
import { articles, type Article } from "./daily-editions";
import { escapeHtml, getDateLabels } from "./monthly-utils";

export type QuizMonth = { month: string; count: number };
export type NewsScope = { months: QuizMonth[]; section?: string; articleIds?: string[] };

function shuffle<T>(items: T[]) {
  for (let i = items.length - 1; i > 0; --i) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[j], items[i]] = [items[i], items[j]];
  }
  return items;
}

// Draw across months before taking a second question from the same month.
// Article IDs keep keyword searches exact, even for a one-result search.
export function sampleNews(scope: NewsScope, limit: number) {
  const ids = scope.articleIds && new Set(scope.articleIds);
  const buckets = new Map(scope.months.map(m => [m.month, [] as Article[]]));
  for (const item of articles) {
    if (scope.section && item.topicSlug !== scope.section) continue;
    if (ids && !ids.has(item.id)) continue;
    buckets.get(item.newsMonth)?.push(item);
  }
  if (scope.months.some(m => buckets.get(m.month)?.length !== m.count)) {
    throw Error("The archive has changed. Refresh the results before starting a quiz.");
  }
  const groups = shuffle(Array.from(buckets.values()).map(shuffle));
  const selected: Article[] = [];
  while (selected.length < limit && groups.length) {
    for (let i = groups.length - 1; i >= 0 && selected.length < limit; i--) {
      const next = groups[i].pop();
      if (next) selected.push(next);
      if (!groups[i].length) groups.splice(i, 1);
    }
  }
  return selected;
}

// A topic quiz must test a fact, since asking for the topic would give away
// the answer. Mask a name or key term verbatim, never invent a news claim.
const ignore = /^(?:A|An|The|At|In|From|As|On|With|For|After|This|It|By|To|And|India|Indian|January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)$/;
function target(summary: string) {
  const names = summary.match(/\b[A-Z][A-Za-z0-9]+(?:[- ][A-Z][A-Za-z0-9]+)*\b/g) ?? [];
  const candidates = names.map(name => name.replace(/^(?:The|An|In|At|On|By|From|For|As|After|With|To|And) /,""))
    .filter(name => name.length >= 3 && name.length<=65 && !ignore.test(name) &&
      summary.indexOf(name) === summary.lastIndexOf(name));
  const acronym = candidates.find(n => /^[A-Z]{3,}$/.test(n) && !summary.includes("("+n+")"));
  const phrase = candidates.find(n => n.includes(" "));
  const name = candidates.find(n => n.length >= 5 && !n.includes(" "));
  if (acronym) return { answer: acronym, kind: "agency" };
  if (phrase) return { answer: phrase, kind: "phrase" };
  if (name) return { answer: name, kind: "name" };
  const words = (summary.match(/\b[a-z]{5,}\b/g) ?? []).filter(word=>summary.indexOf(word)===summary.lastIndexOf(word));
  return { answer: words.sort((a,b) => b.length-a.length)[0] || candidates[0] || summary.split(" ")[0], kind: "term" };
}

let pools: Map<string,string[]> | undefined;
function answerPools() {
  if (pools) return pools;
  const sets = new Map<string,Set<string>>();
  for (const item of articles) {
    const {answer,kind} = target(item.summary);
    for (const key of [item.topicSlug + kind, kind]) {
      if (!sets.has(key)) sets.set(key, new Set());
      sets.get(key)!.add(answer);
    }
  }
  pools = new Map(Array.from(sets, ([k,v]) => [k, Array.from(v)]));
  return pools;
}

function question(item: Article, index: number): QuizQuestion {
  const {answer, kind} = target(item.summary);
  const choices = [answer];
  const lower = item.summary.toLowerCase();
  for (const key of [item.topicSlug + kind, kind]) {
    const pool = answerPools().get(key)!;
    const start = Math.floor(Math.random() * pool.length);
    for (let i=0; i<pool.length && choices.length<4; i++) {
      const candidate = pool[(start+i) % pool.length];
      if (!lower.includes(candidate.toLowerCase()) && !choices.some(s => s.toLowerCase()===candidate.toLowerCase())) {
        choices.push(candidate);
      }
    }
    if (choices.length === 4) break;
  }
  if (choices.length < 4) throw Error("Could not prepare four distinct choices for this update.");
  shuffle(choices);
  const text = (en: string) => ({ en: escapeHtml(en), hi: "" });
  const day = getDateLabels(item.date).longNews;
  return {
    id: "ca_" + (index+1), quid: "ca_" + item.id, subject: "Current Affairs", topic: item.meta.shortName,
    question: text("Fill in the blank. " + item.summary.replace(answer, "____")),
    option_1: text(choices[0]), option_2: text(choices[1]), option_3: text(choices[2]), option_4: text(choices[3]),
    answer: String(choices.indexOf(answer)+1), correct_score: 2, negative_score: 0.5,
    solution_text: text(item.summary + " · " + item.meta.shortName + " · News of " + day),
  };
}

export function assembleNewsQuiz(scope: NewsScope, title: string, limit: number): AssembledQuiz {
  const rows = sampleNews(scope, limit);
  if (!rows.length) throw Error("Choose a month with updates.");
  const section = "Current Affairs";
  return {
    meta: { id:"saved-custom", title, type:"free", attemptsKey:"current-affairs",
      duration_seconds: Math.max(1,Math.ceil(rows.length * 0.6)) * 60, section_order:[section] },
    sections: { [section]: rows.map(question) },
  };
}
