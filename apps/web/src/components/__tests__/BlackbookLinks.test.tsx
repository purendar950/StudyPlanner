// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import MonthPage from "@/app/current-affairs/[month]/page";
import { CurrentAffairsHubClient } from "../current-affairs/CurrentAffairsHubClient";
import { editionCalendar, editionCutoff, editionLink, newsMonths } from "../current-affairs/blackbook-links";

// Keep a known gap even after the actual archive gains new months.
vi.mock("@/data/current-affairs/monthly", async importOriginal => {
  const { archive } = await importOriginal<typeof import("@/data/current-affairs/monthly")>();
  return { archive: archive.filter(m => ["october-2026", "december-2026"].includes(m.key)) };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("advances at 6 AM in India and assigns the first edition to the previous news month", () => {
  expect(editionCutoff(Date.parse("2027-01-01T00:29:59Z"))).toBe("2026-12-31");
  expect(editionCutoff(Date.parse("2027-01-01T00:30:00Z"))).toBe("2027-01-01");
  expect(newsMonths("2026-11", "2027-01-01").map(m => m.key)).toEqual(["december-2026", "november-2026"]);
  expect(newsMonths("2026-11", "2027-01-02")[0].key).toBe("january-2027");
  expect(editionLink("2026-12-01")).toBe("https://blackbook.co.in/current-affairs/1-december-2026");
  expect(editionCalendar("2028-02-28", "2028-03-01")).toEqual(["2028-02-28", "2028-02-29", "2028-03-01"]);
});

it("offers direct publisher links without replacing imported articles or marking them read", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-26T00:35:00Z"));
  history.replaceState(null, "", "?date=2026-11-05");
  const { container } = render(<CurrentAffairsHubClient />);
  expect(screen.getByText("Latest on Blackbook ↗").getAttribute("href")).toBe("https://blackbook.co.in/current-affairs");
  expect(screen.getByText("Open edition on Blackbook ↗").getAttribute("href"))
    .toBe("https://blackbook.co.in/current-affairs/5-november-2026");
  expect(screen.queryByText("Remember for the exam")).toBeNull();
  fireEvent.click(screen.getByLabelText("Pick an edition date"));
  const days = within(container.querySelector(".ca-cal-grid") as HTMLElement);
  expect(days.getByLabelText("2026-11-30 edition on Blackbook").getAttribute("href"))
    .toBe("https://blackbook.co.in/current-affairs/30-november-2026");
  fireEvent.click(days.getByRole("button", { name: "1" }));
  expect(screen.getByText("Remember for the exam")).toBeTruthy();
  expect(location.search).toContain("2026-11-01");
  fireEvent.click(screen.getByText("Monthly"));
  expect(screen.getByText("November 2026").getAttribute("href")).toBe("/current-affairs/november-2026");
  expect(screen.getByText("December 2026").getAttribute("href")).toBe("/current-affairs/december-2026");
});

it("opens November in StudyPlanner and links all topics and edition dates", async () => {
  render(await MonthPage({ params: Promise.resolve({ month: "november-2026" }), searchParams: Promise.resolve({}) }));
  const topics = within(screen.getByLabelText("November topics")).getAllByRole("link");
  expect(topics.length).toBe(14);
  expect(topics.reduce((n, a) => n + parseInt(a.querySelector("small")!.textContent!), 0)).toBe(233);
  const days = within(screen.getByLabelText("November editions")).getAllByRole("link");
  expect(days.length).toBe(30);
  expect(days[29].getAttribute("href")).toBe("https://blackbook.co.in/current-affairs/1-december-2026");
});
