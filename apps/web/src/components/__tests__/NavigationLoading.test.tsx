// @vitest-environment jsdom
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import type { NextRouter } from "next/router";
import { afterEach, expect, it, vi } from "vitest";
import { AppShell } from "../AppShell";

const session = vi.hoisted(() => ({
  pathname: "/about-us",
  profile: null as { id: string; username: string; email: string } | null,
}));
const router = vi.hoisted(() => ({ push: vi.fn(), prefetch: vi.fn().mockResolvedValue(undefined) }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => session.pathname }));
vi.mock("@/lib/supabase", () => ({
  getLocalProfile: () => session.profile, getSupabase: () => null, fetchAndCacheProfile: async () => session.profile,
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
  session.profile = null;
  session.pathname = "/about-us";
  localStorage.clear();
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

function signedInPage() {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
  session.profile = { id: "student", username: "Learner", email: "learner@example.org" };
  return (
    <RouterContext.Provider value={router as unknown as NextRouter}>
      <AppShell><main>Study page</main></AppShell>
    </RouterContext.Provider>
  );
}

it("keeps the same signed-in rail, labels, pass and account controls outside Home", async () => {
  session.pathname = "/";
  const page = render(signedInPage());
  await screen.findByText("Mock Builder");
  const rail = page.container.querySelector(".sp-sidebar");
  const links = rail?.querySelector("nav")?.textContent;
  for (const path of ["/planner", "/exams", "/courses", "/"]) {
    session.pathname = path;
    page.rerender(signedInPage());
    expect(page.container.querySelector(".sp-dashboard-shell .sp-sidebar")).toBe(rail);
    expect(rail?.querySelector("nav")?.textContent).toBe(links);
    expect(rail?.querySelector(".sp-dashboard-pass")).toBeTruthy();
    expect(page.container.querySelector(".sp-topbar .sp-dashboard-profile")).toBeTruthy();
  }
});

it("keeps a labelled collapse and expand control in the signed-in sidebar", async () => {
  session.pathname = "/";
  const page = render(signedInPage());
  await screen.findByText("Mock Builder");
  const sidebar = screen.getByRole("complementary", { name: "Primary Sidebar Navigation" });
  const collapse = screen.getByRole("button", { name: "Collapse sidebar" });
  expect(sidebar.contains(collapse)).toBe(true);
  expect(collapse.textContent).toContain("Collapse");
  expect(collapse.getAttribute("aria-controls")).toBe(sidebar.id);
  expect(collapse.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(collapse);

  session.pathname = "/planner";
  page.rerender(signedInPage());
  const expand = screen.getByRole("button", { name: "Expand sidebar" });
  expect(sidebar.contains(expand)).toBe(true);
  expect(expand.getAttribute("aria-expanded")).toBe("false");
  expect(expand.title).toBe("Expand sidebar");
  fireEvent.click(expand);
  expect(sidebar.classList.contains("is-collapsed")).toBe(false);
  expect(localStorage.getItem("sp_sidebar_collapsed")).toBe("0");
});

it("keeps desktop collapse across pages without squeezing the open mobile drawer", async () => {
  session.pathname = "/";
  const page = render(signedInPage());
  fireEvent.click(await screen.findByLabelText("Collapse sidebar"));
  session.pathname = "/planner";
  page.rerender(signedInPage());
  expect(page.container.querySelector(".sp-sidebar.is-collapsed")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Open navigation menu"));
  const drawer = page.container.querySelector(".sp-sidebar.is-mobile-open");
  expect(drawer?.classList.contains("is-collapsed")).toBe(false);
  expect(drawer?.querySelector(".sp-nav-label")?.textContent).toBe("Home");
  fireEvent.click(screen.getByLabelText("Close navigation menu"));
  expect(page.container.querySelector(".sp-sidebar.is-collapsed")).toBeTruthy();
  expect(localStorage.getItem("sp_sidebar_collapsed")).toBe("1");
});

it("closes the drawer and releases the scroll lock when the viewport switches to desktop", async () => {
  const query = new EventTarget();
  vi.stubGlobal("matchMedia", () => query);
  session.pathname = "/exams";
  const page = render(signedInPage());
  await screen.findByTitle("Exams");
  fireEvent.click(screen.getByLabelText("Open navigation menu"));
  expect(document.body.style.overflow).toBe("hidden");
  act(() => { query.dispatchEvent(new Event("change")); });
  expect(page.container.querySelector(".is-mobile-open")).toBeNull();
  expect(document.body.style.overflow).toBe("");
});

it("keeps collapsed links available after a menu search and opens the account in the top bar", async () => {
  session.pathname = "/planner";
  const { container } = render(signedInPage());
  fireEvent.change(await screen.findByLabelText("Search sidebar menu"), { target: { value: "Mock" } });
  expect(screen.getByText("Mock Builder")).toBeTruthy();
  expect(screen.queryByTitle("Courses")).toBeNull();
  fireEvent.click(screen.getByLabelText("Collapse sidebar"));
  expect(screen.getByTitle("Courses")).toBeTruthy();
  fireEvent.click(screen.getByLabelText(/Account menu/));
  expect(container.querySelector(".sp-topbar [role=menu]")).toBeTruthy();
  expect(screen.getByText("My Profile").getAttribute("href")).toBe("/profile");
});
