// @vitest-environment jsdom
import {archivePlan} from "../current-affairs/archive-plan";
import {archive as allMonths} from "@/data/current-affairs/archive";
const plan = {...archivePlan(),seed:allMonths};
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { CurrentAffairsHubClient } from "../current-affairs/CurrentAffairsHubClient";
import { editionCalendar, editionCutoff, editionLink, newsMonths } from "../current-affairs/blackbook-links";
import { editions } from "../current-affairs/daily-editions";

// Keep a known gap and a fixed last edition as daily imports continue.
vi.mock("@/data/current-affairs/archive", async importOriginal => {
  const { archive } = await importOriginal<typeof import("@/data/current-affairs/archive")>();
  const { parseEditionDate, toIsoDate } = await import("../current-affairs/monthly-utils");
  return { archive: archive.filter(m => ["october-2026", "december-2026"].includes(m.key)).map(m => ({
    ...m, data: { ...m.data, topics: m.data.topics.map(t => ({
      ...t, items: t.items.filter(item => toIsoDate(parseEditionDate(item.date)!) <= "2026-12-26"),
    })) },
  })) };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("opens the specific article selected in a library search result", () => {
  const date = "2026-12-02";
  const article = editions.get(date)![1];
  const id = [article.monthKey, article.topicSlug, article.url.split("/").pop() || article.idxInTopic].join(":");
  history.replaceState(null, "", "/current-affairs?" + new URLSearchParams({ date, article: id }));
  render(<CurrentAffairsHubClient plan={plan} />);
  expect(new URLSearchParams(location.search).get("article")).toBe(article.id);
});

it("advances at 6 AM in India and assigns the first edition to the previous news month", () => {
  expect(editionCutoff(Date.parse("2027-01-01T00:29:59Z"))).toBe("2026-12-31");
  expect(editionCutoff(Date.parse("2027-01-01T00:30:00Z"))).toBe("2027-01-01");
  expect(newsMonths("2026-11", "2027-01-01").map(m => m.key)).toEqual(["december-2026", "november-2026"]);
  expect(newsMonths("2026-11", "2027-01-02")[0].key).toBe("january-2027");
  expect(editionLink("2026-12-01")).toBe("https://blackbook.co.in/current-affairs/1-december-2026");
  expect(editionCalendar("2028-02-28", "2028-03-01")).toEqual(["2028-02-28", "2028-02-29", "2028-03-01"]);
});

it("shows only imported editions in the strip and keeps publisher links in the tabs/monthly views", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-26T00:35:00Z"));
  // 2026-11-05 is not stored in the mocked archive: the hub must stay on the
  // latest imported edition instead of redirecting to the publisher.
  history.replaceState(null, "", "?date=2026-11-05");
  const { container } = render(<CurrentAffairsHubClient plan={plan} />);
  expect(screen.getByText("Latest on Blackbook ↗").getAttribute("href")).toBe("https://blackbook.co.in/current-affairs");
  expect(screen.queryByText("Open edition on Blackbook ↗")).toBeNull();
  expect(container.querySelectorAll('.ca-datebar a[href*="blackbook.co.in"]')).toHaveLength(0);
  expect(screen.getByText("Remember for the exam")).toBeTruthy();
  expect(location.search).toContain("date=2026-12-26");
  fireEvent.click(screen.getByLabelText("Pick an edition date"));
  const days = within(container.querySelector(".ca-cal-grid") as HTMLElement);
  // Unimported days render as plain greyed numbers, never as publisher links.
  expect(days.getByText("1").tagName).toBe("SPAN");
  expect(days.getByText("27").tagName).toBe("SPAN");
  expect(days.getByRole("button", { name: "26" })).toBeTruthy();
  fireEvent.click(days.getByRole("button", { name: "2" }));
  expect(screen.getByText("Remember for the exam")).toBeTruthy();
  expect(location.search).toContain("2026-12-02");
  fireEvent.click(screen.getByText("Monthly"));
  expect(screen.getByText("Read on Blackbook ↗").getAttribute("href")).toContain("november-2026");
  expect(screen.getByText("December 2026").getAttribute("href")).toBe("/current-affairs/december-2026");
});
