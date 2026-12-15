"use client";

export interface RecentVisitEntry {
  id: string;
  title: string;
  subtitle?: string;
  href: string;
  board?: string;
  kind: "exam" | "board" | "tool";
  icon?: string;
  at: number;
  n: number;
}

const STORAGE_KEY = "sp_recent_v1";
const POOL = 20;
const MAX_DISPLAY = 6;

export function readRecentVisits(): RecentVisitEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function getRecentExams(max = MAX_DISPLAY): RecentVisitEntry[] {
  return readRecentVisits()
    .slice()
    .sort((a, b) => (b.at || 0) - (a.at || 0))
    .slice(0, max);
}

export function getMostVisitedExams(max = MAX_DISPLAY): RecentVisitEntry[] {
  return readRecentVisits()
    .filter((x) => (x.n || 1) >= 2)
    .sort((a, b) => (b.n || 1) - (a.n || 1) || (b.at || 0) - (a.at || 0))
    .slice(0, max);
}

export function recordRecentVisit(input: {
  id: string;
  title: string;
  subtitle?: string;
  href: string;
  board?: string;
  kind: "exam" | "board" | "tool";
  icon?: string;
}): void {
  if (typeof window === "undefined" || !input.href || !input.title) return;
  try {
    const now = Date.now();
    const list = readRecentVisits();
    const existing = list.find((x) => x.href === input.href);
    const sameQuickReopen = existing && now - (existing.at || 0) < 2500;
    const nextEntry: RecentVisitEntry = {
      id: input.id,
      title: input.title,
      subtitle: input.subtitle || existing?.subtitle || "",
      href: input.href,
      board: input.board || existing?.board || "",
      kind: input.kind,
      icon: input.icon || existing?.icon || "",
      at: now,
      n: sameQuickReopen ? Math.max(1, existing.n || 1) : (existing?.n || 0) + 1,
    };
    const filtered = list.filter((x) => x.href !== input.href);
    filtered.unshift(nextEntry);
    // Keep highest-visit & newest items inside POOL cap (mirrors mmh-recent.js)
    const bounded = filtered
      .slice()
      .sort((x, y) => (y.n || 1) - (x.n || 1) || (y.at || 0) - (x.at || 0))
      .slice(0, POOL);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(bounded));
  } catch {}
}

export function clearRecentVisits(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {}
}

export function formatVisitAgo(ms: number): string {
  const diffMin = Math.max(0, Math.floor((Date.now() - ms) / 60000));
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffD = Math.floor(diffHr / 24);
  return `${diffD}d ago`;
}
