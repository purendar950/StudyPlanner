import { describe, expect, it } from "vitest";
import { CURRENT_AFFAIRS_QUIZZES, CURRENT_AFFAIRS_TOTAL_QUESTIONS } from "../index";

describe("Current Affairs 2026 quiz data", () => {
  it("contains the five expected topic quizzes in order", () => {
    expect(CURRENT_AFFAIRS_QUIZZES.map((q) => q.title)).toEqual([
      "Current Affairs: Awards 2026",
      "Current Affairs: Sports 2026",
      "Current Affairs: Summits, Reports and Days",
      "Current Affairs: Defence and Appointments",
      "Space, Missiles and Technology",
    ]);
    expect(CURRENT_AFFAIRS_QUIZZES.map((q) => q.number)).toEqual([1, 2, 3, 4, 5]);
  });

  it("has unique quiz ids and question ids", () => {
    const quizIds = CURRENT_AFFAIRS_QUIZZES.map((q) => q.id);
    expect(new Set(quizIds).size).toBe(quizIds.length);

    const questionIds = CURRENT_AFFAIRS_QUIZZES.flatMap((q) => q.questions.map((item) => item.id));
    expect(questionIds.length).toBe(CURRENT_AFFAIRS_TOTAL_QUESTIONS);
    expect(new Set(questionIds).size).toBe(questionIds.length);
  });

  it("gives every question exactly 4 distinct options, a valid answer index and a detailed solution", () => {
    for (const quiz of CURRENT_AFFAIRS_QUIZZES) {
      expect(quiz.questions.length).toBeGreaterThan(40);
      for (const question of quiz.questions) {
        expect(question.q.trim().length, question.id).toBeGreaterThan(8);
        expect(question.options, question.id).toHaveLength(4);
        const cleaned = question.options.map((opt) => opt.trim());
        cleaned.forEach((opt) => expect(opt.length, question.id).toBeGreaterThan(0));
        expect(new Set(cleaned).size, `duplicate options in ${question.id}`).toBe(4);
        expect(Number.isInteger(question.answer), question.id).toBe(true);
        expect(question.answer, question.id).toBeGreaterThanOrEqual(0);
        expect(question.answer, question.id).toBeLessThanOrEqual(3);
        expect(question.solution.trim().length, question.id).toBeGreaterThan(35);
      }
    }
  });

  it("covers all 317 questions across the five quizzes", () => {
    expect(CURRENT_AFFAIRS_TOTAL_QUESTIONS).toBe(317);
    expect(CURRENT_AFFAIRS_QUIZZES.map((q) => q.questions.length)).toEqual([62, 58, 69, 66, 62]);
  });
});
