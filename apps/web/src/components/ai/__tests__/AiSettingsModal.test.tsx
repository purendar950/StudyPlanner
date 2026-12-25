// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React, { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/lib/supabase", () => ({
  getLocalProfile: () => null,
}));

import { AiSettingsModal } from "../AiSettingsModal";

function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open AI settings
      </button>
      <AiSettingsModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function openDialog() {
  const opener = screen.getByRole("button", { name: "Open AI settings" });
  opener.focus();
  fireEvent.click(opener);
  return { opener };
}

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])'
    )
  );
}

afterEach(cleanup);

describe("AiSettingsModal dialog behavior", () => {
  it("exposes a dialog role", () => {
    render(<Harness />);
    openDialog();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("moves focus into the dialog when opened", () => {
    render(<Harness />);
    openDialog();
    const dialog = screen.getByRole("dialog");
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("closes on Escape and restores focus to the opener", () => {
    render(<Harness />);
    const { opener } = openDialog();
    expect(screen.getByRole("dialog")).toBeTruthy();

    fireEvent.keyDown(document.activeElement || document, { key: "Escape" });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("traps Tab inside the dialog, wrapping last to first and first to last", () => {
    render(<Harness />);
    openDialog();
    const dialog = screen.getByRole("dialog");
    const items = focusables(dialog);
    expect(items.length).toBeGreaterThan(1);
    const first = items[0];
    const last = items[items.length - 1];

    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(first);

    first.focus();
    fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
  });
});
