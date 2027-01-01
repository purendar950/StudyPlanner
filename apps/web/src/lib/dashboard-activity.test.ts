import { expect, it, vi } from "vitest";
import { apiJson } from "./api";
import { loadDashboardActivity } from "./dashboard-activity";

vi.mock("./api", () => ({ apiJson: vi.fn() }));

it("requests the private dashboard without sending a client-selected user id", async () => {
  const signal = new AbortController().signal;
  const data = { userId: "student", paused: [], questions: 0, accuracy: null, streak: 0 };
  vi.mocked(apiJson).mockResolvedValueOnce(data);
  expect(await loadDashboardActivity("student", signal)).toEqual(data);
  expect(apiJson).toHaveBeenCalledWith("/attempts/dashboard", { cache: "no-store", signal });
});

it("discards stale responses after account changes and cancellation", async () => {
  const request = new AbortController();
  vi.mocked(apiJson).mockResolvedValue({ userId: "student" });
  await expect(loadDashboardActivity("other", request.signal)).rejects.toThrow("account changed");
  const pending = loadDashboardActivity("student", request.signal);
  request.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
});
