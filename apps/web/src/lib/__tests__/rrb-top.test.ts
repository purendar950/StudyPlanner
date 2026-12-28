import { expect, it } from "vitest";
import { preloadServerMocksContext, readServerBoard } from "../catalog-server";
import { buildNode, buildTabs, ensureNodeLoadedSync, seedV2NodesCache } from "../hub-engine";

it("opens each RRB Top part as a paid Railway quiz, including the first two in a chapter", () => {
  const board = readServerBoard("railway")!;
  expect(board.items.slice(0, 3).map(item => item.id)).toEqual(["rrb-sub", "rrb-sub-top", "rrb-sci-chapter"]);
  const ids = new Set<string>();
  for (const [year, counts] of [["2025", [68, 61]], ["2024", [67, 64]]] as const) {
    const { boardItemMeta, preloadedNodes } = preloadServerMocksContext("rrb-sub-top", "railway", [year, "math"]);
    expect(boardItemMeta?.paidOnly).toBe(true);
    seedV2NodesCache(preloadedNodes);
    const root = buildNode(preloadedNodes[boardItemMeta!.src!]);
    const node = root.children.find(child => child.id === year)!;
    expect(ensureNodeLoadedSync(node)).toBe(true);
    expect(node.children.map(child => child.id)).toEqual(["math", "reasoning"]);
    expect(node.children.map(subject => {
      const parts = subject.children.flatMap(topic => buildTabs(topic).flatMap(tab => tab.items));
      for (const part of parts) {
        expect(part.type).toBe("paid");
        expect(part.isDemo).toBe(false);
        expect(part.originalId).toBe(part.id);
        expect(part.id).toMatch(/-part-\d+$/);
        ids.add(part.id);
      }
      return parts.length;
    })).toEqual(counts);
  }
  expect(ids.size).toBe(260);
});
