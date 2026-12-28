import type {RawMonthData} from "./monthly-utils";
import { getTopicMeta, importanceOf, itemIdOf, normalizeTopicSlug, parseEditionDate, toIsoDate, type RawMonthItem } from "./monthly-utils";

// Revision weights supplied with the 9 December edition, keyed by article ID.
const revisionWeights: Record<string, 1 | 2 | 3> = {
  szuk3l: 3, bv2hui: 2, i8crix: 2, f32web: 2, rjwnpb: 2, derx5a: 2,
  "9jc6o2": 2, x0w5v5: 2, "6gzswf": 2, b3n1qr: 2, lfynsz: 1,
};

function buildArticles(archive:{key:string;iso:string;data:RawMonthData}[]) {
return archive.flatMap(({ key: monthKey, iso, data }) => data.topics.flatMap(topic =>
  topic.items.map((item: RawMonthItem, idxInTopic) => {
    const date = toIsoDate(parseEditionDate(item.date)!);
    const topicSlug = normalizeTopicSlug(topic.id);
    const weight = item.weight ?? revisionWeights[item.url.slice(-6)];
    return { ...item, edition: date, idxInTopic, monthKey, newsMonth: iso, monthLabel: data.month, topicSlug, topic: topic.name,
      weight, revisions: weight ?? importanceOf(item.summary).times,
      meta: getTopicMeta(topicSlug), id: itemIdOf(monthKey, topicSlug, item, idxInTopic) };
  })
));
}
export type Article = ReturnType<typeof buildArticles>[number];
export function buildDaily(archive:Parameters<typeof buildArticles>[0]) {
const articles = buildArticles(archive);
const editions = new Map<string, Article[]>();
for (const article of articles) {
  const list = editions.get(article.edition) ?? [];
  list.push(article);
  editions.set(article.edition, list);
}
// Preserve the original topic order for editions without editorial weights.
for (const list of editions.values()) {
  list.sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0));
}
return {articles, editions, dates:Array.from(editions.keys()).sort()};
}

export function practice(article: Article) {
  const text = article.summary;
  if (article.url.endsWith("-szuk3l")) return {
    prompt: "Which convention provides the legal framework for the High Seas Treaty?",
    options: ["CBD", "UNFCCC", "UNCLOS", "CITES"], answer: "UNCLOS",
  };
  const number = text.match(/(?<![\w.,])\d+\b(?![.,]\d)/g)?.find(n => !/^20\d\d$/.test(n) && /^[1-9]\d{0,7}$/.test(n));
  const answer = number ?? article.topic;
  const position = text.length % 4;
  const options = number
    ? Array.from({ length: 4 }, (_, i) => String(Math.max(1, Number(number) - position) + i))
        .filter(n => n !== answer).slice(0, 3)
    : ["Polity", "Economy", "Appointments", "Sports"].filter(t => t !== answer).slice(0, 3);
  options.splice(position, 0, answer);
  return { prompt: number ? text.replace(new RegExp("(?<![\\w.,])" + number + "\\b(?![.,]\\d)"), "____")
    : "Which section of this edition includes this update? " + text, answer, options };
}

export type PracticeQuestion = ReturnType<typeof practice>;

// Additional recall questions drawn from the corresponding edition's summaries.
const extraQuestions: Record<string, PracticeQuestion[]> = {
  "2026-12-09": [
    {
      prompt: "Which two countries co-hosted the 2026 UN Water Conference?",
      options: ["Kenya and India", "UAE and Senegal", "Greece and Bahrain", "Australia and Norway"],
      answer: "UAE and Senegal",
    },
    {
      prompt: "Which country topped the inaugural IIAS Governance Index?",
      options: ["Australia", "Norway", "India", "Denmark"],
      answer: "Denmark",
    },
    {
      prompt: "Which island was mentioned in the discovery of the coral Blastomussa angularis?",
      options: ["Bangaram", "Kavaratti", "Minicoy", "Agatti"],
      answer: "Bangaram",
    },
    {
      prompt: "Which event brought Esha Singh gold at the Munich and Hangzhou World Cups?",
      options: ["10 m air rifle", "50 m rifle three positions", "25 m pistol", "Skeet"],
      answer: "25 m pistol",
    },
  ],
};

export function quizCount(edition: string, updates: number) {
  return updates + (extraQuestions[edition]?.length ?? 0);
}

export function editionQuestions(items: Article[]): PracticeQuestion[] {
  return [...items.map(practice), ...(extraQuestions[items[0].edition] ?? [])];
}
