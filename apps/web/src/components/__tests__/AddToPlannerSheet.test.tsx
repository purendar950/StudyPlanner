// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AddToPlannerSheet } from "../AddToPlannerSheet";
import {
  addMocksToPlanner,
  createStudyPlan,
  getCatalogScope,
  listPlans,
} from "@/lib/planner-client";
import { getLocalProfile } from "@/lib/supabase";
import type { CatalogScopePayload } from "@/lib/planner-scope-client";
import { todayIso } from "@/lib/planner-scope-client";

vi.mock("next/link", async () => {
  const React = await import("react");
  return {
    default: ({
      href,
      children,
      ...rest
    }: {
      href: string;
      children?: React.ReactNode;
      [key: string]: unknown;
    }) => React.createElement("a", { href, ...rest }, children),
  };
});

vi.mock("@/lib/planner-client", () => ({
  addMocksToPlanner: vi.fn(),
  createStudyPlan: vi.fn(),
  getCatalogScope: vi.fn(),
  listPlans: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  getLocalProfile: vi.fn(),
}));

const PAYLOAD: CatalogScopePayload = {
  scope: {
    path: "pyq-mock/tier1/2026",
    title: "2026",
    parentTitle: "Tier I",
    exam: "cgl",
    board: "ssc",
    isSeries: true,
    hasSeriesChildren: false,
    mocks: 3,
    unlocked: 1,
    locked: 2,
  },
  types: [
    {
      key: "full",
      kind: "full",
      section: "",
      label: "Full mocks",
      count: 3,
      unlocked: 1,
      locked: 2,
      available: 2,
      scheduled: 1,
      qs: 100,
      time: "60 Min",
      marks: 200,
      next: [
        { title: "CGL 2026 Full 2", locked: false },
        { title: "CGL 2026 Full 3", locked: true },
      ],
    },
    {
      key: "sectional:MATH",
      kind: "sectional",
      section: "MATH",
      label: "Maths",
      count: 3,
      unlocked: 1,
      locked: 2,
      available: 3,
      scheduled: 0,
      qs: 25,
      time: "15 Min",
      marks: 50,
      next: [
        { title: "CGL 2026 Full 1 — Maths", locked: false },
        { title: "CGL 2026 Full 2 — Maths", locked: false },
        { title: "CGL 2026 Full 3 — Maths", locked: true },
      ],
    },
  ],
};

const PROFILE = { username: "u", is_paid: false } as never;

function renderSheet(overrides: Partial<React.ComponentProps<typeof AddToPlannerSheet>> = {}) {
  const onClose = vi.fn();
  const onToast = vi.fn();
  const utils = render(
    <AddToPlannerSheet
      open
      onClose={onClose}
      exam="cgl"
      board="ssc"
      path="pyq-mock/tier1/2026"
      title="2026"
      parentTitle="Tier I"
      mode="series"
      profile={PROFILE}
      onToast={onToast}
      {...overrides}
    />
  );
  return { ...utils, onClose, onToast };
}

