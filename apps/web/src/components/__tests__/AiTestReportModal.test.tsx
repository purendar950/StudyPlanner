// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("@/lib/supabase", () => ({ getLocalProfile: () => ({ id:localStorage.getItem("testProfile") || "coach-student" }) }));
vi.mock("@/lib/api", () => ({ apiJson: vi.fn(), apiFetch: vi.fn() }));

const callAiChat = vi.fn();
vi.mock("@/lib/ai-client", async (orig) => {
  const real = await orig<typeof import("@/lib/ai-client")>();
  return { ...real, callAiChat: (...a: unknown[]) => callAiChat(...a) };
});

import { AiTestReportModal } from "../ai/AiTestReportModal";
import { AI_CFG_KEY } from "@/lib/ai-client";
import { HISTORY_KEY, NOTES_KEY, TARGET_KEY } from "@/lib/ai-diagnosis";
import { makeMock } from "@/lib/__tests__/fixtures/diagnosis-fixture";

const TITLE = "UP Police Computer Operator (13 December 2026)";

function renderModal(extra: Partial<React.ComponentProps<typeof AiTestReportModal>> = {}) {
  const m = makeMock();
  return render(
    <AiTestReportModal
      open
      onClose={() => {}}
      quizTitle={TITLE}
      quizId="2934902"
      examKey="default"
      runKey={1}
      submittedAt={1_766_000_000_000}
      analysis={m.analysis}
      score={m.score}
      maxScore={m.maxScore}
      rankData={m.rankData}
      {...extra}
    />
  );
}

beforeEach(() => {
  localStorage.clear();
  callAiChat.mockReset();
  localStorage.setItem(
    AI_CFG_KEY,
    JSON.stringify({ activeId: "gem", autoFallback: true, providers: [{ id: "gem", name: "Gemini OpenAI", baseUrl: "https://x", apiKey: "k", model: "models/gemini-3.6-flash" }] })
  );
});
afterEach(() => cleanup());

