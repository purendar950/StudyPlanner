import dec from "@/data/current-affairs/monthly/december-2026.json";
import oct from "@/data/current-affairs/monthly/october-2026.json";
import { getTopicMeta, itemIdOf, normalizeTopicSlug, parseEditionDate, toIsoDate } from "./monthly-utils";

export const articles = [oct, dec].flatMap(month => month.topics.flatMap(topic =>
  topic.items.map((item, idxInTopic) => {
    const date = toIsoDate(parseEditionDate(item.date)!);
    const monthKey = item.date.split(" ").slice(1).join("-").toLowerCase();
    const topicSlug = normalizeTopicSlug(topic.id);
    return { ...item, edition: date, idxInTopic, monthKey, topicSlug, topic: topic.name,
      meta: getTopicMeta(topicSlug), id: itemIdOf(monthKey, topicSlug, item, idxInTopic) };
  })
));
export type Article = typeof articles[number];
export const editions = new Map<string, Article[]>();
for (const article of articles) {
  const list = editions.get(article.edition) ?? [];
  if (article.url.endsWith("-szuk3l")) list.unshift(article);
  else list.push(article);
  editions.set(article.edition, list);
}
export const dates = Array.from(editions.keys()).sort();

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
    : Array.from(new Set(articles.map(a => a.topic))).filter(t => t !== answer).slice(0, 3);
  options.splice(position, 0, answer);
  return { prompt: number ? text.replace(new RegExp("(?<![\\w.,])" + number + "\\b(?![.,]\\d)"), "____")
    : "Which section of this edition includes this update? " + text, answer, options };
}
