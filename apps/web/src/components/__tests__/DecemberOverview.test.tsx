// @vitest-environment jsdom
import { render, cleanup } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import MonthPage from "@/app/current-affairs/[month]/page";
import { archive } from "@/data/current-affairs/archive";
import { editions } from "../current-affairs/daily-editions";

const params = Promise.resolve({ month: "december-2026" });
const december = archive.find(m => m.key === "december-2026")!.data;

afterEach(cleanup);

it("indexes each December article and links highlights to the reader", async () => {
  const { container } = render(await MonthPage({ params, searchParams: Promise.resolve({}) }));
  expect(container.textContent).toContain(december.total + " updates from " + new Set(december.topics.flatMap(t => t.items.map(i => i.date))).size + " editions");
  const topics = container.querySelectorAll<HTMLAnchorElement>("#topics a");
  expect(topics.length).toBe(december.topics.filter(t => t.items.length).length);
  topics.forEach(link => expect(container.querySelector(link.hash)).toBeTruthy());
  const links = new Set(Array.from(container.querySelectorAll("ul li a"), a => a.getAttribute("href")));
  expect(links.size).toBe(december.total);
  const highlights = container.querySelectorAll("ol li a");
  expect(highlights.length).toBe(25);
  highlights.forEach(link => expect(links.has(link.getAttribute("href"))).toBe(true));
});

it("opens the selected article within its topic", async () => {
  const page = await MonthPage({ params, searchParams: Promise.resolve({ read: "aq6og9" }) });
  const { container } = render(page);
  expect(container.querySelector(".spca-det-title")?.textContent).toContain("Nayak");
});

it("links every daily edition to its news month, including next-month publication dates", async () => {
  for (const { key, data } of archive) {
    const items = Array.from(editions.values()).flat().filter(i => i.monthKey === key);
    expect(items.length).toBe(data.total);
    expect(new Set(items.map(i => i.id)).size).toBe(data.total);
    const page = await MonthPage({ params: Promise.resolve({ month: key }), searchParams: Promise.resolve({}) });
    const { container, unmount } = render(page);
    expect(container.querySelector("h1")?.textContent).toContain(data.month);
    expect(container.querySelectorAll("ul li a").length).toBe(data.total);
    unmount();
  }
  expect(editions.get("2026-11-01")![0].monthKey).toBe("october-2026");
});
