// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { apiJson } from "@/lib/api";
import { AdminCardsTab } from "../AdminCardsTab";

vi.mock("@/lib/api", () => ({ apiJson: vi.fn(async () => ({})) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function setup() {
  const onToast = vi.fn();
  const onReload = vi.fn(async () => {});
  const cardsData = {
    boards: [
      { id: "ssc", title: "SSC", subtitle: "CGL and CHSL" },
      { id: "rrb", title: "Railway", subtitle: "NTPC", hidden: true },
      { id: "state", title: "State", subtitle: "PCS", comingSoon: true },
    ],
    featured: [],
    board_catalogs: {
      rrb: { board: "rrb", title: "Railway", items: [{ id: "alp", title: "ALP", subtitle: "" }] },
    },
  };
  render(<AdminCardsTab cardsData={cardsData} loadingCards={false} onToast={onToast} onReload={onReload} />);
  return { onToast, onReload };
}

test("combines search with status and keeps the original order when filtering", () => {
  setup();
  fireEvent.change(screen.getByLabelText("Search cards"), { target: { value: " NTpC " } });
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  expect(screen.getByText("02")).toBeTruthy();
  expect((screen.getByTitle("Move Railway up") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Card status"), { target: { value: "Live" } });
  expect(screen.getByText(/No matching cards/)).toBeTruthy();
  fireEvent.click(screen.getByText("Clear filters"));
  expect(screen.getAllByRole("listitem")).toHaveLength(3);
  expect((screen.getByTitle("Move Railway up") as HTMLButtonElement).disabled).toBe(false);
  expect(apiJson).not.toHaveBeenCalled();
});

test("changing board clears filters and deletion requires confirmation for that exact card", async () => {
  const { onReload } = setup();
  fireEvent.click(screen.getByText("Exam cards"));
  fireEvent.change(screen.getByLabelText("Card status"), { target: { value: "Hidden" } });
  fireEvent.change(screen.getByLabelText("Exam board"), { target: { value: "rrb" } });
  fireEvent.click(screen.getByTitle("Delete ALP"));
  fireEvent.click(screen.getByText("Cancel"));
  expect(apiJson).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTitle("Delete ALP"));
  fireEvent.click(screen.getByText("Confirm delete"));
  await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
  expect(apiJson).toHaveBeenCalledWith("/admin/cards/delete", {
    method: "POST", body: JSON.stringify({ level: "exam", board_id: "rrb", id: "alp" }),
  });
});

test("shows failed changes and re-enables the row without reloading", async () => {
  const { onToast, onReload } = setup();
  vi.mocked(apiJson).mockRejectedValueOnce(new Error("Save failed"));
  fireEvent.click(screen.getByTitle("Show to students"));
  await waitFor(() => expect(onToast).toHaveBeenCalledWith("Save failed"));
  expect(onReload).not.toHaveBeenCalled();
  expect((screen.getByTitle("Show to students") as HTMLButtonElement).disabled).toBe(false);
});
