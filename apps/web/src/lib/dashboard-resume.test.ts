import { expect, it } from "vitest";
import type { DashboardPaused } from "./dashboard-activity";
import { getDashboardResume } from "./dashboard-resume";

const paused: DashboardPaused = {
  quizId: "rrb-01", quizTitle: "Group D Mock 1", attemptsKey: "group-d", createdAt: "2026-12-31T08:22:00Z",
  resumeState: { iface: "tcs", runMode: "cbt", answeredCount: 12, totalQuestions: 50, secondsLeft: 425 },
};

it("opens the latest paused mock in its original player without a reattempt", () => {
  const current = getDashboardResume([paused, { ...paused, quizId: "older" }])!;
  expect(current).toMatchObject({ title: "Group D Mock 1", answered: 12, total: 50, secondsLeft: 425 });
  const url = new URL(current.href, "https://study.test");
  expect(url.pathname).toBe("/test");
  expect(Object.fromEntries(url.searchParams)).toEqual({
    id: "rrb-01", ak: "group-d", b: "railway", interface: "tcs", run: "cbt", resume: "1",
  });
});

it("excludes expired timers, malformed counts and temporary custom tests", () => {
  const unusable = [
    { ...paused, quizId: "saved-custom" },
    { ...paused, quizId: "saved-custom-currentaffairs" },
    { ...paused, quizId: "invalid&mode=reattempt" },
    { ...paused, section: "Reasoning" },
    { ...paused, resumeState: { ...paused.resumeState, totalQuestions: 0 } },
    { ...paused, resumeState: { ...paused.resumeState, answeredCount: 51 } },
    { ...paused, resumeState: { ...paused.resumeState, secondsLeft: 0 } },
  ];
  expect(getDashboardResume([])).toBeNull();
  expect(getDashboardResume(unusable)).toBeNull();
  expect(getDashboardResume([...unusable, paused])?.title).toBe(paused.quizTitle);
});

it("preserves section names and does not invent time for section timers", () => {
  const current = getDashboardResume([{ ...paused, quizId: "rrb-01-maths&reasoning", section: "Maths & Reasoning",
    resumeState: { ...paused.resumeState, secondsLeft: null } }])!;
  const params = new URL(current.href, "https://study.test").searchParams;
  expect(params.get("id")).toBe("rrb-01");
  expect(params.get("section")).toBe("Maths & Reasoning");
  expect(current.secondsLeft).toBeNull();
});

it("supports legacy parts and untimed practice", () => {
  const current = getDashboardResume([{ ...paused, quizId: "rrb-01-part-7", quizTitle: "",
    resumeState: { ...paused.resumeState, runMode: "practice_notimer", secondsLeft: 0 } }])!;
  expect(current.title).toBe("rrb 01");
  expect(current.href).toContain("id=rrb-01&");
  expect(current.href).toContain("section=PART-7");
  expect(current.href).toContain("run=practice_notimer");
  expect(current.secondsLeft).toBeNull();
});
