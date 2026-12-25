// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React, { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/lib/api", () => ({ apiJson: vi.fn() }));
vi.mock("@/lib/supabase", () => ({
  fetchAndCacheProfile: vi.fn(),
  getSupabase: () => null,
}));

import { AuthModal } from "../AuthModal";

function Harness({ onCloseSpy }: { onCloseSpy?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Login
      </button>
      <main>
        <button type="button">Background action</button>
      </main>
      <AuthModal
        open={open}
        onClose={() => {
          onCloseSpy?.();
          setOpen(false);
        }}
      />
    </>
  );
}

function openDialog() {
  const opener = screen.getByRole("button", { name: "Login" });
  opener.focus();
  fireEvent.click(opener);
  const dialog = screen.getByRole("dialog");
  return { opener, dialog };
}

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  );
}

afterEach(cleanup);

describe("AuthModal dialog keyboard behavior", () => {
  it("moves focus into the dialog when opened", () => {
    render(<Harness />);
    const { dialog } = openDialog();
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("closes on Escape and restores focus to the opener", () => {
    const onCloseSpy = vi.fn();
    render(<Harness onCloseSpy={onCloseSpy} />);
    const { opener } = openDialog();

    fireEvent.keyDown(document.activeElement || document, { key: "Escape" });

    expect(onCloseSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("traps Tab inside the dialog, wrapping last to first and first to last", () => {
    render(<Harness />);
    const { dialog } = openDialog();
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
