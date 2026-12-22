import { describe, expect, it, vi } from "vitest";
import { computeQuizScores, decodeResponseStream, encodeResponseStream } from "../stream-codec";
import {
  buildSectionTimers,
  countSectionStatuses,
  getDefaultOptionalSelection,
  getEffectiveSections,
  parseOptionalGroups,
} from "../test-helpers";
import { getActivePassSummary, hasPassFor } from "../supabase";
import { buildNode, isExemptFreeExam } from "../hub-engine";
import {
  ALL_SPEED_TOPICS,
  buildReferenceRows,
  generateSpeedQuestion,
  SPEED_SECTIONS,
} from "../speed-math";
import {
  applySolutionsMap,
  fmtTime,
  normalizeSections,
  parseReleaseLock,
  parseSolutionVideo,
  pickRecommendedIndex,
  resolveExamBoard,
} from "../test-session";
import type { AssembledQuiz, QuizQuestion } from "../types";

function makeQ(id: string, answer = "1", cor = 2, neg = 0.5): QuizQuestion {
  return {
    id,
    quid: id,
    question: { en: `Q ${id}`, hi: "" },
    option_1: { en: "A", hi: "" },
    option_2: { en: "B", hi: "" },
    option_3: { en: "C", hi: "" },
    option_4: { en: "D", hi: "" },
    answer,
    solution_text: { en: "Sol", hi: "" },
    correct_score: cor,
    negative_score: neg,
  };
}

describe("stream-codec", () => {
  it("encodes and decodes response streams cleanly", () => {
    const sections = {
      Maths: [makeQ("Q1"), makeQ("Q2")],
      English: [makeQ("Q3")],
    };
    const stream = encodeResponseStream(
      ["Maths", "English"],
      sections,
      { Q1: "2", Q3: "4" },
      { Q1: 12.4, Q2: 5 },
      { Q1: true }
    );
    expect(stream).toBe("2:12:Y|0:5|4:0");

    const decoded = decodeResponseStream(stream, ["Maths", "English"], sections);
    expect(decoded.answers).toEqual({ Q1: "2", Q3: "4" });
    expect(decoded.questionTime).toEqual({ Q1: 12, Q2: 5 });
    expect(decoded.marked).toEqual({ Q1: true });
  });

  it("computes scores with 1/3 negative marking and qualifying sections", () => {
    const sections = {
      Maths: [makeQ("Q1", "1", 3, 1), makeQ("Q2", "2", 3, 1)],
      Computer: [makeQ("Q3", "4", 3, 1)],
    };
    const res = computeQuizScores(
      ["Maths", "Computer"],
      sections,
      { Q1: "1", Q2: "1", Q3: "4" },
      { Maths: 100, Computer: 40 },
      ["Computer"]
    );
    expect(res.totalMarks).toBe(2);
    expect(res.maxTotalMarks).toBe(6);
    expect(res.totalCorrect).toBe(1);
    expect(res.totalWrong).toBe(1);
    expect(res.sectionalData.Computer.score).toBe(3);
  });
});

describe("test-helpers and test-session", () => {
  it("resolves optional groups, section timers, and section counts", () => {
    const quiz: AssembledQuiz = {
      meta: {
        id: "ssc-1",
        title: "SSC",
        type: "free",
        duration_seconds: 3600,
        correct_score: 2,
        negative_score: 0.5,
        attemptsKey: "ssc",
        optional_groups: [["English", "Hindi"]],
        section_timers: { Maths: 1200 },
      },
      sections: {
        Maths: [makeQ("M1"), makeQ("M2")],
        English: [makeQ("E1")],
        Hindi: { questions: [makeQ("H1")], time_seconds: 900 },
      },
    };

    const { names, map } = normalizeSections(quiz);
    expect(names).toEqual(["Maths", "English", "Hindi"]);

    const groups = parseOptionalGroups(quiz.meta, names);
    expect(groups).toEqual([["English", "Hindi"]]);
    expect(getDefaultOptionalSelection(groups)).toEqual({ 0: "English" });
    expect(getEffectiveSections(names, groups, { 0: "Hindi" })).toEqual(["Maths", "Hindi"]);

    expect(buildSectionTimers(quiz, names)).toEqual({ Maths: 1200, Hindi: 900 });
    expect(countSectionStatuses(map.Maths, { M1: "1" }, { M2: true }, { M1: true })).toEqual({
      total: 2,
      answered: 1,
      notAnswered: 1,
      marked: 1,
      notVisited: 0,
    });

    const patched = applySolutionsMap(map, {
      E1: { answer: "3", solution_text: { en: "Updated", hi: "" } },
    });
    expect(patched.English[0].answer).toBe("3");
    expect(fmtTime(3665)).toBe("1:01:05");
  });
});

