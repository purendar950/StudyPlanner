// @vitest-environment jsdom
vi.mock("@/lib/study-bank", () => ({
  loadStudyBank: async (route: string) => (await fetch(route)).json(),
}));
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import manifest from "../../../public/english-pyqs/manifest.json";
import { EnglishDirectory } from "./EnglishDirectory";
import { EnglishPyqsClient } from "./EnglishPyqsClient";

const push = vi.fn();
const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  notFound: () => { throw new Error("404"); },
}));

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  localStorage.clear();
  push.mockClear();
  if (originalScroll) Object.defineProperty(HTMLElement.prototype, "scrollIntoView", originalScroll);
  else Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

describe("English question bank navigation", () => {
  it("links every section and topic from the directory without fetching question files", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    render(<EnglishDirectory />);
    const sections = screen.getByRole("navigation", { name: "English sections" });
    const topics = screen.getByRole("navigation", { name: /All topics/ });
    for (const c of manifest.categories) {
      const path = "/english-pyqs/" + c.id;
      const card = within(sections).getByText(c.name).closest("a");
      expect(card?.getAttribute("href")).toBe(path);
      expect(card?.textContent).toContain(c.count.toLocaleString("en-IN"));
      for (const topic of c.subs) {
        const link = within(topics).getByText(topic.title).closest("a");
        expect(link?.getAttribute("href")).toBe(path + "/" + topic.id);
        expect(link?.textContent).toContain(topic.count.toLocaleString("en-IN"));
      }
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps a section focused on its own topics and exposes the route back", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    render(<EnglishDirectory category="grammar" />);
    expect(screen.getByText("English PYQs").getAttribute("href")).toBe("/english-pyqs");
    expect(screen.getByText("Error Spotting")).toBeTruthy();
    expect(screen.queryByText("Cloze Test")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("highlights the tested word and solution without changing the saved question", async () => {
    const q = { id: "q", q: "Choose a synonym for **quick**.", o: ["fast", "slow"], a: 0, s: "It means **rapid**." };
    const data = { id: "vocabulary", name: "Vocabulary", subs: [{ id: "sa", title: "Synonyms", questions: [q] }] };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => data }));
    render(<EnglishPyqsClient category="vocabulary" subcategory="sa" />);
    fireEvent.click(await screen.findByRole("button", { name: /Browse all/ }));
    expect((await screen.findByText("quick")).tagName).toBe("STRONG");
    expect(screen.getByText("rapid").tagName).toBe("STRONG");
    fireEvent.click(screen.getByRole("button", { name: /Start test/ }));
    fireEvent.click(screen.getByRole("button", { name: "Start Test" }));
    const quiz = JSON.parse(sessionStorage.getItem("sp_saved_custom_quiz")!);
    expect(quiz.sections.Synonyms[0].question.en).toBe(q.q);
  });

  it("opens the chosen chapter, keeps the topic test and restores the card on return", async () => {
    const scroll = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scroll });
    const parts = ["Articles", "Verbs"].map((title, i) => ({
      id: String(i), title, questions: [{ id: title, q: title + " example", o: ["Yes", "No"], a: 0 }],
    }));
    const data = { id: "grammar", name: "Grammar", subs: [{ id: "error-spotting", title: "Error Spotting", questions: [], parts }] };
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => data });
    vi.stubGlobal("fetch", fetch);
    render(<EnglishPyqsClient category="grammar" subcategory="error-spotting" />);
    fireEvent.click(await screen.findByRole("button", { name: /Verbs/ }));
    expect(fetch.mock.calls[0][0]).toBe("english/grammar/error-spotting");
    expect(screen.getByText(/Verbs example/)).toBeTruthy();
    expect(screen.queryByText(/Articles example/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Start topic test/ }));
    fireEvent.click(screen.getByRole("button", { name: "Start Test" }));
    const quiz = JSON.parse(sessionStorage.getItem("sp_saved_custom_quiz")!);
    expect(quiz.sections["Error Spotting"]).toHaveLength(2);
    expect(push).toHaveBeenCalledWith(expect.stringContaining("/test?id=saved-custom"));
    fireEvent.click(screen.getByRole("button", { name: /Error Spotting chapters/ }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /Verbs/ }));
    expect(scroll).toHaveBeenLastCalledWith({ block: "center" });
  });
});
