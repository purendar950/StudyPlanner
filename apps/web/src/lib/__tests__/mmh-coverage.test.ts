import { expect, it } from "vitest";
import { preloadServerMocksContext } from "../catalog-server";
import { buildNode, buildTabs, ensureNodeLoadedSync, seedV2NodesCache, type HubNode } from "../hub-engine";

function catalog(exam: string, path: string[]) {
  const { boardItemMeta, preloadedNodes } = preloadServerMocksContext(exam, "ssc", path);
  seedV2NodesCache(preloadedNodes);
  let node = buildNode(preloadedNodes[boardItemMeta!.src!]);
  for (const id of path) {
    node = node.children.find(child => child.id === id)!;
    expect(node, id).toBeDefined();
    if (node.src) expect(ensureNodeLoadedSync(node)).toBe(true);
  }
  return node;
}

function quizzes(node: HubNode): ReturnType<typeof buildTabs>[number]["items"] {
  return [...buildTabs(node).flatMap(tab => tab.items), ...node.children.flatMap(quizzes)];
}

it("loads all 106 paid SSC Top Questions parts through their exam cards", () => {
  const items = ["cgl", "cpo", "selection-post", "steno"].flatMap(exam =>
    quizzes(catalog(exam, ["top-questions", "2026"])));
  expect(new Set(items.map(it => it.id)).size).toBe(106);
  expect(items.every(it => it.type === "paid" && !it.isDemo && it.sectionParam?.startsWith("PART-"))).toBe(true);
  expect(items.reduce((sum, it) => sum + it.qs, 0)).toBe(2620);
});

it("retains original attempts and adds the remaining questions to the same chapter", () => {
  const items = quizzes(catalog("ssc-sub", ["2026", "math", "simplification-and-approximation"]));
  const base = "SSC-SUB-26-MATH-SIMPLIFICATION-AND-APPROXIMATION";
  expect(items.filter(it => it.originalId === base).map(it => it.qs)).toEqual([25, 25, 25, 25, 25, 3]);
  expect(items.find(it => it.id === base + "-EXTRA-part-1")).toMatchObject({ qs: 11, type: "paid" });
});

it("opens A–Z vocabulary sets for free without a sectional redirect", () => {
  const items = quizzes(catalog("atoz-v", ["2025"]));
  expect(items.length).toBeGreaterThanOrEqual(177);
  expect(items.every(it => it.type === "free" && it.originalId === it.id && it.qs > 0)).toBe(true);
});

it("resolves exam-wise GD and CPO chapters with actual counts", () => {
  for (const exam of ["gd", "cpo"]) {
    const items = quizzes(catalog("exam-ssc-sub", ["2026", exam]));
    expect(items.every(it => it.qs > 0 && !!it.sectionParam)).toBe(true);
    expect(items.length).toBeGreaterThan(160);
    if (exam === "gd") expect(items.every(it => it.type === "paid")).toBe(true);
  }
});
