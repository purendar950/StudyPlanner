import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { groupBySolution } from "./solution-patterns";
import { correctTopics } from "./topic-index";
import type { BoardData, ExamNode } from "./MathsPyqsClient";
import { studySheet, topicBank } from "./topic-bank";
import { getNotebook } from "./discount-notebook";
import { SET_SIZE } from "./discount-bank";
import changes from "./topic-moves.json";

function listings(exams: ExamNode[]) {
  return exams.flatMap(e => e.years.flatMap(y => y.mocks.flatMap(m =>
    m.ids.map(id => [e.name, y.year, m.id, id].join("|")))));
}

describe.each(["ssc", "railway"] as const)("%s Maths catalogue", board => {
  it("preserves every paper listing and covers each question once with topic-specific practice", () => {
    const raw: BoardData = JSON.parse(readFileSync(process.env.BANK_SOURCE + "/maths-pyqs/" + board + ".json", "utf8"));
    const data = correctTopics(raw, board);
    expect(data.examTree).toBe(raw.examTree);
    expect(data.questions).toBe(raw.questions);
    expect(data.topicTree.length).toBe(board === "ssc" ? 32 : 33);
    const before = listings(raw.examTree).sort();
    const after = data.topicTree.flatMap(t => listings(t.exams)).sort();
    expect(after.length).toBe(before.length);
    expect(after.every((id,i) => id === before[i])).toBe(true);
    const placement = new Map<string, string>();
    for (const t of data.topicTree) {
      const bank = topicBank(t.name, board, t.exams, data.questions);
      const groups = [...bank.methods, ...bank.extra, ...bank.other];
      const members = groups.flatMap(g => g.items.map(q => q.id));
      const byType = bank.types.flatMap(g => g.items.map(q => q.id));
      const patterns = groupBySolution(t.name, bank.types);
      expect(patterns.flatMap(g => g.items.map(q => q.id)).sort()).toEqual([...byType].sort());
      expect(patterns.every((g,i) => g.items.length && (!i || g.items.length <= patterns[i-1].items.length))).toBe(true);
      expect(bank.grouped).toBeGreaterThan(0);
      expect(bank.listings).toBe(t.questions);
      expect(t.total).toBe(t.exams.reduce((n, e) => n + e.total, 0));
      expect(bank.methods.every((m,i) => !i || m.items.length <= bank.methods[i-1].items.length)).toBe(true);
      expect(bank.sets.every(s => s.length <= SET_SIZE)).toBe(true);
      expect(new Set(bank.types.map(t => t.title)).size).toBe(bank.types.length);
      expect(members.length).toBe(bank.sources.size);
      expect(byType.length).toBe(members.length);
      expect(new Set(byType).size).toBe(members.length);
      expect(members.sort().join()).toBe(byType.sort().join());
      for (const id of members) {
        if (placement.has(id) || !bank.sources.has(id)) throw Error("Duplicate or missing " + id);
        placement.set(id, t.name);
      }
      const lessons = t.name === "Discount" ? getNotebook(bank) : studySheet(t.name).items;
      expect(lessons.length).toBeGreaterThan(0);
      for (const item of lessons) {
        expect(item.formula.replace(/\[[^/\]]+\/[^/\]]+\]/g, "")).not.toMatch(/[\[\]]/);
        expect(item.hindi).toMatch(/[\u0900-\u097f]/);
        expect(new Set(item.choices).size).toBe(4);
        expect(item.choices[item.correct]).toBeTruthy();
        expect(item.steps.length).toBeGreaterThanOrEqual(2);
      }
      if (t.name !== "Discount") {
        expect(bank.methods.every(m => lessons.some(n => n.title === m.title))).toBe(true);
      } else {
        const linked = getNotebook(bank).flatMap(p => p.practice.items.map(q => q.id));
        expect(linked.sort().join()).toBe(members.join());
      }
    }
    expect(placement.size).toBe(Object.keys(raw.questions).length);
    for (const [name, ids] of Object.entries(changes[board])) {
      expect(ids.every(id => placement.get(id) === name)).toBe(true);
    }
    expect(data.topic.every(row => row.ids.every(id => placement.get(id) === row.name))).toBe(true);
    if (board === "ssc") {
      // A perimeter question originally listed under Discount.
      expect(placement.get("5b06ac7cf3eb1a0c67c3e1c9")).toBe("Mensuration (2D)");
    }
    expect([...placement].filter(([id]) => raw.questions[id].topic === "Average Speed")
      .every(([,topic]) => topic === "Time Speed and Distance")).toBe(true);
  }, 45000);
});

it("uses a self-contained representative when a chart is absent, without dropping any PYQs", () => {
  const common = { a: 0, o: ["4", "2", "1", "3"], s:"2 + 2 = 4" };
  const questions = {
    a: { ...common, id: "a", q: "Read the given chart. What is the total?" },
    b: { ...common, id: "b", q: "Two boys and two girls arrive. What is the total?" },
  };
  const exams = [{ name:"Test", total:1, questions:2, years:[
    { year:"2026", mocks:[{id:"sample", title:"Sample", ids:["a","b"]}] },
  ] }];
  const bank = topicBank("Data Interpretation (DI)", "railway", exams, questions);
  expect(bank.methods[0].items.map(q => q.id)).toEqual(["b","a"]);
  expect(bank.types[0].items.map(q => q.id)).toEqual(["b","a"]);
});
