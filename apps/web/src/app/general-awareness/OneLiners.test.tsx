// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OneLiners } from "./OneLiners";

const topic = {
  id: "test", title: "History", group: "Ancient",
  one_liners: ["A", "B", "C"].map(gid => ({ gid, q: "Fact " + gid, a: "Answer " + gid })),
  questions: ["A", "A", "B"].map((gid, i) => ({
    gid, id: String(i), q: "Question " + i, a: 0, o: ["One", "Two", "Three", "Four"],
    y: 2024 + i, e: [i === 0 ? "RRB NTPC 2024" : "SSC CGL 2025"],
  })),
};
beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key),
    setItem: (key: string, value: string) => storage.set(key, value) });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("keeps learnt status independent of exam frequency and saves bookmarks", () => {
  const view = render(<OneLiners topic={topic} onTest={vi.fn()} />);
  fireEvent.click(screen.getByText("New 3"));
  fireEvent.click(screen.getAllByLabelText("Bookmark")[0]);
  fireEvent.click(screen.getAllByLabelText("Mark learnt")[0]);
  expect(screen.queryByText("Fact A")).toBeNull();
  view.unmount();
  render(<OneLiners topic={topic} onTest={vi.fn()} />);
  fireEvent.click(screen.getByText("Saved 1"));
  expect(screen.getByText("Learnt 1")).toBeTruthy();
  expect(screen.getByText("Fact A")).toBeTruthy();
});

it("limits practice to matching past questions and includes unasked facts at 100%", () => {
  const onTest = vi.fn();
  render(<OneLiners topic={topic} onTest={onTest} />);
  expect(screen.getByText("Fact C")).toBeTruthy();
  fireEvent.change(screen.getByRole("slider"), { target: { value: "50" } });
  expect(screen.getByText("All 1")).toBeTruthy();
  fireEvent.click(screen.getByText(/Test me/));
  expect(onTest).toHaveBeenCalledWith(topic.questions.slice(0, 2));
  fireEvent.change(screen.getByLabelText("Exam"), { target: { value: "SSC CGL" } });
  fireEvent.change(screen.getByLabelText("Exam year"), { target: { value: "2026" } });
  fireEvent.click(screen.getByText(/Test me/));
  expect(onTest).toHaveBeenLastCalledWith([topic.questions[2]]);
});
