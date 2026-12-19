import { describe, expect, it } from "vitest";
import type { HubList, HubNode } from "../hub-engine";
import {
  MAX_PER_DAY,
  MAX_SCHEDULE_COUNT,
  canAddCardToPlanner,
  canAddToPlanner,
  clampMockCount,
  clampPerDay,
  isSeriesFolder,
  isSeriesNode,
  isTopicFolder,
  isTopicLike,
  isTopicNode,
  isTopicYear,
  maxSelectableCount,
  monthCells,
  parseIsoDate,
  previewSchedule,
  scheduleDates,
  shiftMonth,
  todayIso,
} from "../planner-scope-client";

function fakeNode(o: Partial<HubNode> & { children?: HubNode[]; lists?: HubList[] } = {}): HubNode {
  return {
    id: "node",
    title: "Node",
    config: {},
    parent: null,
    children: [],
    lists: [],
    loaded: true,
    ...o,
  } as HubNode;
}

function fullList(n = 1): HubList {
  return {
    key: "full_mocks",
    label: "Full mocks",
    kind: "full",
    items: Array.from({ length: n }, (_, i) => ({ id: `M-${i + 1}` })) as unknown as HubList["items"],
  };
}

describe("planner-scope-client scheduling helpers", () => {
  it("scheduleDates mirrors the backend 1-per-day or N-per-day rule", () => {
    expect(scheduleDates("2026-12-20", 5, 2)).toEqual([
      "2026-12-20",
      "2026-12-20",
      "2026-12-21",
      "2026-12-21",
      "2026-12-22",
    ]);
    expect(scheduleDates("2026-12-20", 3, 99)).toEqual(["2026-12-20", "2026-12-20", "2026-12-20"]);
    expect(scheduleDates("2026-12-20", 3, 0)).toEqual(["2026-12-20", "2026-12-21", "2026-12-22"]);
    expect(scheduleDates("2026-12-30", 3, 1)).toEqual(["2026-12-30", "2026-12-31", "2027-01-01"]);
    expect(scheduleDates("2026-12-20", 0, 1)).toEqual([]);
    expect(scheduleDates("2026-02-30", 1, 1)).toEqual(scheduleDates(todayIso(), 1, 1));
  });

  it("clamps counts, per-day values and parse rejects impossible dates", () => {
    expect(MAX_PER_DAY).toBe(5);
    expect(MAX_SCHEDULE_COUNT).toBe(200);
    expect(maxSelectableCount({ available: 295 })).toBe(200);
    expect(maxSelectableCount({ available: 4 })).toBe(4);
    expect(maxSelectableCount({ available: -2 })).toBe(0);
    expect(maxSelectableCount(null)).toBe(0);
    expect(clampMockCount(10, 3)).toBe(3);
    expect(clampMockCount(0, 3)).toBe(1);
    expect(clampMockCount(10, 0)).toBe(1);
    expect(clampPerDay(0)).toBe(1);
    expect(clampPerDay(9)).toBe(5);
    expect(clampPerDay(3)).toBe(3);
    expect(parseIsoDate("2026-12-20")?.getDate()).toBe(20);
    expect(parseIsoDate("2026-02-30")).toBeNull();
    expect(parseIsoDate("not-a-date")).toBeNull();
  });

  it("previewSchedule pairs next-up mocks with scheduled dates and lock flags", () => {
    const next = [
      { title: "Mock A", locked: false },
      { title: "Mock B", locked: true },
      { title: "Mock C", locked: false },
    ];
    expect(previewSchedule(next, 3, "2026-12-20", 2)).toEqual([
      { date: "2026-12-20", title: "Mock A", locked: false },
      { date: "2026-12-20", title: "Mock B", locked: true },
      { date: "2026-12-21", title: "Mock C", locked: false },
    ]);
    expect(previewSchedule(next, 10, "2026-12-20", 1)).toHaveLength(3);
    expect(previewSchedule(next, 0, "2026-12-20", 1)).toEqual([]);
  });

  it("monthCells lays out Sunday-first weeks and shiftMonth rolls years", () => {
    const cells = monthCells(2026, 11);
    expect(cells.length % 7).toBe(0);
    const firstIdx = cells.findIndex((c) => c !== null);
    expect(firstIdx).toBe(new Date(2026, 11, 1).getDay());
    const days = cells.filter((c): c is { iso: string; day: number } => c !== null);
    expect(days).toHaveLength(31);
    expect(days[0]).toEqual({ iso: "2026-12-01", day: 1 });
    expect(days[30]).toEqual({ iso: "2026-12-31", day: 31 });
    expect(shiftMonth(2026, 11, 1)).toEqual({ year: 2027, month: 0 });
    expect(shiftMonth(2026, 0, -1)).toEqual({ year: 2025, month: 11 });
    expect(shiftMonth(2026, 5, 3)).toEqual({ year: 2026, month: 8 });
  });
});

