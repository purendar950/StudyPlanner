import { describe, expect, it } from "vitest";
import {
  buildMockTestUrl,
  classifyMock,
  generateMockSchedule,
  type MockCatalogEntry,
} from "../mock-scheduler";

const entry = (o: Partial<MockCatalogEntry> = {}): MockCatalogEntry => ({
  id: "X",
  title: "Mock X",
  kind: "full",
  exam: "ssc",
  board: "ssc",
  attemptsKey: "cgl",
  section: "",
  catalogPath: "",
  testUrl: "",
  qs: 100,
  time: "60 Min",
  marks: 200,
  isPaid: false,
  locked: false,
  ...o,
});

describe("classifyMock", () => {
  it("classifies flat full/sec/sub and tree path into four kinds", () => {
    expect(classifyMock({ kind: "full" } as never)).toBe("full");
    expect(classifyMock({ kind: "sec" } as never)).toBe("sectional");
    expect(classifyMock({ kind: "sub" } as never, "a/b/topics/c")).toBe("topic");
    expect(classifyMock({ kind: "sub" } as never, "a/b/subjects/c")).toBe("chapter");
    expect(classifyMock({ kind: "sub" } as never)).toBe("chapter");
  });
});

describe("buildMockTestUrl", () => {
  it("builds canonical URL with exact param order incl p and pi", () => {
    const url = buildMockTestUrl(
      entry({ id: "X", attemptsKey: "cgl", board: "ssc", section: "REASONING", catalogPath: "a/b" }),
      "item1",
    );
    // URLSearchParams encodes '/' as %2F — same as the app's launchTest
    expect(url).toBe("/test?id=X&ak=cgl&b=ssc&run=cbt&section=REASONING&p=a%2Fb&pi=item1");
    const decoded = new URLSearchParams(url.slice(url.indexOf("?") + 1));
    expect(decoded.get("p")).toBe("a/b");
    expect([...decoded.keys()]).toEqual(["id", "ak", "b", "run", "section", "p", "pi"]);
    expect(buildMockTestUrl(entry())).toBe("/test?id=X&ak=cgl&b=ssc&run=cbt");
  });
});

describe("generateMockSchedule", () => {
  const mix = { full: 1, sectional: 1, chapter: 1, topic: 1 };
  const pool = [
    entry({ id: "F1", kind: "full" }),
    entry({ id: "S1", kind: "sectional", section: "GK" }),
    entry({ id: "C1", kind: "chapter", catalogPath: "a/subjects/b" }),
    entry({ id: "T1", kind: "topic", catalogPath: "a/topics/b" }),
  ];

  it("respects daily mix and skips exhausted pool", () => {
    const out = generateMockSchedule({
      startDate: "2026-12-18",
      targetDate: "2026-12-19",
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      mix,
      pool,
      existing: [],
      seed: "u1|p1",
    });
    // pool has exactly one of each kind; day 2 is skipped entirely (exhausted)
    expect(out).toHaveLength(4);
    expect(out.filter((x) => x.date === "2026-12-18")).toHaveLength(4);
    expect(new Set(out.map((x) => x.entry.kind))).toEqual(new Set(["full", "sectional", "chapter", "topic"]));
    // only 1 of each exists -> second day must skip exhausted pool
    expect(out.filter((x) => x.date === "2026-12-19")).toHaveLength(0);
  });

  it("respects daysOfWeek", () => {
    const out = generateMockSchedule({
      startDate: "2026-12-18",
      targetDate: "2026-12-20",
      daysOfWeek: [5], // Friday only
      mix: { full: 1, sectional: 0, chapter: 0, topic: 0 },
      pool: [entry({ id: "F1" }), entry({ id: "F2" }), entry({ id: "F3" })],
      existing: [],
      seed: "s",
    });
    expect(out.every((x) => new Date(`${x.date}T12:00:00`).getDay() === 5)).toBe(true);
  });

  it("never schedules the same (id,section,path) twice", () => {
    const dup = [...pool, entry({ id: "F1", kind: "full" })];
    const out = generateMockSchedule({
      startDate: "2026-12-18",
      targetDate: "2026-12-20",
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      mix: { full: 1, sectional: 0, chapter: 0, topic: 0 },
      pool: dup,
      existing: [],
      seed: "s",
    });
    expect(out.filter((x) => x.entry.id === "F1")).toHaveLength(1);
  });

  it("returns empty for target<start or all-zero mix", () => {
    const base = { startDate: "2026-12-20", targetDate: "2026-12-18", daysOfWeek: [0, 1, 2, 3, 4, 5, 6], pool, existing: [], seed: "s" };
    expect(generateMockSchedule({ ...base, mix })).toEqual([]);
    expect(
      generateMockSchedule({
        ...base,
        startDate: "2026-12-18",
        mix: { full: 0, sectional: 0, chapter: 0, topic: 0 },
      }),
    ).toEqual([]);
  });
});
