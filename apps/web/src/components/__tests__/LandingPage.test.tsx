// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LandingPage } from "../LandingPage";

afterEach(cleanup);

describe("LandingPage", () => {
  it("renders hero, real exam groups and opens signup", () => {
    const spy = vi.fn();
    window.addEventListener("spOpenAuth", spy as EventListener);
    render(<LandingPage examGroups={[{ boardId: "ssc", board: "SSC", exams: ["SSC CGL", "SSC MTS"] }]} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("exactly what to fix");
    expect(screen.getByText("Mock series for 2 exams")).toBeTruthy();
    expect(screen.getByText("Sample")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: /Start free/i })[0]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect((spy.mock.calls[0][0] as CustomEvent).detail).toEqual({ stage: "welcome", mode: "signup" });
  });
  it("has no fake coupon input", () => {
    render(<LandingPage />);
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
