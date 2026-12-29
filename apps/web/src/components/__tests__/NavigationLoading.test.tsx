// @vitest-environment jsdom
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import type { NextRouter } from "next/router";
import { afterEach, expect, it, vi } from "vitest";
import { AppShell } from "../AppShell";

const router = vi.hoisted(() => ({ push: vi.fn(), prefetch: vi.fn().mockResolvedValue(undefined) }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/about-us" }));
vi.mock("@/lib/supabase", () => ({
  getLocalProfile: () => null, getSupabase: () => null, fetchAndCacheProfile: async () => null,
  getActivePassSummary: () => ({ isPaid: false }),
}));
vi.mock("../AuthModal", () => ({ AuthModal: () => null }));
vi.mock("../OnboardingModal", () => ({ OnboardingModal: () => null }));
vi.mock("../NotificationCenter", () => ({ NotificationCenter: () => null }));
vi.mock("../ai/AiQuickMenu", () => ({ AiQuickMenu: () => null }));
vi.mock("../ai/AiSettingsModal", () => ({ AiSettingsModal: () => null }));
vi.mock("../ai/FloatingAskAI", () => ({ FloatingAskAI: () => null }));
vi.mock("../ai/FreeAiProviderStrip", () => ({ useAiShortLabel: () => "AI" }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  router.push.mockReset();
});

function mountShell() {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
  let ready = false;
  let finish!: () => void;
  const wait = new Promise<void>((resolve) => { finish = () => { ready = true; resolve(); }; });
  function Route({ href }: { href: string }) {
    if (href.startsWith("/exams") && !ready) throw wait;
    return <main>Page {href}</main>;
  }
  function Shell() {
    const [href, setHref] = useState("/about-us");
    router.push.mockImplementation((next: string) => setHref(next));
    return (
      <RouterContext.Provider value={router as unknown as NextRouter}>
        <AppShell><Route href={href} /></AppShell>
      </RouterContext.Provider>
    );
  }
  const { container } = render(<Shell />);
  return { container, finish };
}

it("closes the drawer, shows the destination only while pending, and keeps the full exam URL", async () => {
  const { container, finish } = mountShell();
  fireEvent.click(screen.getByLabelText("Open navigation menu"));
  fireEvent.click(screen.getByTitle("Exams"));
  expect(container.querySelector(".is-mobile-open")).toBeNull();
  expect(screen.queryByRole("status")).toBeNull();
  expect((await screen.findByRole("status", {}, { timeout: 5000 })).textContent).toContain("Loading Exams");
  expect(container.querySelector(".sp-loading-search")).toBeTruthy();
  expect(router.push).toHaveBeenCalledTimes(1);
  await act(async () => { finish(); });
  expect(await screen.findByText("Page /exams?b=ssc", {}, { timeout: 5000 })).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
  expect(container.querySelector("[inert]")).toBeNull();
});

it("lets a fast second sidebar selection replace a slow one", async () => {
  const { finish } = mountShell();
  fireEvent.click(screen.getByTitle("Exams"));
  await screen.findByRole("status", {}, { timeout: 5000 });
  fireEvent.click(screen.getByTitle("Courses"));
  expect(await screen.findByText("Page /courses", {}, { timeout: 5000 })).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
  await act(async () => { finish(); });
});
