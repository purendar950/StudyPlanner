// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { loadStudyBank } from "@/lib/study-bank";
import { MathsBestClient } from "./MathsBestClient";

const push = vi.fn();
vi.mock("@/lib/supabase", () => ({ getLocalProfile: () => ({ username: "student" }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/study-bank", () => ({
  loadStudyBank: vi.fn(async (key: string) => {
    if (key === "ssc/best/index") return { chapters: [
      { name: "Mensuration", slug: "mensuration", tests: 6, questions: 174 },
      { name: "Percentage", slug: "percentage", tests: 6, questions: 141 },
    ] };
    if (key === "ssc/best/mensuration") return {
      name: "Mensuration",
      tests: [{ id: "one", name: "Set 1", count: 1, ids: ["q1"] },
        { id: "two", name: "Set 2", count: 1, ids: ["q2"] }],
      questions: { q1: { id: "q1", q: "Area of a unit square?", o: ["1", "2", "3", "4"], a: 0 },
        q2: { id: "q2", q: "2 + 2?", o: ["4", "5", "6", "7"], a: 0 } },
    };
    throw new Error("Unexpected bank");
  }),
}));

afterEach(() => { cleanup(); sessionStorage.clear(); localStorage.clear(); push.mockClear(); vi.unstubAllGlobals(); });

it("groups chapter links in the shared responsive card grid", async () => {
  render(<MathsBestClient />);
  expect(screen.getByRole("status").querySelectorAll(".sp-loading-card")).toHaveLength(6);
  const links = await screen.findAllByRole("link");
  expect(screen.queryByRole("status")).toBeNull();
  expect(links.map(link => link.getAttribute("href"))).toEqual(["/maths-best/mensuration", "/maths-best/percentage"]);
  expect(links[0].textContent).toContain("6 mock sets · 174 questions");
  const grid = links[0].closest(".mmh-nav-list");
  expect(grid?.querySelectorAll(":scope > .mmh-nav-card")).toHaveLength(2);
});

it("opens the test picker from a mock card and launches the selected set", async () => {
  render(<MathsBestClient chapterName="mensuration" />);
  const list = await screen.findByRole("region", { name: "All mocks" });
  const cards = within(list).getAllByRole("article");
  expect(cards).toHaveLength(2);
  expect(cards[0].classList.contains("mmh-mock-card")).toBe(true);
  expect(cards[0].textContent).toContain("1 Q");
  expect(cards[0].textContent).toContain("5 Min");
  expect(cards[0].textContent).toContain("2 Marks");
  expect(cards[0].textContent).toContain("Not Attempted");
  fireEvent.click(within(cards[1]).getByRole("button", { name: "Start Test" }));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Start Test" }));
  const params = new URL(push.mock.calls[0][0], location.href).searchParams;
  expect(params.get("ak")).toBe("maths-best");
  expect(params.get("mathsSet")).toBe("mensuration:two");
  const quiz = JSON.parse(sessionStorage.getItem("sp_saved_custom_quiz")!);
  expect(quiz.meta.mathsBestSet).toBe(params.get("mathsSet"));
  expect(quiz.sections.Mensuration[0].quid).toBe("q2");
});

it("keeps scores and resume settings separate and opens the correct review", async () => {
  localStorage.setItem("result_student_maths-best-mensuration:one", JSON.stringify({ payload: { score: 0 } }));
  localStorage.setItem("state_student_maths-best-mensuration:two", JSON.stringify({
    answers: { mb_1: "2" }, runMode: "practice", iface: "tcs", customMins: 8,
  }));
  render(<MathsBestClient chapterName="mensuration" />);
  const list = await screen.findByRole("region", { name: "All mocks" });
  const [one, two] = within(list).getAllByRole("article");
  expect(one.textContent).toContain("0 / 2");
  fireEvent.click(within(two).getByRole("button", { name: "Resume" }));
  const resume = new URL(push.mock.calls[0][0], location.href).searchParams;
  expect(Object.fromEntries(resume)).toMatchObject({
    mathsSet: "mensuration:two", run: "practice", interface: "tcs", mins: "8", resume: "1",
  });
  fireEvent.click(within(one).getByRole("button", { name: "Analysis" }));
  expect(push.mock.calls[1][0]).toContain("view=analysis");
  expect(JSON.parse(sessionStorage.getItem("sp_saved_custom_quiz")!).sections.Mensuration[0].quid).toBe("q1");
  fireEvent.click(within(one).getByRole("button", { name: "Reattempt" }));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Start Test" }));
  expect(push.mock.calls[2][0]).toContain("mode=reattempt");
});

it("shares a link to the exact set without question data", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  render(<MathsBestClient chapterName="mensuration" />);
  const list = await screen.findByRole("region", { name: "All mocks" });
  const card = within(list).getAllByRole("article")[1];
  fireEvent.click(within(card).getByRole("button", { name: "Share" }));
  await within(card).findByText("Copied");
  expect(writeText).toHaveBeenCalledWith(location.origin + "/maths-best/mensuration#" + card.id);
});

it("shows quiz placeholders instead of empty counts while the bank is pending", async () => {
  let finish!: (data: unknown) => void;
  vi.mocked(loadStudyBank).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  render(<MathsBestClient chapterName="profit-loss" />);
  expect(screen.getByRole("heading").textContent).toBe("Profit & Loss");
  expect(screen.getByRole("status").querySelectorAll(".mmh-mock-card").length).toBeGreaterThan(1);
  expect(screen.queryByText(/0 mock sets|0 questions|No mocks/)).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
  finish({ name: "Profit & Loss", tests: [], questions: {} });
  await screen.findByText(/No mocks available/);
  expect(screen.queryByRole("status")).toBeNull();
});

it("stops the animation on failure and can retry the same chapter", async () => {
  vi.mocked(loadStudyBank).mockRejectedValueOnce(new Error("Offline"));
  render(<MathsBestClient chapterName="mensuration" />);
  expect((await screen.findByRole("alert")).textContent).toContain("Offline");
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByText(/0 mock sets/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(screen.getByRole("status")).toBeTruthy();
  await screen.findByRole("region", { name: "All mocks" });
  expect(screen.queryByRole("status")).toBeNull();
});
