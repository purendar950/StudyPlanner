// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { render, cleanup } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { BrandLogo } from "../BrandLogo";
import { QuizLoader } from "../test/QuizLoader";

afterEach(cleanup);

it.each([
  ["header", <BrandLogo className="sp-brand-badge" />, "/sp-logo.svg"],
  ["test loader", <QuizLoader title="RRB" />, "/sp-emblem.svg"],
] as const)("ships animated and reduced-motion assets for the %s", (_, element, src) => {
  const { container } = render(element);
  const image = container.querySelector("picture img");
  const fallback = container.querySelector('source[media="(prefers-reduced-motion: reduce)"]');
  expect(image?.getAttribute("src")).toBe(src);
  expect(image?.getAttribute("alt")).toBe("");
  const still = fallback?.getAttribute("srcset")?.split("?")[0];
  expect(still).toBe("/icon.svg");
  for (const url of [src, still]) {
    const svg = readFileSync(`public${url}`, "utf8");
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    expect(doc.querySelector("parsererror")).toBeNull();
    expect(svg.includes("@keyframes")).toBe(url === src);
    for (const use of doc.querySelectorAll("use")) {
      expect(doc.querySelector(use.getAttribute("href")!)).not.toBeNull();
    }
  }
});
