// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { readServerBoard } from "@/lib/catalog-server";
import { ExamsClient } from "../ExamsClient";

const mock = vi.hoisted(() => ({
  params: new URLSearchParams("b=railway"),
  bundle: vi.fn(),
  router: { replace: vi.fn() },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => mock.router,
  useSearchParams: () => mock.params,
}));
vi.mock("@/lib/catalog-bundles", () => ({ loadHomeBundle: mock.bundle }));
vi.mock("@/lib/supabase", () => ({
  getLocalProfile: () => ({ target_exam: "RRB NTPC" }),
  hasPassFor: () => true,
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  mock.bundle.mockReset();
});

it("keeps the server's Railway cards when local storage and the old home bundle lack RRB Top", async () => {
  const railway = readServerBoard("railway")!;
  const stale = { ...railway, items: railway.items.filter(item => item.id !== "rrb-sub-top") };
  localStorage.setItem("sp_v2_board:railway", JSON.stringify(stale));
  mock.bundle.mockResolvedValue({ boardCatalogs: { railway: stale } });
  const { container } = render(<ExamsClient initialBoard="railway" initialCatalog={railway} />);
  await waitFor(() => {
    const cards = container.querySelectorAll(".mmh-nav-card");
    expect(cards).toHaveLength(railway.items.length);
    expect(cards[1].getAttribute("href")).toBe("/exams/mocks?rrb-sub-top&b=railway");
  });
  expect(JSON.parse(localStorage.getItem("sp_v2_board:railway")!)).toEqual(railway);
});

it("loads the board bundle if the server could not preload the exam list", async () => {
  const railway = readServerBoard("railway")!;
  mock.bundle.mockResolvedValue({ boardCatalogs: { railway } });
  const { findByText, getByRole, queryByRole } = render(<ExamsClient initialBoard="railway" initialCatalog={null} />);
  expect(getByRole("status").textContent).toContain("Loading exams");
  expect(getByRole("textbox")).toBeTruthy();
  expect(await findByText("RRB TOP QUESTIONS")).toBeTruthy();
  expect(queryByRole("status")).toBeNull();
});
