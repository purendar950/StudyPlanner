import notes from "./discount-notes.json";
import type { discountBank, DiscountType } from "./discount-bank";

export type NotebookPage = {
  chapter: string;
  section: string;
  title: string;
  method?: string;
  formula: string;
  hindi: string;
  choices: string[];
  correct: number;
  question: string;
  steps: string[];
  answer: string;
  tip?: string;
  practice: DiscountType;
};

export const quickRules = [
  { title: "Discount amount", formula: "Discount = MP − SP", method: "savings" },
  { title: "Discount percentage", formula: "Discount % = [Discount/MP] × 100 ; = [MP − SP/MP] × 100", method: "rate" },
  { title: "If the discount is d%", formula: "SP = [100 − d/100] × MP ; MP = [100/100 − d] × SP", method: "price" },
  { title: "Two successive discounts of d₁% and d₂%", formula: "SP = [100 − d₁/100] × [100 − d₂/100] × MP", method: "seriesPrice" },
  { title: "Single discount equivalent to x% and y% in succession", formula: "Net discount = (x + y − [xy/100])%", method: "net" },
  { title: "Profit of p% after a discount of d%", formula: "[MP/CP] = [100 + p/100 − d]", method: "priceProfit" },
];

const shelves = { methods: "Core methods", extra: "Special cases", other: "Related topics" };

export function getNotebook(bank: ReturnType<typeof discountBank>): NotebookPage[] {
  const methods = new Map(bank.methods.map(group => [group.method, group]));
  const extras = new Map(bank.extra.map(group => [group.title, group]));
  const related = new Map(bank.other.map(group => [group.title, group]));
  return notes.flatMap(({ section, chapter, notes }) => notes.map(note => {
    const lookup = section === "extra" ? extras : related;
    const parts = "types" in note
      ? note.types.map(title => lookup.get(title)).filter((p): p is DiscountType => !!p)
      : methods.get(note.method)?.parts ?? [];
    const items = parts.flatMap(p => p.items);
    return {
      ...note, chapter, section: shelves[section as keyof typeof shelves],
      practice: { title: note.title, items, parts, rule: note.formula.replace(/\[([^/\]]+)\/([^\]]+)\]/g, "($1) ÷ ($2)").replaceAll(" ; ", " · ") },
    };
  }));
}
