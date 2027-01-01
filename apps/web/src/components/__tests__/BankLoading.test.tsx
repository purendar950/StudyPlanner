// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { EnglishPyqsClient } from "@/app/english-pyqs/EnglishPyqsClient";
import { MathsPyqsClient } from "@/app/maths-pyqs/MathsPyqsClient";
import { GeneralAwarenessClient } from "@/app/general-awareness/GeneralAwarenessClient";
import { MocksHubClient } from "../MocksHubClient";

const mocks = vi.hoisted(() => ({ bank: vi.fn(), catalog: vi.fn(), node: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/supabase", () => ({ getLocalProfile: () => null, hasPassFor: () => false }));
vi.mock("@/lib/api", () => ({ apiJson: async () => null }));
vi.mock("@/lib/study-bank", () => ({ loadStudyBank: mocks.bank }));
vi.mock("@/app/general-awareness/catalog", () => ({ catalog: mocks.catalog }));
vi.mock("@/lib/hub-engine", async original => ({
  ...await original<typeof import("@/lib/hub-engine")>(),
  ensureBoardBundleLoaded: async () => {}, fetchV2NodeJson: mocks.node,
}));

afterEach(() => { cleanup(); vi.resetAllMocks(); });

it.each([
  ["Maths", <MathsPyqsClient mode="topic" topicName="discount" />, mocks.bank],
  ["English", <EnglishPyqsClient category="comprehension" subcategory="rc" />, mocks.bank],
  ["General Awareness", <GeneralAwarenessClient subjectKey="history" />, mocks.catalog],
  ["Exam mocks", <MocksHubClient initialExam="sample" initialBoard="ssc" initialPIds={[]}
    initialTab="" initialSec="" initialItemMeta={{ id: "sample", title: "Sample", subtitle: "" }}
    initialPreloadedNodes={{}} />, mocks.node],
] as const)("shows cards during %s requests, including retry", async (_, view, fetchData) => {
  fetchData.mockRejectedValueOnce(new Error("Offline")).mockReturnValueOnce(new Promise(() => {}));
  render(view);
  expect(screen.getByRole("status").querySelectorAll(".sp-loading-card")).toHaveLength(6);
  expect(screen.queryByText(/^0 (topics|exams)/)).toBeNull();
  expect((await screen.findByRole("alert")).textContent).toContain("Offline");
  expect(screen.queryByRole("status")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(screen.getByRole("status")).toBeTruthy();
  expect(fetchData).toHaveBeenCalledTimes(2);
});

it("stops at the pass prompt on locked content", async () => {
  mocks.catalog.mockRejectedValueOnce({ status: 403 });
  render(<GeneralAwarenessClient subjectKey="history" />);
  await screen.findByRole("link", { name: "Explore passes" });
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByText("Retry")).toBeNull();
});
