import { describe, expect, it } from "vitest";
import {
  buildActionPlan,
  buildCoachDigest,
  buildProgress,
  buildVerdict,
  cleanModelName,
  examFamily,
  groupConcepts,
  loadHistory,
  loadTarget,
  noteKey,
  notesFromAiItems,
  parseAiJsonArray,
  rankWeakTopics,
  saveHistoryEntry,
  saveTarget,
  sectionStats,
  summarizeAttempt,
  type MockSummary,
} from "@/lib/ai-diagnosis";
import { makeMock } from "./fixtures/diagnosis-fixture";

function memStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe("cleanModelName", () => {
  it("strips models/ and vendor paths", () => {
    expect(cleanModelName("models/gemini-3.6-flash")).toBe("gemini-3.6-flash");
    expect(cleanModelName("@cf/meta/llama-3.1-8b-instruct")).toBe("llama-3.1-8b-instruct");
    expect(cleanModelName("")).toBe("auto");
  });
});

describe("verdict", () => {
  const m = makeMock();
  const v = buildVerdict(m.analysis, { score: m.score, maxScore: m.maxScore, target: 120 });
  it("splits lost marks into wrong / negative / skipped that add up to the max", () => {
    expect(v.right).toBe(m.correct);
    expect(v.wrong).toBe(m.wrong);
    expect(v.attempted + v.skipped).toBe(v.totalQ);
    expect(v.negLost).toBeCloseTo(m.wrong * 0.5);
    expect(v.score + v.wrongForgone + v.negLost + v.skippedForgone).toBeCloseTo(m.maxScore);
  });
  it("computes target gap and attempt metrics", () => {
    expect(v.gap).toBeCloseTo(120 - m.score);
    expect(v.attemptRate).toBe(Math.round((v.attempted / v.totalQ) * 100));
    expect(v.accuracy).toBe(Math.round((v.right / v.attempted) * 100));
  });
});

describe("weak topics", () => {
  const m = makeMock();
  const weak = rankWeakTopics(m.analysis, 50);
  it("tags fully skipped topics as Not attempted (never as 0% accuracy)", () => {
    const ga = weak.filter((t) => t.subj === "General Awareness");
    expect(ga.length).toBeGreaterThan(0);
    for (const t of ga) {
      expect(t.primary).toBe("not_attempted");
      expect(t.acc).toBeNull();
      expect(t.tags).not.toContain("attempted_wrong");
    }
  });
  it("tags attempted-but-wrong topics separately from skipped ones", () => {
    const net = weak.find((t) => t.name === "Networking");
    expect(net).toBeDefined();
    expect(net!.tags).toContain("attempted_wrong");
    expect(net!.acc).not.toBeNull();
  });
  it("ranks by recoverable marks, highest first", () => {
    for (let i = 1; i < weak.length; i++) expect(weak[i - 1].recoverable).toBeGreaterThanOrEqual(weak[i].recoverable);
    const t = weak[0];
    expect(t.recoverable).toBeCloseTo(t.wrongMarks + t.skippedMarks);
  });
  it("adds a slow tag when many attempted questions overran", () => {
    const m2 = makeMock();
    const target = m2.analysis.topics.find((t) => t.topic === "MS Excel")!;
    target.qs.forEach((q) => {
      if (q.st !== "skip") q.t = 90;
    });
    const w = rankWeakTopics(m2.analysis, 50).find((t) => t.name === "MS Excel");
    expect(w?.tags).toContain("slow");
  });
});

describe("history", () => {
  const m = makeMock();
  const v = buildVerdict(m.analysis, { score: m.score, maxScore: m.maxScore });
  const fam = examFamily("UP Police Computer Operator (13 December 2026)");
  const mk = (run: number, date: number, quizId = "2934902") =>
    summarizeAttempt({ analysis: m.analysis, verdict: v, quizId, runKey: run, title: "UP Police", family: fam, date });

  it("groups titles of the same exam into one family and honours specific exam keys", () => {
    expect(examFamily("UP Police Computer Operator Mock 2")).toBe(fam);
    expect(examFamily("UP Police Computer Operator (13 December 2026)", "default")).toBe(fam);
    expect(examFamily("Anything", "ssc-cgl")).toBe("k:ssc-cgl");
  });
  it("dedupes by quiz id + run and keeps date order", () => {
    const st = memStore();
    saveHistoryEntry(mk(1, 3000), st);
    saveHistoryEntry(mk(1, 3000), st);
    saveHistoryEntry(mk(2, 1000), st);
    const list = loadHistory(st);
    expect(list.map((x) => x.id)).toEqual(["2934902#2", "2934902#1"]);
  });
  it("is graceful with a single mock and finds recurring weak topics across mocks", () => {
    const one = buildProgress([mk(1, 1)], fam);
    expect(one.mocks).toHaveLength(1);
    expect(one.scorePctDelta).toBeNull();
    expect(one.recurring).toEqual([]);
    const better: MockSummary = { ...mk(3, 3, "other"), score: 120, acc: 80 };
    const p = buildProgress([mk(1, 1), mk(2, 2), better], fam);
    expect(p.mocks).toHaveLength(3);
    expect(p.scorePctDelta).toBeGreaterThan(0);
    const hist = p.recurring.find((r) => r.topic === "History");
    expect(hist).toMatchObject({ weakIn: 3, of: 3 });
  });
  it("counts a recurring topic against the mocks it actually appeared in", () => {
    const noHistory: MockSummary = { ...mk(4, 4), topics: { Geography: [0, 5, 0] } };
    const p = buildProgress([mk(1, 1), mk(2, 2), mk(3, 3), noHistory], fam);
    const hist = p.recurring.find((r) => r.topic === "History");
    // History appears (weak) in 3 of the 4 recent mocks — "of" must be 3, not 4.
    expect(hist).toMatchObject({ weakIn: 3, of: 3 });
  });
  it("stores the target score per exam family", () => {
    const st = memStore();
    expect(loadTarget(fam, st)).toBeNull();
    saveTarget(fam, 118.5, st);
    expect(loadTarget(fam, st)).toBe(118.5);
    expect(loadTarget("t:other", st)).toBeNull();
    saveTarget(fam, null, st);
    expect(loadTarget(fam, st)).toBeNull();
  });
});

