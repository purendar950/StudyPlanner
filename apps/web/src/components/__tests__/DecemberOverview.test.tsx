// @vitest-environment jsdom
import { render, cleanup } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import DecemberPage from "@/app/current-affairs/december-2026/page";

afterEach(cleanup);

it("indexes each December article and links highlights to the reader", async () => {
  const { container } = render(await DecemberPage({ searchParams: Promise.resolve({}) }));
  expect(container.textContent).toContain("201 updates from 24 editions");
  const topics = container.querySelectorAll<HTMLAnchorElement>("#topics a");
  expect(topics.length).toBe(14);
  topics.forEach(link => expect(container.querySelector(link.hash)).toBeTruthy());
  const links = new Set(Array.from(container.querySelectorAll("ul li a"), a => a.getAttribute("href")));
  expect(links.size).toBe(201);
  const highlights = container.querySelectorAll("ol li a");
  expect(highlights.length).toBe(25);
  highlights.forEach(link => expect(links.has(link.getAttribute("href"))).toBe(true));
});

it("opens the selected article within its topic", async () => {
  const page = await DecemberPage({ searchParams: Promise.resolve({ read: "aq6og9" }) });
  const { container } = render(page);
  expect(container.querySelector(".spca-det-title")?.textContent).toContain("Nayak");
});
