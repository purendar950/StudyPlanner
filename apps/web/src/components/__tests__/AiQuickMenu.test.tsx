// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/lib/supabase", () => ({ getLocalProfile: () => null }));
vi.mock("@/lib/api", () => ({ apiJson: vi.fn() }));

import { AiQuickMenu, groupModels, providerHue, splitModelId } from "../ai/AiQuickMenu";
import { AI_CFG_KEY, clearLocalAiConfig, loadAiConfig } from "@/lib/ai-client";

const GEMINI_MODELS = Array.from({ length: 10 }, (_, i) => `models/gemini-extra-${i}`);

function seed() {
  localStorage.setItem(
    AI_CFG_KEY,
    JSON.stringify({
      activeId: "gem",
      autoFallback: true,
      providers: [
        {
          id: "gem",
          name: "Gemini OpenAI",
          baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
          apiKey: "k",
          model: "models/gemini-3.6-flash",
          workingModels: ["models/gemini-3.6-flash", "models/gemini-3-flash-preview"],
          catalogModels: ["models/gemini-2.5-flash", ...GEMINI_MODELS],
        },
        {
          id: "or",
          name: "OpenRouter",
          baseUrl: "https://openrouter.ai/api/v1",
          apiKey: "k",
          model: "meta-llama/llama-3.3-70b-instruct:free",
          workingModels: [],
          catalogModels: ["meta-llama/llama-3.3-70b-instruct:free", "qwen/qwen3-coder"],
        },
      ],
    }),
  );
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  localStorage.clear();
  clearLocalAiConfig();
  seed();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const openMenu = () => fireEvent.click(screen.getByRole("button", { name: /AI · / }));

describe("AiQuickMenu helpers", () => {
  it("drops Google's models/ prefix and mutes vendor prefixes", () => {
    expect(splitModelId("models/gemini-3.6-flash")).toEqual({ prefix: "", name: "gemini-3.6-flash" });
    expect(splitModelId("meta-llama/llama-3.3-70b")).toEqual({ prefix: "meta-llama/", name: "llama-3.3-70b" });
    expect(splitModelId("gpt-4o")).toEqual({ prefix: "", name: "gpt-4o" });
    expect(splitModelId("weird/")).toEqual({ prefix: "", name: "weird/" });
  });

  it("gives providers a stable hue", () => {
    expect(providerHue("Groq")).toBe(providerHue("Groq"));
    expect(providerHue("Groq")).toBeGreaterThanOrEqual(0);
    expect(providerHue("Groq")).toBeLessThan(360);
  });

  it("splits verified and other models when filtering", () => {
    const g = groupModels(
      [
        { id: "a-flash", verified: true },
        { id: "b-pro", verified: false },
        { id: "c-flash", verified: false },
      ],
      "FLASH",
    );
    expect(g.verified.map((m) => m.id)).toEqual(["a-flash"]);
    expect(g.rest.map((m) => m.id)).toEqual(["c-flash"]);
  });
});

describe("AiQuickMenu", () => {
  it("opens on the active provider with the active model checked", () => {
    render(<AiQuickMenu onManage={() => {}} />);
    openMenu();
    expect(screen.getByRole("menu")).toBeTruthy();
    const checked = screen.getByRole("menuitemradio", { checked: true });
    expect(checked.getAttribute("title")).toBe("models/gemini-3.6-flash");
    expect(checked.textContent).toContain("gemini-3.6-flash");
    expect(checked.textContent).not.toContain("models/");
  });

  it("picking a model saves it and moves the check", () => {
    render(<AiQuickMenu onManage={() => {}} />);
    openMenu();
    fireEvent.click(screen.getByTitle("models/gemini-3-flash-preview"));
    expect(loadAiConfig().providers.find((p) => p.id === "gem")?.model).toBe("models/gemini-3-flash-preview");
    expect(screen.getByRole("menuitemradio", { checked: true }).getAttribute("title")).toBe(
      "models/gemini-3-flash-preview",
    );
  });

  it("switching provider and picking a model makes it active", () => {
    render(<AiQuickMenu onManage={() => {}} />);
    openMenu();
    fireEvent.click(screen.getByText("OpenRouter"));
    fireEvent.click(screen.getByTitle("qwen/qwen3-coder"));
    const cfg = loadAiConfig();
    expect(cfg.activeId).toBe("or");
    expect(cfg.providers.find((p) => p.id === "or")?.model).toBe("qwen/qwen3-coder");
  });

  it("search filters, highlights, shows a count and Enter picks the first hit", () => {
    render(<AiQuickMenu onManage={() => {}} />);
    openMenu();
    const input = screen.getByLabelText("Search models");
    fireEvent.change(input, { target: { value: "extra-3" } });
    expect(screen.getByText(/1 of 13/)).toBeTruthy();
    expect(document.querySelector(".aiq-mlist mark")?.textContent).toBe("extra-3");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(loadAiConfig().providers.find((p) => p.id === "gem")?.model).toBe("models/gemini-extra-3");

    fireEvent.change(input, { target: { value: "nope" } });
    expect(screen.getByText(/No models match/)).toBeTruthy();
  });

  it("Escape clears the search first, then closes with an exit animation", () => {
    render(<AiQuickMenu onManage={() => {}} />);
    openMenu();
    const input = screen.getByLabelText("Search models") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "flash" } });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(input.value).toBe("");
    expect(screen.getByRole("menu")).toBeTruthy();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("menu").className).toContain("is-closing");
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("closes on outside click and the manage button calls onManage", () => {
    const onManage = vi.fn();
    render(<AiQuickMenu onManage={onManage} />);
    openMenu();
    fireEvent.mouseDown(document.body);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.queryByRole("menu")).toBeNull();

    openMenu();
    fireEvent.click(screen.getByText(/Manage providers/));
    expect(onManage).toHaveBeenCalledTimes(1);
  });

  it("arrow keys move between providers", () => {
    render(<AiQuickMenu onManage={() => {}} />);
    openMenu();
    const first = screen.getByText("Gemini OpenAI", { selector: ".aiq-pname" }).closest("button")!;
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect((document.activeElement as HTMLElement).dataset.pid).toBe("or");
  });
});
