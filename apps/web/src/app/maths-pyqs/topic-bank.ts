import notes from "./topic-notes.json";
import { discountBank, makeSets, type DiscountType } from "./discount-bank";
import { discountMethods } from "./discount-methods";
import type { ExamNode, Q } from "./MathsPyqsClient";
import type { Board } from "./topic-index";

export type StudyBank = ReturnType<typeof discountBank> & { guide: string };
export type StudyRule = typeof notes.Algebra.items[number];
const sheets: Record<string, { guide: string; items: StudyRule[] }> = notes;
export function studySheet(name: string) { return sheets[name]; }
export function plainFormula(formula: string) {
  return formula.replace(/\[([^/\]]+)\/([^\]]+)\]/g, "($1) ÷ ($2)").replaceAll(" ; ", " · ");
}

type Field = [RegExp, string];
const targets: Record<string, Field[]> = {
  "Age Problems": [[/ratio/, "Age ratio"], [/sum|total/, "Sum of ages"], [/difference/, "Age gap"]],
  "Average": [[/how many|number of/, "Group size"], [/sum|total/, "Total"], [/average|mean/, "Mean"]],
  "Algebra": [[/product/, "Product"], [/sum/, "Sum"], [/difference/, "Difference"], [/roots?/, "Roots"]],
  "Geometry": [[/angle|degree|∠/, "Angle"], [/radius|radii/, "Radius"], [/length|distance/, "Length"]],
  "Mensuration (2D)": [[/perimeter|circumference/, "Boundary length"], [/area/, "Area"], [/radius|diameter/, "Radius or diameter"], [/breadth|width/, "Width"], [/side|length/, "Length"]],
  "Mensuration (3D)": [[/surface|area/, "Area"], [/volume|capacity/, "Volume"], [/radius|diameter/, "Radius or diameter"], [/height/, "Height"]],
  "Time and Work": [[/days?/, "Days"], [/hours?/, "Hours"], [/workers|men/, "Workers"], [/work/, "Work done"]],
  "Profit and Loss": [[/cost price|purchase price/, "Cost"], [/selling price|sold|sell/, "Selling price"], [/loss/, "Loss"], [/profit|gain/, "Gain"]],
  "Ratio and Proportion": [[/larger|greater|greatest|biggest/, "Larger part"], [/smaller|smallest|least/, "Smaller part"], [/ratio/, "Ratio"]],
  "LCM and HCF": [[/least|smallest|l\.?c\.?m/, "Least multiple"], [/greatest|largest|highest|h\.?c\.?f/, "Greatest factor"]],
};
const motion: Field[] = [[/time|minutes?|seconds?|hours?/, "Time"], [/speed|velocity/, "Speed"], [/distance|length/, "Distance"]];
const general: Field[] = [[/ratio|proportion/, "Ratio"], [/percentage|percent|per cent/, "Percentage"], [/difference/, "Difference"], [/total|sum of/, "Total"]];
function variant(name: string, text: string) {
  const target = text.split(/\b(?:find|determine|calculate|what (?:is|will)|how much|then|which of the following)\b/).at(-1)!.slice(0, 95);
  const tests = targets[name] ?? (/Boat|Trains|Speed|Height/.test(name) ? motion : general);
  return tests.find(([re]) => re.test(target))?.[1] ?? "";
}

// Some older papers reference a figure missing from their text export.
// Keep every variant, but lead each new practice group with a usable example.
function sampleScore(q: Q) {
  const needsImage = /\b(?:diagram|graph|chart|histogram|pie|figure|shown below|shown above|shaded|following image)\b/i.test(q.q);
  const incomplete = !q.q.trim() || !q.o[q.a]?.trim() || !q.s?.trim();
  return (incomplete ? 100 : 0) + (needsImage ? 30 : 0)
    + (q.q.length > 260 ? 4 : 0) + (q.q.length < 20 ? 6 : 0);
}

function preferCompleteSample(items: Q[]) {
  let best = 0;
  let score = sampleScore(items[0]);
  for (let i = 1; i < items.length && score; i++) {
    const next = sampleScore(items[i]);
    if (next < score) { best = i; score = next; }
  }
  if (best) items.unshift(...items.splice(best, 1));
}

