// @vitest-environment jsdom
import React from "react";
import { render, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { AdminMmhTab } from "../AdminMmhTab";

vi.mock("@/lib/api", () => ({
  apiJson: vi.fn(async (path: string) => {
    if (path.includes("/admin/mmh/status")) return { connected: false };
    if (path.includes("/admin/mmh/feed")) return { items: [] };
    return { ok: true };
  }),
}));

beforeEach(() => vi.clearAllMocks());

test("shows the MMH login form when disconnected", async () => {
  render(<AdminMmhTab />);
  expect(await screen.findByText(/Sign in to MockMatrixHub/i)).toBeTruthy();
  expect(await screen.findByText(/Not connected/i)).toBeTruthy();
});