describe("AddToPlannerSheet", () => {
  beforeEach(() => {
    vi.mocked(getCatalogScope).mockResolvedValue(PAYLOAD);
    vi.mocked(getLocalProfile).mockReturnValue(PROFILE);
    vi.mocked(listPlans).mockResolvedValue([]);
    vi.mocked(createStudyPlan).mockResolvedValue({ id: "pl-new" });
    vi.mocked(addMocksToPlanner).mockResolvedValue({
      items: [
        { id: "i1", title: "CGL 2026 Full 2", scheduled_date: todayIso(), duration: "60m" },
        { id: "i2", title: "CGL 2026 Full 3", scheduled_date: todayIso(), duration: "60m" },
      ],
      skipped: [],
      requested: 2,
      available: 2,
      scheduled: 2,
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("loads scope, previews the schedule, creates a plan and adds mocks", async () => {
    const { onToast } = renderSheet();

    await waitFor(() =>
      expect(getCatalogScope).toHaveBeenCalledWith("cgl", "ssc", "pyq-mock/tier1/2026")
    );
    expect(await screen.findByText("Full mocks")).toBeTruthy();
    expect(screen.getByText("Maths")).toBeTruthy();
    expect(screen.getByText("100 Qs · 60 Min · 200 Marks")).toBeTruthy();
    expect(screen.getByText("2 of 3")).toBeTruthy();
    expect(screen.getAllByText("1 free")).toHaveLength(2);
    expect(screen.getAllByText("2 paid")).toHaveLength(2);
    expect(screen.getByText(/Paid mocks can be added now/)).toBeTruthy();
    expect(screen.getByText("CGL 2026 Full 2")).toBeTruthy();
    expect(screen.getByText("1 mock · 1/day")).toBeTruthy();

    fireEvent.click(screen.getByLabelText("Increase mock count"));
    expect(screen.getByText("2 mocks · 1/day")).toBeTruthy();
    expect(screen.getByText("CGL 2026 Full 3")).toBeTruthy();
    expect(screen.getByLabelText("Paid mock, locked until unlocked")).toBeTruthy();

    fireEvent.click(screen.getByLabelText("Increase mocks per day"));
    expect(screen.getByText("2 mocks · 2/day")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Add 2 mocks to planner" }));

    await waitFor(() => expect(createStudyPlan).toHaveBeenCalledWith("cgl", "ssc"));
    await waitFor(() =>
      expect(addMocksToPlanner).toHaveBeenCalledWith({
        planId: "pl-new",
        exam: "cgl",
        board: "ssc",
        path: "pyq-mock/tier1/2026",
        kind: "full",
        section: "",
        count: 2,
        startDate: todayIso(),
        perDay: 2,
        runMode: "cbt",
        interface: "ediquity",
        byTopic: false,
      })
    );
    expect(await screen.findByText("Scheduled 2 mocks")).toBeTruthy();
    expect(screen.getByText("Skipped duplicates")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Open planner" });
    expect(link.getAttribute("href")).toBe("/planner");
    expect(onToast).toHaveBeenCalledWith("Added 2 mocks to planner");
  });

  it("selects a sectional type and reuses the latest existing plan", async () => {
    vi.mocked(listPlans).mockResolvedValue([
      { id: "pl-old", created_at: "2026-01-01T00:00:00Z" },
      { id: "pl-latest", created_at: "2026-11-01T00:00:00Z" },
    ]);
    vi.mocked(addMocksToPlanner).mockResolvedValue({
      items: [
        { id: "m1", title: "CGL 2026 Full 1 — Maths", scheduled_date: "2026-12-20", duration: "15m" },
        { id: "m2", title: "CGL 2026 Full 2 — Maths", scheduled_date: "2026-12-21", duration: "15m" },
      ],
      skipped: [{ id: "m3", reason: "duplicate on this date" }],
      requested: 3,
      available: 3,
      scheduled: 2,
    });
    renderSheet();

    await screen.findByText("Maths");
    fireEvent.click(screen.getByRole("radio", { name: /Maths/ }));
    expect(screen.getByText("25 Qs · 15 Min · 50 Marks")).toBeTruthy();
    expect(screen.getByText("CGL 2026 Full 1 — Maths")).toBeTruthy();
    expect(screen.getByText("1 mock · 1/day")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getByText("3 mocks · 1/day")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add 3 mocks to planner" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Add 3 mocks to planner" }));
    await waitFor(() =>
      expect(addMocksToPlanner).toHaveBeenCalledWith(
        expect.objectContaining({
          planId: "pl-latest",
          kind: "sectional",
          section: "MATH",
          count: 3,
          perDay: 1,
        })
      )
    );
    expect(createStudyPlan).not.toHaveBeenCalled();
    expect(await screen.findByText("Scheduled 2 mocks")).toBeTruthy();
    expect(screen.getByText(/1 duplicate skipped/)).toBeTruthy();
    expect(screen.getByText("CGL 2026 Full 1 — Maths")).toBeTruthy();
  });

  it("uses topic wording for chapter-wise topic scopes", async () => {
    renderSheet({ mode: "topic", title: "Algebra", parentTitle: "Math", path: "2016/math/algebra" });
    await screen.findByText("Full mocks");
    expect(screen.getByText(/Add topic mocks/)).toBeTruthy();
  });

  it("opens auth and closes instead of adding when signed out", async () => {
    vi.mocked(getLocalProfile).mockReturnValue(null);
    const opened = vi.fn();
    window.addEventListener("spOpenAuth", opened);
    const { onClose } = renderSheet();

    await screen.findByText("Full mocks");
    fireEvent.click(screen.getByRole("button", { name: "Add 1 mock to planner" }));

    expect(opened).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(listPlans).not.toHaveBeenCalled();
    expect(createStudyPlan).not.toHaveBeenCalled();
    expect(addMocksToPlanner).not.toHaveBeenCalled();
    window.removeEventListener("spOpenAuth", opened);
  });

  it("opens auth when add-mocks returns 401", async () => {
    const opened = vi.fn();
    window.addEventListener("spOpenAuth", opened);
    vi.mocked(listPlans).mockResolvedValue([{ id: "pl-1" }]);
    vi.mocked(addMocksToPlanner).mockRejectedValue(
      Object.assign(new Error("Authentication required"), { status: 401 })
    );
    const { onClose } = renderSheet();

    await screen.findByText("Full mocks");
    expect(screen.getByText(/Paid mocks can be added now/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add 1 mock to planner" }));

    await waitFor(() => expect(opened).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
    window.removeEventListener("spOpenAuth", opened);
  });

  it("surfaces non-auth add errors and disables submit when everything is scheduled", async () => {
    vi.mocked(addMocksToPlanner).mockRejectedValue(new Error("Plan not found"));
    const { unmount } = renderSheet();
    await screen.findByText("Full mocks");
    fireEvent.click(screen.getByRole("button", { name: "Add 1 mock to planner" }));
    expect(await screen.findByText("Plan not found")).toBeTruthy();
    unmount();

    vi.mocked(getCatalogScope).mockResolvedValue({
      ...PAYLOAD,
      types: [
        {
          ...PAYLOAD.types[0],
          available: 0,
          scheduled: 3,
          next: [],
        },
      ],
    });
    renderSheet({ path: "pyq-mock/tier1/2026", title: "2026" });
    expect(await screen.findByText("Full mocks")).toBeTruthy();
    expect(screen.getByText("All mocks already in your planner")).toBeTruthy();
    expect(screen.getByText("No mocks available to schedule for this type.")).toBeTruthy();
    const disabled = screen.getByRole("button", { name: "Add to planner" }) as HTMLButtonElement;
    expect(disabled.disabled).toBe(true);
  });
});
