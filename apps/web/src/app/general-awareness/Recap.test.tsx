import { expect, it } from "vitest";
import { recapGroups } from "./Recap";
import type { Topic } from "./GeneralAwarenessClient";

it("uses the observed lesson and frequency without changing the quiz data", () => {
  const topic: Topic = {
    id: "T010", title: "Sources", group: "History", questions: [],
    recapObserved: { s1: { F014: 2, F002: 14 } },
    sections: [{ id: "s1", title: "History and its sources", blocks: [] }],
    one_liners: [
      { gid: "F014", q: "Herodotus", a: "History", asked: 0 },
      { gid: "F002", q: "Indica", a: "Megasthenes", asked: 14 },
    ],
  };
  const [group] = recapGroups(topic);
  expect(group.title).toBe("History and its sources");
  expect(group.facts.map(f => f.asked)).toEqual([14, 2]);
  expect(topic.one_liners?.[0].asked).toBe(0);
  expect(topic.questions).toHaveLength(0);
});

it("keeps each fact once when multiple lessons are linked and preserves unmatched facts", () => {
  const groups = recapGroups({
    id: "test", title: "Example", group: "", questions: [],
    sections: ["a", "b"].map(id => ({ id, title: id, blocks: [] })),
    one_liners: [
      { gid: "A", q: "Question", a: "Answer", lesson_ids: ["a", "b"] },
      { gid: "B", q: "Unassigned", a: "Unknown" },
    ],
  });
  expect(groups.map(g => [g.title, g.facts.map(f => f.gid)])).toEqual([
    ["a", ["A"]], ["Other facts", ["B"]],
  ]);
});