describe("AiTestReportModal", () => {
  it("renders the verdict with a clean model label and no provider strip", () => {
    renderModal();
    expect(screen.getByRole("dialog", { name: "AI Test Diagnosis" })).toBeTruthy();
    expect(screen.getByText("Gemini OpenAI · gemini-3.6-flash")).toBeTruthy();
    expect(screen.queryByText(/models\//)).toBeNull();
    expect(screen.queryByText(/Pollinations AI/)).toBeNull();
    expect(screen.getAllByRole("tab")).toHaveLength(5);
    expect(screen.getByText(/Where your 200 marks went/)).toBeTruthy();
    // Fully skipped section is labelled "Not attempted", not "0% right".
    expect(screen.getAllByText("Not attempted").length).toBeGreaterThan(0);
    expect(screen.queryByText(/0% right/)).toBeNull();
    expect(screen.getByText(/first diagnosed mock/)).toBeTruthy();
  });

  it("saves the attempt to history once (deduped) and the target per exam", () => {
    const { unmount } = renderModal();
    unmount();
    renderModal();
    const hist = JSON.parse(localStorage.getItem(HISTORY_KEY+":coach-student") || "[]");
    expect(hist).toHaveLength(1);
    expect(hist[0].id).toBe("2934902#1");

    fireEvent.click(screen.getByRole("button", { name: /Set your target score/ }));
    fireEvent.change(screen.getByLabelText("Target score"), { target: { value: "120" } });
    fireEvent.click(screen.getByRole("button", { name: "Save target" }));
    expect(screen.getByText(/Need \+/)).toBeTruthy();
    expect(Object.values(JSON.parse(localStorage.getItem(TARGET_KEY+":coach-student") || "{}"))).toEqual([120]);
  });

  it("switches tabs: weak topics, plan", () => {
    renderModal();
    fireEvent.click(screen.getByRole("tab", { name: /Weak topics/ }));
    expect(screen.getByRole("tab", { name: /Weak topics/ }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getAllByText("marks at stake").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Attempted-wrong").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("tab", { name: /Plan/ }));
    expect(screen.getByText("Your 7-day recovery plan")).toBeTruthy();
    expect(screen.getByText("Next-mock attempt strategy")).toBeTruthy();
    expect(screen.getAllByText(/completely blank/).length).toBeGreaterThan(0);
  });

  it("classifies mistakes into concept groups with hardened JSON parsing", async () => {
    callAiChat.mockImplementation(async () => ({
      reply: '```json\n[{"n":1,"cause":"concept gap","concept":"OSI layers","why":"likely confused layers","fix":"Network layer = routing"},{"n":2,"cause":"Recall","concept":"OSI layers","fix":"x"},{"n":3,"cause":"Calculation","concept":"Excel functions"},{"n":4,"concept":"Excel functions"},{"n":5,"concept":"Shortcuts"},]\n```',
      provider: "t",
      model: "m",
    }));
    renderModal();
    fireEvent.click(screen.getByRole("tab", { name: /Concepts/ }));
    const run = screen.getByRole("button", { name: /Diagnose \d+ (more )?mistakes/ });
    await act(async () => {
      fireEvent.click(run);
    });
    await waitFor(() => expect(screen.getByText(/mistakes diagnosed/)).toBeTruthy());
    expect(callAiChat).toHaveBeenCalled();
    expect(screen.getAllByText(/concepts? to fix/).length).toBe(1);
    expect(Object.keys(JSON.parse(localStorage.getItem(NOTES_KEY+":coach-student") || "{}")).length).toBeGreaterThan(0);
  });

  it("sends coach prompts with the full digest as system context", async () => {
    callAiChat.mockResolvedValue({ reply: "**Fix GA first**", provider: "t", model: "m" });
    renderModal();
    fireEvent.click(screen.getByRole("tab", { name: /Coach/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Where am I losing most marks/ }));
    });
    await waitFor(() => expect(callAiChat).toHaveBeenCalledTimes(1));
    const msgs = callAiChat.mock.calls[0][0] as Array<{ role: string; content: string }>;
    expect(msgs[0].role).toBe("system");
    expect(msgs[0].content).toMatch(/WEAK TOPICS/);
    expect(msgs[0].content).toMatch(/CURRENT 7-DAY PLAN/);
    expect(msgs[0].content).toMatch(/government job/);
  });

  it("keeps an in-flight diagnosis when settings refresh the same selection", async () => {
    let finish!: (result: {reply: string}) => void;
    const result = {reply: '[{"n":1,"concept":"OSI layers","fix":"Review routing"}]'};
    callAiChat.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValue(result);
    renderModal();
    fireEvent.click(screen.getByRole("tab", { name: /Concepts/ }));
    fireEvent.click(screen.getByRole("button", { name: /Diagnose \d+ (more )?mistakes/ }));
    await waitFor(() => expect(callAiChat).toHaveBeenCalledTimes(1));
    act(() => {
      window.dispatchEvent(new Event("spAiConfigUpdated"));
      window.dispatchEvent(new StorageEvent("storage", { key: AI_CFG_KEY }));
    });
    expect(callAiChat.mock.calls[0][2].signal.aborted).toBe(false);
    await act(async () => { finish(result); });
    expect(localStorage.getItem(NOTES_KEY + ":coach-student")).toContain("OSI layers");
  });

  it.each(["close", "account", "provider"])("stops diagnosis on %s without a retry or late note", async change => {
    let finish!: (result: {reply: string}) => void;
    callAiChat.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValue({reply: "[]"});
    const modal = renderModal();
    fireEvent.click(screen.getByRole("tab", { name: /Concepts/ }));
    fireEvent.click(screen.getByRole("button", { name: /Diagnose \d+ (more )?mistakes/ }));
    await waitFor(() => expect(callAiChat).toHaveBeenCalledTimes(1));
    if (change === "close") modal.unmount();
    if (change === "account") localStorage.setItem("testProfile", "other-student");
    if (change === "provider") {
      localStorage.removeItem(AI_CFG_KEY);
      act(() => { window.dispatchEvent(new Event("spAiConfigUpdated")); });
    }
    await act(async () => {
      finish({reply: change === "close" ? "[]" : '[{"n":1,"concept":"Old concept","fix":"old fix"}]'});
    });
    expect(callAiChat).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(NOTES_KEY + ":coach-student")).toBeNull();
    expect(localStorage.getItem(NOTES_KEY + ":other-student")).toBeNull();
    expect(callAiChat.mock.calls[0][2].signal.aborted).toBe(true);
  });
});
