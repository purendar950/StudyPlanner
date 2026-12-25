// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MonthlyCurrentAffairsClient } from "@/components/current-affairs/MonthlyCurrentAffairsClient";

import dec from "@/data/current-affairs/monthly/december-2026.json";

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
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("MonthlyCurrentAffairsClient", () => {
  it("lists months in the hub and opens December 2026 with Detailed + One-liner modes", () => {
    render(<MonthlyCurrentAffairsClient />);

    expect(screen.getByRole("heading", { name: "Monthly" })).toBeTruthy();
    expect(screen.getByText("December 2026")).toBeTruthy();
    expect(screen.getByText("October 2026")).toBeTruthy();

    // Open December 2026 in Detailed mode
    const card = screen.getByText("December 2026").closest(".spca-mcard") as HTMLElement;
    fireEvent.click(within(card).getByText("Read by topic"));
    expect(screen.getByText(new RegExp(dec.total + " updates by topic"))).toBeTruthy();
    expect(screen.getByText("Remember for the exam")).toBeTruthy();
    expect(screen.getByText("Background · Connect to static GK")).toBeTruthy();
    expect(screen.getByText("How it can be asked")).toBeTruthy();
    expect(screen.getByText(new RegExp("Update 1 of " + dec.total + " this month"))).toBeTruthy();

    // Switch to One-liner mode and check table headers + rows
    fireEvent.click(screen.getByRole("button", { name: "One-liner" }));
    expect(screen.getByText("ONE-LINER")).toBeTruthy();
    expect(screen.getByText("5 Dec")).toBeTruthy();

    // Switch topic via right rail (Appointments)
    fireEvent.click(screen.getByRole("button", { name: /Appointments/ }));
    expect(screen.getByText("2 · APPOINTMENTS")).toBeTruthy();
  });

  it("tracks read progress, bookmarks, and topic list navigation", () => {
    render(<MonthlyCurrentAffairsClient initialMonth="october-2026" />);

    expect(screen.getByText(/352 updates by topic/)).toBeTruthy();
    expect(screen.getByText("1 · POLITY")).toBeTruthy();

    // Save the current update
    fireEvent.click(screen.getByRole("button", { name: "🔖 Save" }));
    expect(screen.getByRole("button", { name: "🔖 Saved" })).toBeTruthy();

    // Next update increments position and read count
    fireEvent.click(screen.getByRole("button", { name: "Next ›" }));
    expect(screen.getByText(/Update 2 of 352 this month/)).toBeTruthy();

    // Open topic list view via "list ›"
    fireEvent.click(screen.getByRole("button", { name: /Polity: .*list/ }));
    expect(screen.getByText(/Polity · October 2026/)).toBeTruthy();
  });
});
