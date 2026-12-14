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
const MAX_POOL = 20;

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
    const list = readRecentVisits();
    const existing = list.find((x) => x.href === input.href);
    const nextEntry: RecentVisitEntry = {
      id: input.id,
      title: input.title,
      subtitle: input.subtitle || existing?.subtitle || "",
      href: input.href,
      board: input.board || existing?.board || "",
      kind: input.kind,
      icon: input.icon || existing?.icon || "",
      at: Date.now(),
      n: (existing?.n || 0) + 1,
    };
    const filtered = list.filter((x) => x.href !== input.href);
    filtered.unshift(nextEntry);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(filtered.slice(0, MAX_POOL)));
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
