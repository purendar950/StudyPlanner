import { afterEach, expect, it, vi } from "vitest";
import { getAccessToken } from "@/lib/api";
import { catalog } from "./catalog";

vi.mock("@/lib/api", () => ({ getAccessToken: vi.fn() }));
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it("shares in-flight catalogue requests and discards stale or signed-out data", async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn(async () => Response.json({ history: { id: "history" } }));
  vi.stubGlobal("fetch", fetcher);
  vi.mocked(getAccessToken).mockResolvedValue("test-session-a");
  await Promise.all([catalog(), catalog()]);
  await catalog();
  expect(fetcher).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(31000);
  await catalog();
  expect(fetcher).toHaveBeenCalledTimes(2);
  vi.mocked(getAccessToken).mockResolvedValue("test-session-b");
  await catalog();
  expect(fetcher).toHaveBeenCalledTimes(3);
  vi.mocked(getAccessToken).mockResolvedValue(null);
  await expect(catalog()).rejects.toThrow("Sign in");
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it("retries after an upgrade instead of caching a denial", async () => {
  vi.mocked(getAccessToken).mockResolvedValue("test-session-c");
  const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, { status: 402 }))
    .mockResolvedValueOnce(Response.json({ history: { id: "history" } }));
  vi.stubGlobal("fetch", fetcher);
  await expect(catalog()).rejects.toMatchObject({ status: 402 });
  expect((await catalog()).history.id).toBe("history");
});
