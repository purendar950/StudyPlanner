// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { callAiChat } from "../ai-client";
import { apiJson } from "../api";

vi.mock("../api", () => ({ apiJson: vi.fn() }));
afterEach(() => { vi.unstubAllGlobals(); });

it("does not send a cancelled diagnosis directly to Horde after the proxy fails", async () => {
  const controller = new AbortController();
  const direct = vi.fn().mockRejectedValue(new Error("unexpected fallback"));
  vi.stubGlobal("fetch", direct);
  vi.mocked(apiJson).mockRejectedValueOnce(new Error("proxy failed"));
  const pending = callAiChat([], "aihorde", { signal: controller.signal, onDelta: vi.fn() });
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(direct).not.toHaveBeenCalled();
});

it("does not dispatch to Puter after cancellation during SDK initialization", async () => {
  const controller = new AbortController();
  const chat = vi.fn().mockResolvedValue("late reply");
  vi.stubGlobal("puter", { ai: { chat } });
  const pending = callAiChat([], "puter", { signal: controller.signal, onDelta: vi.fn() });
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(chat).not.toHaveBeenCalled();
});
