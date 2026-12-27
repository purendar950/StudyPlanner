import index from "./discount-types.json";
import { discountMethods } from "./discount-methods";
import type { ExamNode, Q } from "./MathsPyqsClient";

export const SET_SIZE = 20;
type Part = { title: string; items: Q[] };
export type DiscountType = Part & { method?: string; rule?: string; parts?: Part[] };

function byFrequency(a: Part, b: Part) {
  return b.items.length - a.items.length;
}

export function makeSets(list: DiscountType[]) {
  const sets: DiscountType[][] = [];
  for (let i = 0; i < list.length; i += SET_SIZE) sets.push(list.slice(i, i + SET_SIZE));
  return sets;
}

export function questionCount(groups: DiscountType[]) {
  return groups.reduce((n, group) => n + group.items.length, 0);
}

export function discountBank(exams: ExamNode[], questions: Record<string, Q>, useIndex = true) {
  const sources = new Map<string, string>();
  let listings = 0;
  for (const exam of exams) for (const year of exam.years) for (const mock of year.mocks) {
    for (const id of mock.ids) {
      listings++;
      if (!sources.has(id)) sources.set(id, mock.title || [exam.name, year.year].join(" "));
    }
  }

  // Each bank ID may occur in several papers. An ID belongs to one detailed
  // type and one of the three collections. Missing/new IDs remain in By exam.
  const seen = new Set<string>();
  const types: DiscountType[] = [];
  const extra: DiscountType[] = [];
  const other: DiscountType[] = [];
  const families = new Map<string, Part[]>();
  for (const { title, ids, method, otherIds } of useIndex ? index : []) {
    const items = ids.filter(id => {
      if (seen.has(id) || !sources.has(id) || !questions[id]) return false;
      seen.add(id);
      return true;
    }).map(id => questions[id]);
    if (!items.length) continue;
    const type = { title, items };
    types.push(type);
    if (method === "other") {
      other.push(type);
    } else if (method === "extra" || !discountMethods[method]) {
      extra.push(type);
    } else {
      // A few expense types include ordinary profit questions without a discount.
      const related = items.filter(q => otherIds?.includes(q.id));
      if (related.length) other.push({ title, items: related });
      const core = items.filter(q => !otherIds?.includes(q.id));
      if (!core.length) continue;
      const parts = families.get(method) ?? [];
      parts.push({ title, items: core });
      families.set(method, parts);
    }
  }
  const methods: DiscountType[] = Array.from(families, ([key, parts]) => {
    parts.sort(byFrequency);
    // The first ID of the largest subgroup is its curated example.
    return { ...discountMethods[key], method: key, parts, items: parts.flatMap(p => p.items) };
  }).sort(byFrequency);

  types.sort(byFrequency);
  return {
    methods, types, extra: extra.sort(byFrequency), other: other.sort(byFrequency),
    sets: makeSets(types), sources, listings, grouped: seen.size,
  };
}
