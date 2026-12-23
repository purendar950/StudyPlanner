import type { HubNode } from "./hub-engine";
import type { MockKind } from "./mock-scheduler";

export const MAX_SCHEDULE_COUNT = 200;
export const MAX_PER_DAY = 5;

export type CatalogScope = {
  path: string;
  title: string;
  parentTitle: string;
  exam: string;
  board: string;
  isSeries: boolean;
  hasSeriesChildren: boolean;
  mocks: number;
  unlocked: number;
  locked: number;
};

export type CatalogScopeType = {
  key: string;
  kind: MockKind;
  section: string;
  label: string;
  count: number;
  unlocked: number;
  locked: number;
  available: number;
  scheduled: number;
  qs: number;
  time: string;
  marks: number;
  next: Array<{ title: string; locked: boolean }>;
};

export type CatalogScopePayload = {
  scope: CatalogScope;
  types: CatalogScopeType[];
};

export type PlannerPlan = {
  id: string;
  title?: string;
  exam?: string;
  board?: string;
  created_at?: string | null;
  [key: string]: unknown;
};

export type AddMocksBody = {
  planId: string;
  exam: string;
  board: string;
  path: string;
  kind: MockKind;
  section?: string;
  count: number;
  startDate: string;
  perDay?: number;
  runMode?: string;
  interface?: string;
  byTopic?: boolean;
  dryRun?: boolean;
};

export type PlannerItem = {
  id: string;
  title?: string;
  scheduled_date?: string;
  date?: string;
  duration?: string;
  mock_kind?: string;
  [key: string]: unknown;
};

export type AddMocksResult = {
  items: PlannerItem[];
  skipped: Array<{ id?: string; reason?: string }>;
  requested: number;
  available: number;
  scheduled: number;
};

/* ---------- Pure helpers shared by the sheet and its tests ---------- */

export function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function todayIso(now: Date = new Date()): string {
  return toIsoDate(now);
}

export function parseIsoDate(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || "").trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return null;
  if (d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) {
    return null;
  }
  return d;
}

/** Mirror of the backend `schedule_dates`: `perDay` mocks per calendar day. */
export function scheduleDates(startIso: string, count: number, perDay = 1): string[] {
  const start = parseIsoDate(startIso) || parseIsoDate(todayIso());
  if (!start) return [];
  const n = Math.max(0, Math.floor(Number(count) || 0));
  const step = Math.max(1, Math.min(Math.floor(Number(perDay) || 1), MAX_PER_DAY));
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    out.push(toIsoDate(new Date(start.getFullYear(), start.getMonth(), start.getDate() + Math.floor(i / step))));
  }
  return out;
}

export function maxSelectableCount(type: Pick<CatalogScopeType, "available"> | null | undefined): number {
  if (!type) return 0;
  return Math.max(0, Math.min(Number(type.available) || 0, MAX_SCHEDULE_COUNT));
}

export function clampMockCount(value: number, available: number): number {
  const max = Math.max(0, Math.min(Math.floor(available) || 0, MAX_SCHEDULE_COUNT));
  if (max <= 0) return 1;
  return Math.max(1, Math.min(Math.floor(value) || 1, max));
}

export function clampPerDay(value: number): number {
  return Math.max(1, Math.min(Math.floor(value) || 1, MAX_PER_DAY));
}

export type PreviewRow = { date: string; title: string; locked: boolean };

/** First `count` next-up entries paired with their scheduled dates. */
export function previewSchedule(
  next: Array<{ title: string; locked?: boolean }>,
  count: number,
  startIso: string,
  perDay = 1
): PreviewRow[] {
  const n = Math.max(0, Math.min(Math.floor(Number(count) || 0), next.length));
  const dates = scheduleDates(startIso, n, perDay);
  return next.slice(0, n).map((item, i) => ({
    date: dates[i] || startIso,
    title: item.title || "Mock",
    locked: Boolean(item.locked),
  }));
}

export type CalendarCell = { iso: string; day: number } | null;

/** Sunday-first calendar cells for a month, padded with nulls to full weeks. */
export function monthCells(year: number, month: number): CalendarCell[] {
  const first = new Date(year, month, 1);
  const startWeekday = first.getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: CalendarCell[] = [];
  for (let i = 0; i < startWeekday; i++) cells.push(null);
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push({ iso: toIsoDate(new Date(year, month, day)), day });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const d = new Date(year, month + delta, 1);
  return { year: d.getFullYear(), month: d.getMonth() };
}

/* ---------- "+" visibility helpers for the mocks hub ---------- */

/**
 * A test series is a leaf node holding a non-empty full-mock list.
 * Matches the backend `planner_scope.is_series_node`.
 */
export function isSeriesNode(node: HubNode | null | undefined): boolean {
  if (!node) return false;
  const kids = node.children.filter((c) => !c.hidden);
  if (kids.length > 0) return false;
  return node.lists.some((l) => l.kind === "full" && l.items.length > 0);
}

/** A folder whose direct visible children include a test series. */
export function isSeriesFolder(node: HubNode | null | undefined): boolean {
  if (!node) return false;
  return node.children.some((c) => !c.hidden && isSeriesNode(c));
}

function visibleKids(node: HubNode): HubNode[] {
  return node.children.filter((c) => !c.hidden);
}

/** A leaf with a non-full mock list (the chapter/topic "All Topics" leaf). */
function isTopicLeaf(node: HubNode): boolean {
  if (visibleKids(node).length > 0) return false;
  return node.lists.some((l) => l.kind !== "full" && l.items.length > 0);
}

/** A single topic node (e.g. "Algebra") holding its chapter-wise mock items. */
export function isTopicNode(node: HubNode | null | undefined): boolean {
  if (!node) return false;
  const kids = visibleKids(node);
  if (kids.length === 0) return isTopicLeaf(node);
  return kids.every((k) => isTopicLeaf(k));
}

/** A chapter-wise subject folder (e.g. "Math") whose direct children are topics. */
export function isTopicFolder(node: HubNode | null | undefined): boolean {
  if (!node) return false;
  const kids = visibleKids(node);
  if (kids.length === 0) return false;
  return kids.every((k) => isTopicNode(k));
}

/** A chapter-wise year folder (e.g. "2016") whose direct children are subjects. */
export function isTopicYear(node: HubNode | null | undefined): boolean {
  if (!node) return false;
  const kids = visibleKids(node);
  if (kids.length === 0) return false;
  return kids.every((k) => isTopicFolder(k));
}

export function isTopicLike(node: HubNode | null | undefined): boolean {
  return isTopicNode(node) || isTopicFolder(node) || isTopicYear(node);
}

/**
 * "+" is shown on test-series items, folders of test series, and on
 * chapter-wise topic leaves/folders (subject and year folders, topic chips).
 * Category roots with deeper catalog levels (e.g. CGL PYQ MOCK, CHAPTER WISE PYQ)
 * still stay clean because they are none of the above.
 */
export function canAddToPlanner(node: HubNode | null | undefined): boolean {
  if (!node) return false;
  return isSeriesNode(node) || isSeriesFolder(node) || isTopicLike(node);
}

/**
 * Card-level "+" visibility. Top-level cards on the exam hub's root screen
 * (e.g. PYQ MOCK, CHAPTER WISE PYQ) stay clean category entries even when
 * they contain only chapter-wise topic levels; everything inside gets "+".
 */
export function canAddCardToPlanner(
  node: HubNode | null | undefined,
  root: HubNode | null | undefined
): boolean {
  if (!node || !root) return false;
  if (node.parent === root) return false;
  return canAddToPlanner(node);
}
