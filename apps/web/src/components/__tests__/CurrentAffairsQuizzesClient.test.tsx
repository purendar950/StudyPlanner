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

it("offers one or multiple news months in the standard test picker", async ()=>{
  const {archive} = await import("@/data/current-affairs/archive");
  const count=(iso:string)=>archive.find(m=>m.iso===iso)!.data.topics.find(t=>t.id.endsWith("science-technology"))!.items.length;
  const {container}=render(<CurrentAffairsQuizzesClient/>);
  fireEvent.change(screen.getByLabelText("Quiz year"),{target:{value:"2026"}});
  fireEvent.change(screen.getByLabelText("Quiz topic"),{target:{value:"science-technology"}});
  const pick=(month:string)=>fireEvent.click(container.querySelector('.nq-months button[aria-label^="'+month+' "]')!);
  pick("Jan");
  expect(screen.getByText(/Jan 2026 · .* practice questions/)).toBeTruthy();
  pick("Mar");
  const n=count("2026-01")+count("2026-03");
  fireEvent.change(screen.getByLabelText("Number of quiz questions"),{target:{value:String(n)}});
  fireEvent.click(screen.getByText("Start quiz · "+n+" Q"));
  expect(screen.getByText("Sci-Tech · Jan, Mar 2026 · "+n+" Q")).toBeTruthy();
  expect(screen.getByText("Select Test Interface")).toBeTruthy();
  fireEvent.click(screen.getByText("Cancel"));
  fireEvent.click(screen.getByText("All months"));
  expect(screen.getByText(/12 months · .* practice questions/)).toBeTruthy();
});