// The SSC collection has a reviewed ID map. For Railway and new arrivals,
// choose a method from the requested unknown before considering given values.
function offerMethod(text: string) {
  const ask = text.split(/\b(?:find|what|how much|determine|then|calculate|at what)\b/).at(-1)!;
  const sequential = /successive|discounts|consecutive|additional|further|second discount/.test(text);
  const profit = /gain|loss|profit|cost price|above cost|mark.?up/.test(text);
  const reverse = /(?:marked|list|printed|original|labelled) price|price marked|mark the/.test(ask);
  if (/difference|more than.*other.*offer/.test(text) && /discount/.test(text)) return reverse ? "priceGap" : "difference";
  if (/free\b/.test(text)) return "free";
  if (/no profit|no loss|break.even/.test(text)) return "breakEven";
  if (/best|cheapest|more beneficial/.test(text)) return "best";
  if (/equivalent|single discount|net discount|effective discount/.test(text) && sequential) return "net";
  if (/(?:cost|purchase) price|cost of/.test(ask)) return "cost";
  if (/ratio/.test(ask)) return profit ? "costRatio" : "proportion";
  if (/how much.*sav|amount saved|saving|amount of.*discount/.test(ask)) return "savings";
  if (profit && /mark.?up|how much above|how much higher/.test(ask)) return "markup";
  if (/had.*discount|if.*instead/.test(ask) && /profit|gain/.test(text)) return "changedProfit";
  if (profit && /profit|loss|gain/.test(ask)) return "markupProfit";
  if (reverse) return profit ? "priceProfit" : sequential ? "reverseSeries" : "original";
  if (/discount|rate|percent/.test(ask) && !/selling price|pay|price after/.test(ask)) {
    return profit ? "discountProfit" : sequential ? "missing" : "rate";
  }
  return sequential ? "seriesPrice" : profit ? "applyMarkup" : "price";
}

type Part = { title: string; items: Q[] };
const frequency = (a: Part, b: Part) => b.items.length - a.items.length;

export function topicBank(topic: string, board: Board, exams: ExamNode[], questions: Record<string, Q>): StudyBank {
  const discount = topic === "Discount";
  const bank = discountBank(exams, questions, discount && board === "ssc");
  const sheet = studySheet(topic);
  const rules = sheet?.items.map(rule => ({
    ...rule, match: rule.pattern === "*" ? null : new RegExp(rule.pattern, "i"),
  })) ?? [];
  const known = new Set(bank.types.flatMap(type => type.items.map(q => q.id)));
  const groups = new Map(bank.methods.map(g => [g.method!, g]));
  const parts = new Map<string, Part>(bank.methods.flatMap(g => g.parts!.map(p => [g.method + "\0" + p.title, p] as const)));
  const typesByName = new Map(bank.types.map(t => [t.title, t]));
  for (const id of bank.sources.keys()) {
    const q = questions[id];
    if (!q || known.has(id)) continue;
    const text = q.q.toLowerCase().replaceAll("\\%", "%");
    const rule = rules.find(r => r.match?.test(text))
      ?? rules.find(r => q.topic && q.topic !== topic && r.match?.test(q.topic))
      ?? rules.find(r => q.chap && q.chap !== topic && r.match?.test(q.chap))
      ?? rules.at(-1);
    const method = discount ? offerMethod(text) : rule?.title ?? topic;
    const title = discount ? discountMethods[method].title : method;
    let group = groups.get(method);
    if (!group) {
      group = { title, method, items: [], parts: [], rule: rule ? plainFormula(rule.formula) : discountMethods[method]?.rule };
      groups.set(method, group);
    }
    const kind = variant(topic, text);
    const label = kind ? title + " · " + kind : title;
    const key = method + "\0" + label;
    let part = parts.get(key);
    if (!part) {
      part = { title: label, items: [] };
      parts.set(key, part);
      group.parts!.push(part);
      if (!typesByName.has(label)) {
        typesByName.set(label, part);
        bank.types.push(part);
      }
    }
    part.items.push(q);
    // A reviewed type may be split between core and related questions.
    // Append to the complete type too when it has its own item array.
    const full = typesByName.get(label)!;
    if (full.items !== part.items) full.items.push(q);
    bank.grouped++;
  }
  const reviewed = discount && board === "ssc";
  if (!reviewed) for (const part of parts.values()) preferCompleteSample(part.items);
  for (const group of groups.values()) {
    group.parts!.sort(frequency);
    group.items = group.parts!.flatMap(p => p.items);
    if (!reviewed) preferCompleteSample(group.items);
  }
  bank.methods = [...groups.values()].sort(frequency);
  bank.types.sort(frequency);
  bank.sets = makeSets(bank.types);
  return { ...bank, guide: sheet?.guide ?? "" };
}