describe("AI JSON parsing", () => {
  it("handles fences, prose, trailing commas, smart quotes and wrappers", () => {
    expect(parseAiJsonArray('Sure!\n```json\n[{"n":1,"concept":"OSI layers",}]\n```')).toHaveLength(1);
    expect(parseAiJsonArray("{\u201citems\u201d: [{\u201cn\u201d: 1, \u201cconcept\u201d: \u201cx\u201d}]}")).toHaveLength(1);
    expect(parseAiJsonArray('{"n":1,"concept":"a"} and {"n":2,"concept":"b"}')).toHaveLength(2);
    expect(parseAiJsonArray("no json here")).toEqual([]);
  });
  it("maps items back to the batch by n, falling back to position", () => {
    const got = notesFromAiItems(
      [
        { n: 2, cause: "calculation mistake", concept: "Percent change", fix: "Use base value" },
        { cause: "Concept gap", concept: "Routing layer" },
        { n: 9, concept: "ignored-out-of-range-but-position-3" },
      ],
      3
    );
    expect(got.map((g) => g.idx).sort()).toEqual([0, 1, 2]);
    expect(got.find((g) => g.idx === 1)!.note.cause).toBe("Calculation");
  });
});

describe("concept grouping", () => {
  it("groups questions by topic + normalized concept", () => {
    const m = makeMock();
    const wrong = m.analysis.qs.filter((q) => q.st === "wrong" && q.topic === "Networking").slice(0, 3);
    const notes = Object.fromEntries(
      wrong.map((q, i) => [noteKey(q), { cause: i === 2 ? "Recall" : "Concept gap", concept: i === 1 ? "the OSI Layers" : "OSI layers", why: "", fix: "Network layer routes" }] as const)
    );
    const groups = groupConcepts(m.analysis.qs, notes as never);
    expect(groups).toHaveLength(1);
    expect(groups[0].qs).toHaveLength(3);
    expect(groups[0].cause).toBe("Concept gap");
    expect(groups[0].marksLost).toBeCloseTo(7.5);
  });
});

describe("action plan", () => {
  const m = makeMock();
  const verdict = buildVerdict(m.analysis, { score: m.score, maxScore: m.maxScore, target: 120 });
  const weak = rankWeakTopics(m.analysis);
  const sections = sectionStats(m.analysis);
  const plan = buildActionPlan({ weak, verdict, sections });

  it("builds 7 days led by the top weak topic and ending with a full mock", () => {
    expect(plan.days).toHaveLength(7);
    expect(plan.days[0].focus).toBe(weak[0].name);
    expect(plan.days[6].title).toMatch(/mock/i);
    plan.days.forEach((d) => expect(d.tasks.length).toBeGreaterThan(0));
  });
  it("writes attempt rules for blank sections, negative marking and the target", () => {
    const text = plan.strategy.rules.join("\n");
    expect(text).toMatch(/General Awareness completely blank/);
    expect(text).toMatch(/Negative marking is 0.5/);
    expect(text).toMatch(/target/i);
    expect(plan.strategy.order[plan.strategy.order.length - 1]).toBe("General Awareness");
    expect(plan.strategy.order[0]).toBe("Computer");
  });
  it("is deterministic and has a maintenance plan with no weak topics", () => {
    expect(buildActionPlan({ weak, verdict, sections })).toEqual(plan);
    const p = buildActionPlan({ weak: [], verdict, sections });
    expect(p.days).toHaveLength(7);
  });
  it("puts everything into the coach digest", () => {
    const d = buildCoachDigest({ title: "UP Police", verdict, weak, sections, concepts: [], progress: buildProgress([], "x"), plan });
    expect(d).toMatch(/STUDENT TARGET: 120/);
    expect(d).toMatch(/Not attempted/);
    expect(d).toMatch(/CURRENT 7-DAY PLAN/);
    expect(d).toMatch(/first diagnosed mock/);
  });
});
