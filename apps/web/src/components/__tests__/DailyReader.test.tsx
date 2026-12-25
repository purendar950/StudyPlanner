// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { CurrentAffairsHubClient } from "../current-affairs/CurrentAffairsHubClient";
import { articles, practice } from "../current-affairs/daily-editions";

afterEach(cleanup);

it("opens a dated edition, checks answers, switches modes and navigates", () => {
  history.replaceState(null, "", "?date=2026-12-09");
  render(<CurrentAffairsHubClient />);
  expect(screen.getByText("1/11 read")).toBeTruthy();
  fireEvent.click(screen.getByText("UNCLOS"));
  expect(screen.getByText("Correct!")).toBeTruthy();
  fireEvent.click(screen.getByText("One-liner"));
  expect(screen.queryByText("Practice question")).toBeNull();
  fireEvent.click(screen.getByText("Next ›"));
  expect(screen.getByText("2/11 read")).toBeTruthy();
  fireEvent.click(screen.getByText(/Take the daily quiz/));
  fireEvent.click(screen.getByText("UNCLOS"));
  expect(screen.getByText("Score 1/1")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Pick an edition date"));
  fireEvent.click(document.querySelectorAll(".ca-cal-grid button")[8]);
  expect(location.search).toContain("date=2026-12-10");
});

it("provides four distinct options and one answer per update", () => {
  for (const article of articles) {
    const { options, answer } = practice(article);
    expect(new Set(options).size).toBe(4);
    expect(options).toContain(answer);
  }
});
