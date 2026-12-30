// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AdminMmhTab } from "../AdminMmhTab";
import { apiJson } from "@/lib/api";

vi.mock("@/lib/api", () => ({
  apiJson: vi.fn(async (path: string) => {
    if (path.includes("/admin/mmh/status")) return { connected: false };
    if (path.includes("/admin/mmh/feed")) return { items: [] };
    return { ok: true };
  }),
}));

beforeEach(() => vi.clearAllMocks());

test("shows the MMH login form and user migration card when disconnected", async () => {
  render(<AdminMmhTab />);
  expect(await screen.findByRole("button", { name: /Sign in to MockMatrixHub/i })).toBeTruthy();
  expect(await screen.findByText(/Not connected/i)).toBeTruthy();
  expect(await screen.findByRole("button", { name: /Migrate User Data → StudyPlanner/i })).toBeTruthy();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("shows only new tests first and keeps approval and retry selections separate", async () => {
  const mock = vi.mocked(apiJson);
  mock.mockResolvedValueOnce({connected:true})
    .mockResolvedValueOnce({items:[
      {id:"new",title:"New maths",status:"new"},
      {id:"done",title:"Old test",status:"imported"},
      {id:"updated",title:"Changed test",status:"imported",qs:12,changes:{qs:15},review:"approved-id"},
      {id:"retry",title:"Try again",status:"failed"},
    ]}).mockResolvedValueOnce({});
  render(<AdminMmhTab/>);
  await screen.findByText("New maths");
  expect(screen.queryByText("Old test")).toBeNull();
  expect(screen.getByText("Sync New Only")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Select New maths"));
  fireEvent.click(screen.getByText(/Updated · 1/));
  expect(screen.getByText(/Questions · 12 → 15/)).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Select Changed test"));
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  fireEvent.click(screen.getByText("Approve update (1)"));
  expect(mock).toHaveBeenCalledTimes(3);
  fireEvent.click(screen.getByText("Approve update (1)"));
  await waitFor(()=>expect(confirm).toHaveBeenCalledTimes(2));
  const body=JSON.parse(String(mock.mock.calls[3][1]?.body));
  expect(body.items).toHaveLength(1);
  expect(body.items[0]).toMatchObject({id:"updated",review:"approved-id"});
});
