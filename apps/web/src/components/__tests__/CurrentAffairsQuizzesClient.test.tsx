// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CurrentAffairsQuizzesClient } from "@/components/current-affairs/CurrentAffairsQuizzesClient";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("CurrentAffairsQuizzesClient", () => {
  it("renders Blackbook-style Quizzes and tests layout with daily, weekly and monthly cards", () => {
    render(<CurrentAffairsQuizzesClient />);
    expect(screen.getByRole("heading", { name: "Quizzes and tests" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Daily quizzes" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Weekly tests" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Monthly tests" })).toBeTruthy();
    expect(screen.getAllByText("December 2026").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("October 2026").length).toBeGreaterThanOrEqual(1);
  });

  it("filters daily quizzes between All, Not taken and Taken", () => {
    render(<CurrentAffairsQuizzesClient />);
    fireEvent.click(screen.getByRole("button", { name: "Taken 0" }));
    expect(screen.getByText("No daily quiz taken yet.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getAllByRole("link", { name: "Read" }).length).toBeGreaterThan(0);
  });
});
