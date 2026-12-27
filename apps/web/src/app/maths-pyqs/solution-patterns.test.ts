import { describe, expect, it } from "vitest";
import type { Q } from "./MathsPyqsClient";
import { groupBySolution } from "./solution-patterns";

function question(id: string, q: string, answer: string, s = ""): Q {
  return { id, q, o: [answer], a: 0, s };
}

function groupIds(topic: string, items: Q[]) {
  return groupBySolution(topic, [{ title: "Broad type", items }]).map(g => g.items.map(q => q.id));
}

describe("Solving patterns", () => {
  it("merges equivalent stories across type labels and languages, without losing or changing the source questions", () => {
    const a = question("a", "Cost price ₹500. At 20% profit, find the selling price.", "₹600");
    const b = question("b", "Rita bought a watch for Rs. 1,200. She sold it at a gain of 25 percent. How much did she receive?", "1,500");
    const c = question("c", "एक पुस्तक का क्रय मूल्य ₹४०० है। १० प्रतिशत लाभ पर विक्रय मूल्य क्या होगा?", "₹४४०");
    const types = [{ title: "Gain", items: [a] }, { title: "Selling price", items: [b,c] }];
    const groups = groupBySolution("Profit and Loss", types);
    expect(groups.map(g => g.items)).toEqual([[a,b,c]]);
    expect(types.map(g => g.items.length)).toEqual([1,2]);
  });

  it("distinguishes the direction, sign, quantities and additional steps within one broad type", () => {
    const ids = groupIds("Profit and Loss", [
      question("direct", "Bought for ₹100. Find the selling price for a 20% gain.", "₹120"),
      question("reverse", "Sold at ₹120 with a profit of 20%. Find the cost price.", "₹100"),
      question("quantity", "A vendor bought 120 buttons for a rupee. How many must she sell for a rupee to gain 20%?", "100"),
      question("loss", "Bought for ₹150. Find the selling price for a 20% loss.", "₹120"),
      question("expenses", "Purchased for ₹90 and spent ₹10 on repairs. Find the selling price for a 20% profit.", "₹120"),
      question("reprice", "Sold for ₹80 at a 20% loss. What selling price gives a 20% profit?", "₹120"),
      question("reworded", "A vendor loses 10% on selling a watch at Rs. 450. To gain 30%, at what price should he sell it?", "650"),
      question("resale", "A purchased for ₹100 and sold it to B at a 20% profit. B sold to C at a 10% loss. Find the final selling price.", "₹108"),
    ]);
    expect(ids).toEqual([["reprice", "reworded"], ["direct"], ["reverse"], ["quantity"], ["loss"], ["expenses"], ["resale"]]);
  });

  it("separates successive discounts from one discount and from finding the original price", () => {
    expect(groupIds("Discount", [
      question("one", "Marked price ₹1000, discount 20%. Find the selling price.", "800"),
      question("two", "Marked price ₹1000, apply two successive discounts of 20% and 10%. Find the selling price.", "720"),
      question("inverse", "A sale at ₹720 follows successive discounts of 10% and 20%. Find the list price.", "1000"),
      question("hindi", "अंकित मूल्य ₹500 पर 10% और 10% की क्रमिक छूट के बाद विक्रय मूल्य ज्ञात करें।", "405"),
    ])).toEqual([["two","hindi"], ["one"], ["inverse"]]);
  });

  it("uses the actual worked operations for unfamiliar stories and retains distinct operations", () => {
    expect(groupIds("Miscellaneous", [
      question("a", "There are 4 packs with 3 counters and 7 extra.", "19", "4 × 3 = 12 ⇒ 12 + 7 = 19"),
      question("b", "5 डिब्बे, प्रत्येक में 6 और 2 अतिरिक्त", "32", "5 * 6 = 30 ⇒ 30 + 2 = 32"),
      question("c", "Find the result from 4, 3 and 7.", "49", "4 + 3 = 7 ⇒ 7 × 7 = 49"),
    ])).toEqual([["a","b"],["c"]]);
  });

  it("does not collapse unknowns, different powers, or questions about different diagrams", () => {
    expect(groupIds("Algebra", [
      question("square", "Given x = 3, find x^2.", "9"),
      question("cube", "Given x = 3, find x^3.", "27"),
    ])).toEqual([["square"], ["cube"]]);
    expect(groupIds("Geometry", [
      question("a", "Find x in the given figure.", "15", "One diagram"),
      question("b", "Find x in the given figure.", "20", "Another diagram"),
    ])).toEqual([["a"], ["b"]]);
  });
});
