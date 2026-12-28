// @vitest-environment jsdom
import {archivePlan} from "../current-affairs/archive-plan";
import {archive as allMonths} from "@/data/current-affairs/archive";
const plan = {...archivePlan(),seed:allMonths};
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { CurrentAffairsHubClient } from "../current-affairs/CurrentAffairsHubClient";
import { articles, dates, editionQuestions, editions, practice } from "../current-affairs/daily-editions";

beforeEach(() => { window.localStorage?.clear(); });
afterEach(cleanup);

it("opens a dated edition, checks answers, switches modes and navigates", () => {
  history.replaceState(null, "", "?date=2026-12-09");
  render(<CurrentAffairsHubClient plan={plan} />);
  expect(screen.getByText("1/11 read")).toBeTruthy();
  fireEvent.click(screen.getByText("UNCLOS"));
  expect(screen.getByText("Correct!")).toBeTruthy();
  fireEvent.click(screen.getByText("One-liner"));
  expect(screen.queryByText("Practice question")).toBeNull();
  const lines = screen.getByRole("list", { name: "Edition one-liners" });
  const rows = within(lines).getAllByRole("listitem");
  expect(rows.length).toBe(11);
  const items = editions.get("2026-12-09")!;
  rows.forEach((row, i) => expect(row.textContent).toContain(items[i].summary));
  expect(rows[0].querySelector("b")?.textContent).toBe("Union Cabinet");
  expect(rows[0].textContent).toContain("3×");
  expect(rows[10].textContent).toContain("NASA");
  expect(rows[10].textContent).toContain("1×");
  expect(screen.getByText("1/11 read")).toBeTruthy();
  fireEvent.click(within(rows[1]).getByRole("button"));
  expect(screen.getByText("Update 2 of 11")).toBeTruthy();
  expect(screen.getByText("2/11 read")).toBeTruthy();
  fireEvent.click(screen.getByText(/Take the 9 Dec quiz/));
  fireEvent.click(screen.getByText("UNCLOS"));
  expect(screen.getByText("Score 1/1")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Pick an edition date"));
  fireEvent.click(within(document.querySelector(".ca-cal-grid") as HTMLElement).getByRole("button", { name: "10" }));
  expect(location.search).toContain("date=2026-12-10");
});

it("provides four distinct options and one answer per update", () => {
  for (const article of articles) {
    const { options, answer } = practice(article);
    expect(new Set(options).size).toBe(4);
    expect(options).toContain(answer);
  }
});

it("keeps the full edition on day changes and opens the selected article from the sidebar", () => {
  history.replaceState(null, "", "?date=2026-12-09&mode=oneliner");
  render(<CurrentAffairsHubClient plan={plan} />);
  expect(screen.getByText("0/11 read")).toBeTruthy();
  fireEvent.keyDown(window, { key: "ArrowLeft" });
  expect(screen.getByText("One-liners · 08 Dec 2026 edition")).toBeTruthy();
  expect(location.search).toContain("mode=oneliner");
  fireEvent.click(screen.getByText("Next day ›"));
  expect(screen.getByText("One-liners · 09 Dec 2026 edition")).toBeTruthy();
  fireEvent.keyDown(window, { key: "ArrowRight" });
  expect(screen.getByText("One-liners · 10 Dec 2026 edition")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("2026-12-09 edition"));
  fireEvent.click(within(screen.getByRole("complementary")).getByText(/NASA released/));
  expect(screen.getByText("Update 11 of 11")).toBeTruthy();
  expect(location.search).not.toContain("mode=oneliner");
  fireEvent.keyDown(window, { key: "ArrowLeft" });
  expect(screen.getByText("Update 10 of 11")).toBeTruthy();
});

it("finishes the date-specific quiz and returns to the one-liner list", () => {
  history.replaceState(null, "", "?date=2026-12-09&mode=oneliner");
  render(<CurrentAffairsHubClient plan={plan} />);
  const launchers = screen.getAllByText("Take the 9 Dec quiz · 15 Q");
  expect(launchers.length).toBe(2);
  fireEvent.click(launchers[0]);
  const questions = editionQuestions(editions.get("2026-12-09")!);
  expect(new Set(questions.map(q => q.prompt)).size).toBe(15);
  questions.forEach((q, index) => {
    expect(screen.getByText(q.prompt)).toBeTruthy();
    fireEvent.click(within(screen.getByRole("article")).getByText(q.answer));
    if (index < questions.length - 1) fireEvent.click(screen.getByText("Next question →"));
  });
  expect(screen.getByText("Score 15/15")).toBeTruthy();
  fireEvent.click(screen.getByText("Finish quiz"));
  expect(screen.getByText("One-liners · 09 Dec 2026 edition")).toBeTruthy();
});

it.each([dates[0], dates[dates.length - 1]])("stops at the archive boundary %s", date => {
  history.replaceState(null, "", "?date=" + date + "&mode=oneliner");
  render(<CurrentAffairsHubClient plan={plan} />);
  const first = date === dates[0];
  const button = screen.getByText(first ? "‹ Previous day" : "Next day ›") as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.keyDown(window, { key: first ? "ArrowLeft" : "ArrowRight" });
  expect(location.search).toContain(date);
});
