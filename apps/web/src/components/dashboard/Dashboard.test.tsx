// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiJson } from "@/lib/api";
import { loadDashboardActivity, type DashboardActivity } from "@/lib/dashboard-activity";
import { getLocalProfile, saveLocalProfile } from "@/lib/supabase";
import type { UserProfile } from "@/lib/types";
import { HomeClient } from "../HomeClient";

vi.mock("@/lib/api", () => ({ apiJson: vi.fn() }));
vi.mock("@/lib/catalog-bundles", () => ({
  loadHomeBundle: async () => null, loadBoardNodesBundle: vi.fn(),
}));
vi.mock("@/lib/dashboard-activity", () => ({ loadDashboardActivity: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ getLocalProfile: vi.fn(), saveLocalProfile: vi.fn() }));
vi.mock("@/lib/quiz-prefetch", () => ({ prefetchQuiz: vi.fn() }));
vi.mock("@/lib/recent-tracker", () => ({
  getRecentExams: () => [], getMostVisitedExams: () => [], formatVisitAgo: () => "",
}));

const profile: UserProfile = {
  id: "first", username: "first", email: "", full_name: "Anu Sharma", target_exam: "SSC CGL",
  role: "student", passes: [], is_paid: false,
};
const props = {
  profile,
  initialBoards: [{ id: "ssc", title: "SSC Exams", subtitle: "CGL" }],
  initialExams: [{ id: "cgl", boardId: "ssc", title: "SSC CGL", subtitle: "Graduate" }],
};
const empty: DashboardActivity = {
  userId: profile.id, accuracy: null, questions: 0, streak: 0, days: [], paused: [],
};

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  vi.mocked(getLocalProfile).mockReturnValue(profile);
  vi.mocked(apiJson).mockImplementation(async (path) => String(path).includes("whats-new")
    ? { items: [1, 2].map(i => ({ id: "M" + i, title: "Synonyms", board: "ssc", exam: "cgl", qs: i * 10 })) }
    : {});
  vi.mocked(loadDashboardActivity).mockResolvedValue(empty);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

it("shows only saved progress, links to the player and exposes the daily breakdown", async () => {
  vi.mocked(loadDashboardActivity).mockResolvedValue({
    ...empty, questions: 15, accuracy: 40, streak: 2,
    days: [{ date: "2027-01-01", label: "Fri", questions: 5 }],
    paused: [{ quizId: "CGL-1", quizTitle: "Mock 1", attemptsKey: "cgl", createdAt: "2027-01-01",
      resumeState: { totalQuestions: 20, answeredCount: 3, secondsLeft: 366, iface: "tcs" } }],
  });
  render(<HomeClient {...props} />);
  const link = await screen.findByRole("link", { name: "Resume test" });
  const url = new URL((link as HTMLAnchorElement).href);
  expect(url.searchParams.get("id")).toBe("CGL-1");
  expect(url.searchParams.get("resume")).toBe("1");
  expect(screen.getByText("3 of 20 questions answered")).toBeTruthy();
  expect(screen.getByText("7 min left")).toBeTruthy();
  expect(screen.getByText("40%")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /2027-01-01/ }));
  expect(within(screen.getByRole("dialog")).getByText("5 questions")).toBeTruthy();
});

it("recovers after an error and gives a new learner their target without invented activity", async () => {
  vi.mocked(loadDashboardActivity).mockRejectedValueOnce(Error("offline"));
  render(<HomeClient {...props} />);
  fireEvent.click(await screen.findByText("Retry"));
  expect(await screen.findByText("Get started")).toBeTruthy();
  expect(screen.getByText("Explore tests").getAttribute("href")).toBe("/exams/mocks?cgl&b=ssc");
  expect(screen.queryByText("Resume test")).toBeNull();
  expect(screen.queryByText("0%")).toBeNull();
  expect(screen.getByText("Synonyms")).toBeTruthy();
  fireEvent.click(screen.getByText("SSC · 2 sets"));
  expect(screen.getByText("10 questions · Free").closest("a")?.getAttribute("href")).toBe("/test?id=M1&run=cbt");
  expect(screen.getByText("20 questions · Free")).toBeTruthy();
});

it("connects header search to the catalogue and saves tool order only for this learner", async () => {
  render(<HomeClient {...props} />);
  await screen.findByText("Get started");
  fireEvent(window, new Event("spDashboardSearch"));
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "english" } });
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText("English PYQs").closest("a")?.getAttribute("href")).toBe("/english-pyqs");
  expect(dialog.queryByText("SSC Exams")).toBeNull();
  fireEvent.click(dialog.getByLabelText("Close"));
  fireEvent.click(screen.getByText("Customize"));
  fireEvent.click(screen.getByLabelText("Move Maths PYQs up"));
  fireEvent.click(screen.getByText("Done"));
  expect(JSON.parse(localStorage.getItem("sp_dashboard_tools_first")!)[0]).toBe("maths-pyqs-tool");
  expect(localStorage.getItem("sp_dashboard_tools_other")).toBeNull();
});

it("changes only the target, after explicit selection and confirmation", async () => {
  render(<HomeClient {...props} />);
  await screen.findByText("Get started");
  fireEvent.click(screen.getByLabelText(/Target exam · SSC CGL/));
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "SSC CHSL" } });
  expect(saveLocalProfile).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Save target"));
  await waitFor(() => expect(saveLocalProfile).toHaveBeenCalledWith({ ...profile, target_exam: "SSC CHSL" }));
  expect(apiJson).toHaveBeenCalledWith("/profile/me", { method: "PATCH", body: JSON.stringify({ target_exam: "SSC CHSL" }) });
});