describe("spStore.enforceMaxAttempts", () => {
  it("evicts oldest completed results first and keeps newer unfinished states", async () => {
    const store = new Map<string, string>();
    const localStorageMock = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      get length() {
        return store.size;
      },
    };

    vi.stubGlobal("window", { localStorage: localStorageMock });
    vi.stubGlobal("localStorage", localStorageMock);
    vi.resetModules();

    const { spStore } = await import("../sp-store");
    await spStore.ready;

    // Seed 26 attempts out of timestamp order (oldest is id_05)
    for (let i = 0; i < 26; i++) {
      const ts = i === 5 ? 1000 : 10000 + i * 100;
      spStore.set(`result_u1_q${i}`, JSON.stringify({ payload: { submittedAt: ts } }));
    }
    // Active unfinished state for q5 with newer timestamp should NOT be deleted
    spStore.set("state_u1_q5", JSON.stringify({ updatedAt: 999999 }));

    spStore.enforceMaxAttempts("u1");

    expect(spStore.get("result_u1_q5")).toBeNull();
    expect(spStore.get("result_u1_q0")).not.toBeNull();
    expect(spStore.get("state_u1_q5")).not.toBeNull();

    vi.unstubAllGlobals();
  });

  it("parses and sanitizes solution_video URLs safely", () => {
    expect(parseSolutionVideo("")).toBeNull();
    expect(parseSolutionVideo("javascript:alert(1)")).toBeNull();
    expect(parseSolutionVideo("https://youtu.be/dQw4w9WgXcQ")).toEqual({
      kind: "youtube",
      src: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0",
      href: "https://youtu.be/dQw4w9WgXcQ",
    });
    expect(parseSolutionVideo("https://www.youtube.com/watch?v=abc_DEF-123")).toEqual({
      kind: "youtube",
      src: "https://www.youtube-nocookie.com/embed/abc_DEF-123?rel=0",
      href: "https://www.youtube.com/watch?v=abc_DEF-123",
    });
    expect(parseSolutionVideo("https://cdn.example.com/sol/q1.mp4")).toEqual({
      kind: "video",
      src: "https://cdn.example.com/sol/q1.mp4",
      href: "https://cdn.example.com/sol/q1.mp4",
    });
    expect(parseSolutionVideo("https://vimeo.com/12345")).toEqual({
      kind: "link",
      src: "https://vimeo.com/12345",
      href: "https://vimeo.com/12345",
    });
  });

  it("matches passes case-insensitively with rrb/railway alias and all wildcard", () => {
    const future = Math.floor(Date.now() / 1000) + 3600;
    const baseProf = { id: "u1", email: "", username: "Ravi", full_name: "Ravi", role: "user", is_paid: true };

    expect(
      hasPassFor(["railway"], {
        ...baseProf,
        passes: [{ id: "p1", exp: future, name: "RRB Pass", includes: ["RRB"] }],
      })
    ).toBe(true);

    expect(
      hasPassFor(["cop"], {
        ...baseProf,
        passes: [{ id: "p2", exp: future, name: "All Pass", includes: ["ALL"] }],
      })
    ).toBe(true);

    expect(
      hasPassFor(["ssc"], {
        ...baseProf,
        passes: [{ id: "p1", exp: future, name: "RRB Pass", includes: ["rrb"] }],
      })
    ).toBe(false);

    // all-access pass unlocks everything even if package_items join returned empty
    expect(
      hasPassFor(["railway"], {
        ...baseProf,
        passes: [{ id: "all-access", exp: future, name: "Complete All-Exams Pass", includes: [] }],
      })
    ).toBe(true);

    // getActivePassSummary uses the same pass-derived scope as cards
    expect(
      getActivePassSummary({
        ...baseProf,
        passes: [{ id: "p1", exp: future, name: "SSC Pass", includes: ["ssc"] }],
      }).scopeLabel
    ).toBe("SSC PASS");
    expect(
      getActivePassSummary({
        ...baseProf,
        passes: [{ id: "all-access", exp: future, name: "Complete All-Exams Pass", includes: [] }],
      }).scopeLabel
    ).toBe("ALL EXAMS");
  });

  it("resolves board back links, releaseDate locks, and recommended mock order", () => {
    expect(resolveExamBoard({ id: "ALP-1", attemptsKey: "alp", pkg: "rrb" })).toBe("railway");
    expect(resolveExamBoard({ id: "UPP-COP-1", attemptsKey: "upp-cop", pkg: "cop" })).toBe("cop");
    expect(resolveExamBoard({ id: "CGL-1", attemptsKey: "cgl" }, "ssc")).toBe("ssc");

    const now = new Date(2026, 11, 17);
    expect(parseReleaseLock("locked", now).manual).toBe(true);
    expect(parseReleaseLock("25-12-2026", now).byDate).toBe(true);
    expect(parseReleaseLock("10-12-2026", now).byDate).toBe(false);

    const mocks = [
      { id: "m1", marks: 100 },
      { id: "m2", marks: 100 },
      { id: "m3", marks: 100 },
    ];
    // Next unattempted after latest attempted (m2) -> m3
    expect(pickRecommendedIndex(mocks, { m2: { status: "completed", score: 80 } })).toBe(2);
    // All attempted -> weakest score (m1)
    expect(
      pickRecommendedIndex(mocks, {
        m1: { status: "completed", score: 40 },
        m2: { status: "completed", score: 85 },
        m3: { status: "completed", score: 75 },
      })
    ).toBe(0);
  });

  it("enforces 2 free demos per paid series while keeping Vocab & Current Affairs free", () => {
    const cglNode = buildNode({
      id: "cgl",
      title: "SSC CGL",
      lists: {
        full_mocks: {
          label: "Full Mocks",
          kind: "full",
          items: [
            { id: "M1", title: "Mock 1", qs: 100, marks: 200, type: "free" },
            { id: "M2", title: "Mock 2", qs: 100, marks: 200, type: "paid" },
            { id: "M3", title: "Mock 3", qs: 100, marks: 200, type: "free" },
            { id: "M4", title: "Mock 4", qs: 100, marks: 200, type: "paid" },
          ],
        },
      },
    });
    const listItems = cglNode.lists[0].items;
    expect(listItems.map((m) => m.type)).toEqual(["free", "free", "paid", "paid"]);
    expect(listItems.map((m) => Boolean(m.isDemo))).toEqual([true, true, false, false]);

    const vocabNode = buildNode({
      id: "vocab",
      title: "SSC Vocab",
      items: { id: "SSC-VOCAB-SYN", title: "Synonyms", parts: [25, 25, 25, 25], type: "free" },
    });
    expect(vocabNode.lists[0].items.every((m) => m.type === "free")).toBe(true);
    expect(isExemptFreeExam("vocab")).toBe(true);
    expect(isExemptFreeExam("current-affairs-data.json")).toBe(true);
    expect(isExemptFreeExam("cgl")).toBe(false);
  });
});

describe("speed-math calculations engine", () => {
  it("generates valid questions across all 25 topics and respects custom multiplication bounds", () => {
    expect(ALL_SPEED_TOPICS).toHaveLength(25);
    expect(SPEED_SECTIONS.length).toBe(5);

    for (const topic of ALL_SPEED_TOPICS) {
      const q = generateSpeedQuestion(topic.key);
      expect(q.q.length).toBeGreaterThan(2);
      expect(q.ans.length).toBeGreaterThan(0);
      expect(q.hint.length).toBeGreaterThan(0);
      if (q.type === "mcq") {
        expect(q.choices?.length).toBe(4);
        expect(q.choices).toContain(q.ans);
      }
    }

    for (let i = 0; i < 15; i++) {
      const mq = generateSpeedQuestion("multiplication", {
        cfg: { from1: 12, from2: 14, to1: 6, to2: 8 },
        tableType: 1,
      });
      const prod = Number(mq.ans);
      expect(prod).toBeGreaterThanOrEqual(72);
      expect(prod).toBeLessThanOrEqual(112);
    }

    const alphaRows = buildReferenceRows("alpha", {});
    expect(alphaRows).toHaveLength(26);
    expect(alphaRows[0]).toContain("A = 1");
  });
});
