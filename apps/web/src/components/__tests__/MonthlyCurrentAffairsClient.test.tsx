// @vitest-environment jsdom
import {archivePlan} from "../current-affairs/archive-plan";
import {archive as allMonths} from "@/data/current-affairs/archive";
const plan = {...archivePlan(),seed:allMonths};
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
    render(<MonthlyCurrentAffairsClient plan={plan} />);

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
    render(<MonthlyCurrentAffairsClient plan={plan} initialMonth="october-2026" />);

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

it("finds every archived 2026 Sci-Tech one-liner and opens a December source", async ()=>{
  const {archive} = await import("@/data/current-affairs/archive");
  const topics = archive.filter(m=>m.iso.startsWith("2026-")).flatMap(m=>
    m.data.topics.filter(t=>t.id.replace(/^t-/,"")==="science-technology"));
  const expected=topics.flatMap(t=>t.items);
  const december=dec.topics.find(t=>t.id==="science-technology")!;
  expect(expected.length).toBeGreaterThan(60);
  const {container}=render(<MonthlyCurrentAffairsClient plan={plan} initialQuery="Sci-Tech 2026"/>);
  const rows=()=>container.querySelectorAll(".spca-search-results .spca-row");
  expect(rows()).toHaveLength(40);
  expect(screen.getByText("All "+expected.length)).toBeTruthy();
  const summaries:string[]=[];
  while (true) {
    summaries.push(...Array.from(rows(),r=>r.textContent || ""));
    const next=screen.getByRole("button",{name:"Next"}) as HTMLButtonElement;
    if(next.disabled) break;
    fireEvent.click(next);
  }
  expect(summaries).toHaveLength(expected.length);
  expect(new Set(summaries).size).toBe(expected.length);
  fireEvent.change(screen.getByLabelText("Filter results by month"),{target:{value:"december-2026"}});
  expect(rows()).toHaveLength(december.items.length);
  expect(rows()[0].textContent).toContain(december.items[0].summary);
  fireEvent.click(rows()[0]);
  expect(screen.getByText(/7 · SCI-TECH/)).toBeTruthy();
  expect(screen.getByText("Full year · 2026").getAttribute("href")).toBe("/current-affairs/monthly?q=Sci-Tech+2026");
},30000);

it("debounces monthly downloads, retries and reuses the selected month",async()=>{
  const fetchMonth=vi.fn().mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue({ok:true,json:async()=>dec});
  vi.stubGlobal("fetch",fetchMonth);
  try {
    render(<MonthlyCurrentAffairsClient plan={archivePlan("")} embedded/>);
    const input=screen.getByLabelText("Search current affairs updates");
    for(const value of ["s","sci","sci-tech December 2026"]) fireEvent.change(input,{target:{value}});
    fireEvent.click(await screen.findByRole("button",{name:"Retry"}));
    await screen.findByText("December 2026",{selector:"h3",exact:false});
    expect(fetchMonth).toHaveBeenCalledTimes(2);
    expect(fetchMonth.mock.calls.every(([url])=>url==="/current-affairs/data/december-2026")).toBe(true);
    fireEvent.change(input,{target:{value:"Polity December 2026"}});
    expect(screen.queryByText("Loading current affairs…")).toBeNull();
    expect(fetchMonth).toHaveBeenCalledTimes(2);
  } finally {vi.unstubAllGlobals()}
});
