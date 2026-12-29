// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { render, cleanup } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { BrandLogo } from "../BrandLogo";
import { QuizLoader } from "../test/QuizLoader";

afterEach(cleanup);

function asset(url: string) {
  return readFileSync("public" + url.split("?")[0]);
}

it.each([
  ["header", <BrandLogo className="sp-brand-badge" />, "/sp-logo.svg?v=3", "/icon.svg?v=3"],
  ["test loader", <QuizLoader title="RRB" />, "/sp-emblem.svg?v=3", "/sp-emblem-still.png"],
] as const)("provides separate S and P animations and a static alternative for the %s", (_, element, src, still) => {
  const { container } = render(element);
  const image = container.querySelector("picture img");
  const fallback = container.querySelector('source[media="(prefers-reduced-motion: reduce)"]');
  expect(image?.getAttribute("src")).toBe(src);
  expect(image?.getAttribute("alt")).toBe("");
  expect(fallback?.getAttribute("srcset")).toBe(still);
  const svg = asset(src).toString();
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  expect(doc.querySelector("parsererror")).toBeNull();
  for (const id of ["jumpS", "jumpP", "plane", "spGlint"]) {
    expect(doc.getElementById(id)).not.toBeNull();
    expect(svg).toMatch(new RegExp("#" + id + "\\s*\\{[^}]*animation:"));
  }
  for (const [, id] of svg.matchAll(/(?:url\(#|href="#)([\w-]+)/g)) {
    expect(doc.getElementById(id)).not.toBeNull();
  }
  expect(asset(still).length).toBeGreaterThan(0);
  expect(asset(still).includes("@keyframes")).toBe(false);
  const worker = readFileSync("public/sw.js", "utf8");
  for (const url of [src, still]) expect(worker).toContain(`"${url}"`);
});
