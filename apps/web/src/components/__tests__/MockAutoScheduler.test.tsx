// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { dailyTotal, MockAutoScheduler, stepMix } from "../MockAutoScheduler";
import { generateMocks, getMockOptions } from "@/lib/planner-client";

vi.mock("@/lib/planner-client", () => ({
  getMockOptions: vi.fn(),
  generateMocks: vi.fn(),
  previewMocks: vi.fn(),
  addSelectedMocks: vi.fn(),
  PLANNER_EXAM_CHOICES: [
    { exam: "cgl", board: "ssc", label: "SSC CGL" },
    { exam: "ntpcg", board: "railway", label: "RRB NTPC (Grad)" },
  ],
}));

const mix = { full: 1, sectional: 0, chapter: 0, topic: 0 };

describe("MockAutoScheduler pure helpers", () => {
  it("stepMix clamps 0..10 and changes only one kind", () => {
    expect(stepMix(mix, "full", 1).full).toBe(2);
    expect(stepMix(mix, "full", -5).full).toBe(0);
    expect(stepMix({ ...mix, full: 10 }, "full", 1).full).toBe(10);
    expect(stepMix(mix, "topic", 1).full).toBe(1);
  });
  it("dailyTotal sums all four kinds", () => {
    expect(dailyTotal({ full: 2, sectional: 1, chapter: 3, topic: 0 })).toBe(6);
  });
});

describe("MockAutoScheduler UI", () => {
  beforeEach(() => {
    cleanup();
    vi.mocked(getMockOptions).mockResolvedValue({ full: [], sectional: [], chapter: [], topic: [] });
    vi.mocked(generateMocks).mockResolvedValue({ items: [{ id: "i1" }], skipped: [] });
  });

  it("shows four kind rows with steppers and per-day total", () => {
    render(<MockAutoScheduler planId="p1" onGenerated={() => undefined} />);
    for (const label of ["Full mocks", "Sectional mocks", "Chapter-wise", "Topic-wise"]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.getByText("1 mocks / day")).toBeTruthy();
  });

  it("generate calls endpoint with the exact mix and shows toast", async () => {
    render(<MockAutoScheduler planId="p1" onGenerated={() => undefined} />);
    await fireEvent.click(screen.getByText("Load mocks"));
    await waitFor(() => expect(getMockOptions).toHaveBeenCalledWith("cgl", "ssc"));
    await fireEvent.click(screen.getByText("Generate schedule"));
    await waitFor(() => expect(generateMocks).toHaveBeenCalledWith(expect.objectContaining({
      planId: "p1",
      mix: { full: 1, sectional: 0, chapter: 0, topic: 0 },
      runMode: "cbt",
    })));
    await waitFor(() => expect(screen.getByText(/Scheduled 1 mocks/)).toBeTruthy());
  });
});