describe("mocks page '+' visibility helpers", () => {
  const series2026 = fakeNode({
    id: "2026",
    title: "2026",
    lists: [fullList(53)],
  });
  const series2025 = fakeNode({ id: "2025", title: "2025", lists: [fullList(45)] });
  const emptySeries = fakeNode({ id: "empty", title: "Empty", lists: [fullList(0)] });

  it("series are leaves with a non-empty full-mock list", () => {
    expect(isSeriesNode(series2026)).toBe(true);
    expect(isSeriesNode(emptySeries)).toBe(false);
    expect(isSeriesNode(fakeNode({ children: [fakeNode()], lists: [fullList(3)] }))).toBe(false);
    expect(isSeriesNode(fakeNode({ lists: [{ ...fullList(3), kind: "sectional" }] }))).toBe(false);
  });

  it("folder gets '+' only when its direct children are test series", () => {
    const tier1 = fakeNode({ id: "tier1", title: "Tier I", children: [series2026, series2025] });
    expect(isSeriesFolder(tier1)).toBe(true);
    expect(isSeriesNode(tier1)).toBe(false);
    expect(canAddToPlanner(tier1)).toBe(true);

    const pyqRoot = fakeNode({ id: "pyq-mock", title: "PYQ MOCK", children: [tier1] });
    expect(isSeriesFolder(pyqRoot)).toBe(false);
    expect(canAddToPlanner(pyqRoot)).toBe(false);

    const chapterRoot = fakeNode({ id: "chapter-pyq", title: "CHAPTER WISE PYQ", children: [emptySeries] });
    expect(isSeriesFolder(chapterRoot)).toBe(false);
    expect(canAddToPlanner(chapterRoot)).toBe(false);

    const lazySrcFolder = fakeNode({ id: "chapter-pyq", title: "Chapter", src: "tb-hub-cgl.json" });
    expect(canAddToPlanner(lazySrcFolder)).toBe(false);
  });

  it("series nodes themselves get '+'", () => {
    expect(canAddToPlanner(series2026)).toBe(true);
    expect(canAddToPlanner(emptySeries)).toBe(false);
    expect(canAddToPlanner(null)).toBe(false);
  });

  it("chapter-wise topic leaves, subject folders and year folders get '+'", () => {
    const topicList = (n: number): HubList => ({
      key: "items",
      label: "",
      kind: "subject",
      items: Array.from({ length: n }, (_, i) => ({ id: `T-${i}` })) as unknown as HubList["items"],
    });
    const allTopics = fakeNode({ id: "all-topics", title: "All Topics", lists: [topicList(7)] });
    const algebra = fakeNode({ id: "algebra", title: "Algebra", children: [allTopics] });
    const average = fakeNode({ id: "average", title: "Average", children: [fakeNode({ id: "all-topics", lists: [topicList(3)] })] });
    const math = fakeNode({ id: "math", title: "Math", children: [algebra, average] });
    const english = fakeNode({ id: "english", title: "English", children: [fakeNode({ id: "antonym", children: [fakeNode({ id: "all-topics", lists: [topicList(5)] })] })] });
    const year2016 = fakeNode({ id: "2016", title: "2016", children: [math, english] });
    const chapterRoot = fakeNode({ id: "chapter-pyq", title: "CHAPTER WISE PYQ", children: [year2016] });

    expect(isTopicNode(allTopics)).toBe(true);
    expect(isTopicNode(algebra)).toBe(true);
    expect(isTopicNode(average)).toBe(true);
    expect(isTopicNode(math)).toBe(false);
    expect(isTopicFolder(math)).toBe(true);
    expect(isTopicFolder(english)).toBe(true);
    expect(isTopicYear(year2016)).toBe(true);
    expect(isTopicLike(algebra)).toBe(true);
    expect(isTopicLike(math)).toBe(true);
    expect(isTopicLike(year2016)).toBe(true);

    // Topic chips and subject/year cards show "+", but the category root stays clean.
    expect(canAddToPlanner(allTopics)).toBe(true);
    expect(canAddToPlanner(algebra)).toBe(true);
    expect(canAddToPlanner(average)).toBe(true);
    expect(canAddToPlanner(math)).toBe(true);
    expect(canAddToPlanner(year2016)).toBe(true);
    expect(canAddToPlanner(chapterRoot)).toBe(false);

    // Card-level helper keeps top-level category cards clean and shows "+" inside.
    const hubRoot = fakeNode({ id: "ssc-sub", title: "CHAPTER WISE PYQ", children: [chapterRoot] });
    chapterRoot.parent = hubRoot;
    year2016.parent = chapterRoot;
    math.parent = year2016;
    english.parent = year2016;
    algebra.parent = math;
    average.parent = math;
    allTopics.parent = algebra;
    expect(canAddCardToPlanner(chapterRoot, hubRoot)).toBe(false);
    expect(canAddCardToPlanner(year2016, hubRoot)).toBe(true);
    expect(canAddCardToPlanner(math, hubRoot)).toBe(true);
    expect(canAddCardToPlanner(english, hubRoot)).toBe(true);
    expect(canAddCardToPlanner(null, hubRoot)).toBe(false);
    expect(canAddCardToPlanner(math, null)).toBe(false);

    // A year folder directly under the root screen (e.g. chapter-wise hub root
    // without an extra category level) also gets "+" inside the category.
    const yearHubRoot = fakeNode({ id: "hub", children: [year2016] });
    year2016.parent = yearHubRoot;
    expect(canAddCardToPlanner(year2016, yearHubRoot)).toBe(false);
    expect(canAddCardToPlanner(math, yearHubRoot)).toBe(true);
  });

  it("series tests and folders do not masquerade as topic nodes", () => {
    const tier1 = fakeNode({ id: "tier1", title: "Tier I", children: [series2026, series2025] });
    expect(isTopicNode(series2026)).toBe(false);
    expect(isTopicFolder(tier1)).toBe(false);
    expect(isTopicYear(tier1)).toBe(false);
    expect(isTopicLike(tier1)).toBe(false);
  });
});
