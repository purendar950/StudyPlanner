/** Pure helpers for planner-item sync from the test engine. */
export type PlannerSyncEvent = "progress" | "submit";

export type PlannerSyncPayload = {
  event: PlannerSyncEvent;
  sessionId?: string;
  atNo?: number;
  score?: number;
};

/** Read the planner item id from a test URL (query string). */
export function readPlannerItemId(query: string): string {
  return new URLSearchParams(query).get("pi") || "";
}

/** Preserve pi on a generated back link to the planner. */
export function plannerBackLink(base: string, pi: string, scheduledDate?: string): string {
  if (!pi) return base;
  const parts = base.split("?");
  const q = new URLSearchParams(parts[1] || "");
  q.set("pi", pi);
  if (scheduledDate) q.set("d", scheduledDate);
  return `${parts[0]}?${q.toString()}`;
}

/** Only post a sync when an item id is present. */
export function shouldSync(pi: string): boolean {
  return /^[A-Za-z0-9_-]{1,64}$/.test(pi);
}
