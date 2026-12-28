import { archive } from "@/data/current-affairs/archive";
import { normalizeTopicSlug, parseEditionDate, toIsoDate } from "./monthly-utils";

// Called by Server Components. Never serialize the full archive into the app shell.
const calendar = archive.map(({key,iso,data}) => ({
  key, iso, label:data.month, total:data.total, pdfs:data.pdfs ?? [],
  counts:Object.fromEntries(data.topics.map(t=>[normalizeTopicSlug(t.id),t.items.length])),
  dates:[...new Set(data.topics.flatMap(t=>t.items.map(i=>toIsoDate(parseEditionDate(i.date)!))))].sort(),
}));

export function archivePlan(month?: string, day?:string) {
  const initial = month ?? calendar.find(m=>day && m.dates.includes(day))?.key ?? calendar[0].key;
  return {calendar, seed: archive.filter(m=>m.key===initial || (day && calendar.some(c=>c.key===m.key && c.dates.includes(day))))};
}
export type ArchivePlan = ReturnType<typeof archivePlan>;
