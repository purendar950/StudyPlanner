// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { loadBoardNodesBundle, loadHomeBundle } from "../catalog-bundles";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("shares a manifest request and replaces both bundles after deployment", async () => {
  vi.useFakeTimers();
  let version = "old";
  const fetchMock = vi.fn(async (path: string) => {
    const data = path.endsWith("manifest.json")
      ? { version, homeUrl: "/" + version + "/home", boardBundles: { railway: "/" + version + "/railway" } }
      : { version: path.split("/")[1] };
    return { ok: true, json: async () => data };
  });
  vi.stubGlobal("fetch", fetchMock);
  const load = () => Promise.all([loadHomeBundle(), loadBoardNodesBundle("railway")]);
  expect((await load()).map(bundle => bundle?.version)).toEqual(["old", "old"]);
  await load();
  expect(fetchMock).toHaveBeenCalledTimes(3);
  version = "new";
  vi.advanceTimersByTime(61_000);
  expect((await load()).map(bundle => bundle?.version)).toEqual(["new", "new"]);
  expect(fetchMock).toHaveBeenCalledTimes(6);
});
