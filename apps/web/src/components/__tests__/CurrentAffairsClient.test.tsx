// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CurrentAffairsClient } from "@/components/current-affairs/CurrentAffairsClient";
import { CURRENT_AFFAIRS_QUIZZES } from "@/data/current-affairs";

function installMemoryStorage() {
  const store = new Map<string, string>();
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string, value: string) => {
        store.set(key, String(value));
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      clear: () => {
        store.clear();
      },
      key: (index: number) => Array.from(store.keys())[index] ?? null,
      get length() {
        return store.size;
      },
    },
  });
}

beforeEach(() => {
  installMemoryStorage();
  window.localStorage.clear();
  Object.defineProperty(window, "scrollTo", { value: vi.fn(), writable: true });
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const exactText = (text: string) => (_: string, el: Element | null) =>
  (el?.textContent || "").replace(/\s+/g, " ").trim() === text;

describe("CurrentAffairsClient", () => {
  it("shows all five topic quizzes on the hub", () => {
    render(<CurrentAffairsClient />);
    expect(screen.getByText("Current Affairs 2026")).toBeTruthy();
    for (const quiz of CURRENT_AFFAIRS_QUIZZES) {
      expect(screen.getByText(quiz.title)).toBeTruthy();
    }
    expect(screen.getAllByText("Start Quiz").length).toBe(5);
  });

  it("gives instant feedback with the detailed solution after answering", () => {
    render(<CurrentAffairsClient />);
    fireEvent.click(screen.getAllByText("Start Quiz")[0]);

    const first = CURRENT_AFFAIRS_QUIZZES[0].questions[0];
    expect(screen.getByText(exactText("Question 1 of 62"))).toBeTruthy();
    expect(screen.getByText(first.q)).toBeTruthy();

    const wrongOption = (first.answer + 1) % 4;
    fireEvent.click(screen.getByText(first.options[wrongOption]));
    expect(screen.getByText(/Incorrect — correct answer:/)).toBeTruthy();
    expect(screen.getByText(first.solution, { exact: false })).toBeTruthy();
  });

  it("completes a full quiz, saves the best score and shows the answer review", () => {
    render(<CurrentAffairsClient />);
    fireEvent.click(screen.getAllByText("Start Quiz")[0]);

    const quiz = CURRENT_AFFAIRS_QUIZZES[0];
    quiz.questions.forEach((q, i) => {
      expect(screen.getByText(exactText(`Question ${i + 1} of ${quiz.questions.length}`))).toBeTruthy();
      fireEvent.click(screen.getByText(q.options[q.answer]));
      const isLast = i === quiz.questions.length - 1;
      fireEvent.click(screen.getByText(isLast ? "View Result" : "Next Question"));
    });

    expect(screen.getByText("QUIZ COMPLETE")).toBeTruthy();
    expect(screen.getByText("100% accuracy")).toBeTruthy();
    expect(screen.getByText("Answer Review & Detailed Solutions")).toBeTruthy();

    const saved = JSON.parse(window.localStorage.getItem("sp_ca_progress_v1") || "{}");
    expect(saved[quiz.id].bestPct).toBe(100);
    expect(saved[quiz.id].bestCorrect).toBe(quiz.questions.length);
  });

  it("opens Study Mode with correct answers and solutions", () => {
    render(<CurrentAffairsClient />);
    fireEvent.click(screen.getAllByText("Study All Q&A")[0]);
    expect(screen.getByText(/Study Mode — Awards 2026/)).toBeTruthy();
    expect(screen.getAllByText("Detailed Solution").length).toBe(62);
  });
});
