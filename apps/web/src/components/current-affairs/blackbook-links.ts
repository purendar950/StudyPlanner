// Links to the publisher. No content is downloaded or stored here.
export const BLACKBOOK = "https://blackbook.co.in/current-affairs";
const DAY = 86400000;
const monthName = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);

// The date of the last scheduled 06:00 IST edition (00:30 UTC).
export function editionCutoff(now: number) {
  return iso(now - 30 * 60000);
}

export function editionCalendar(first: string, last: string) {
  const days: string[] = [];
  const end = Date.parse(last);
  for (let at = Date.parse(first); at <= end; at += DAY) days.push(iso(at));
  return days;
}

export function editionLink(day: string) {
  const date = new Date(day + "T00:00:00Z");
  return BLACKBOOK + "/" + date.getUTCDate() + "-" +
    monthName.format(date).toLowerCase() + "-" + date.getUTCFullYear();
}

export function newsMonths(firstMonth: string, lastEdition: string) {
  // The first edition of a month covers the last day of the previous month.
  const cursor = new Date(Date.parse(lastEdition) - DAY);
  cursor.setUTCDate(1);
  const months = [];
  while (cursor.getTime() >= Date.parse(firstMonth + "-01")) {
    const label = monthName.format(cursor) + " " + cursor.getUTCFullYear();
    months.push({ label, key: label.toLowerCase().replace(" ", "-") });
    cursor.setUTCMonth(cursor.getUTCMonth() - 1);
  }
  return months;
}
