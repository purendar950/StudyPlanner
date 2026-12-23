import { describe, expect, it } from "vitest";
import { FALLBACK_EXAM_GROUPS, landingExamGroups, prettyBoardName, prettyExamName } from "./landing";

describe("prettyExamName", () => {
  it("keeps exam acronyms and title-cases words", () => {
    expect(prettyExamName("SSC CGL")).toBe("SSC CGL");
    expect(prettyExamName("DELHI POLICE CONSTABLE")).toBe("Delhi Police Constable");
    expect(prettyExamName("UP POLICE COMPUTER OPERATOR")).toBe("UP Police Computer Operator");
    expect(prettyExamName("RRB Group D")).toBe("RRB Group D");
    expect(prettyExamName("RRB TECHNICIAN GRADE III")).toBe("RRB Technician Grade III");
    expect(prettyExamName("DP HEAD CONSTABLE")).toBe("Delhi Police Head Constable");
  });
  it("prettifies board titles", () => {
    expect(prettyBoardName("SSC EXAMS")).toBe("SSC");
    expect(prettyBoardName("RAILWAY EXAMS")).toBe("Railway");
    expect(prettyBoardName("COMPUTER OPERATOR")).toBe("Computer Operator");
  });
});

describe("landingExamGroups", () => {
  const boards = [
    { id: "ssc", title: "SSC EXAMS" },
    { id: "ib", title: "IB EXAMS" },
    { id: "state", title: "STATE EXAMS", comingSoon: true },
    { id: "cop", title: "COMPUTER OPERATOR" },
  ];
  const exams = [
    { id: "1", title: "CHAPTER WISE PYQ", boardId: "ssc" },
    { id: "2", title: "SSC CGL", boardId: "ssc" },
    { id: "3", title: "SSC TOP QUESTIONS", boardId: "ssc" },
    { id: "4", title: "SSC CGL", boardId: "ssc" },
    { id: "5", title: "SSC GD", boardId: "ssc", hidden: true },
    { id: "6", title: "75 DAYS HARD CHALLENGE", boardId: "ssc" },
    { id: "7", title: "UP POLICE COMPUTER OPERATOR", boardId: "cop" },
    { id: "8", title: "PREPP COMPUTER OPERATOR 2026", boardId: "cop" },
    { id: "9", title: "STATE PCS", boardId: "state" },
  ];
  it("keeps only real, visible, named exams and drops empty / coming-soon boards", () => {
    expect(landingExamGroups(boards, exams)).toEqual([
      { boardId: "ssc", board: "SSC", exams: ["SSC CGL"] },
      { boardId: "cop", board: "Computer Operator", exams: ["UP Police Computer Operator"] },
    ]);
  });
  it("returns [] for an empty catalog so the page falls back", () => {
    expect(landingExamGroups([], [])).toEqual([]);
    expect(FALLBACK_EXAM_GROUPS.length).toBeGreaterThan(0);
  });
});
