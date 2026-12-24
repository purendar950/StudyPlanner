import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadWebResearchEnabled, saveWebResearchEnabled } from "./web-research";

function makeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => (map.has(key) ? map.get(key)! : null),
    key: (index) => Array.from(map.keys())[index] ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      map.set(key, String(value));
    },
  };
}

describe("web research toggle preference", () => {
  let storage: Storage;
  beforeEach(() => {
    storage = makeStorage();
    vi.stubGlobal("window", { localStorage: storage });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("defaults to off", () => {
    expect(loadWebResearchEnabled()).toBe(false);
  });

  it("persists on and off", () => {
    saveWebResearchEnabled(true);
    expect(loadWebResearchEnabled()).toBe(true);
    saveWebResearchEnabled(false);
    expect(loadWebResearchEnabled()).toBe(false);
  });
});
