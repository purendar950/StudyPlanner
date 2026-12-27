import { expect, it, vi } from "vitest";
import { apiFetch } from "./api";
import { loadStudyBank } from "./study-bank";
vi.mock("./api", () => ({ apiFetch: vi.fn() }));

it("requests a single protected topic without caching", async () => {
  const signal = new AbortController().signal;
  vi.mocked(apiFetch).mockResolvedValueOnce(Response.json({ subs: [] }));
  expect(await loadStudyBank("english/comprehension/rc", signal)).toEqual({ subs: [] });
  expect(apiFetch).toHaveBeenCalledWith("/study-banks/english/comprehension/rc", { signal, cache: "no-store" });
  for (const status of [401, 402, 403, 503]) {
    vi.mocked(apiFetch).mockResolvedValueOnce(new Response(null, {status}));
    await expect(loadStudyBank("ssc/topic/discount",signal)).rejects.toThrow();
  }
});
