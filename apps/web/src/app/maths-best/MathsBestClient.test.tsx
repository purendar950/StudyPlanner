// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MathsBestClient } from "./MathsBestClient";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/study-bank", () => ({
  loadStudyBank: async (key: string) => {
    if (key === "ssc/best/index") return { chapters: [
      { name: "Mensuration", slug: "mensuration", tests: 6, questions: 174 },
      { name: "Percentage", slug: "percentage", tests: 6, questions: 141 },
    ] };
    if (key === "ssc/best/mensuration") return {
      name: "Mensuration",
      tests: [{ id: "one", name: "Set 1", count: 1, ids: ["q1"] }],
      questions: { q1: { id: "q1", q: "Area of a unit square?", o: ["1", "2", "3", "4"], a: 0 } },
    };
    throw new Error("Unexpected bank");
  },
}));

afterEach(() => { cleanup(); sessionStorage.clear(); });

it("groups chapter links in the shared responsive card grid", async () => {
  render(<MathsBestClient />);
  const links = await screen.findAllByRole("link");
  expect(links.map(link => link.getAttribute("href"))).toEqual(["/maths-best/mensuration", "/maths-best/percentage"]);
  expect(links[0].textContent).toContain("6 mock sets · 174 questions");
  const grid = links[0].closest(".mmh-nav-list");
  expect(grid?.querySelectorAll(":scope > .mmh-nav-card")).toHaveLength(2);
});

it("opens the test picker from a mock card and launches the selected set", async () => {
  render(<MathsBestClient chapterName="mensuration" />);
  const card = await screen.findByRole("button", { name: /Set 1/ });
  expect(card.matches(".mmh-nav-list > button.mmh-nav-card")).toBe(true);
  expect(card.textContent).toContain("1 question · 5 min");
  fireEvent.click(card);
  fireEvent.click(screen.getByRole("button", { name: /Start Test/ }));
  expect(push).toHaveBeenCalledWith(expect.stringContaining("ak=maths-best"));
  expect(JSON.parse(sessionStorage.getItem("sp_saved_custom_quiz")!).sections.Mensuration[0].quid).toBe("q1");
});
