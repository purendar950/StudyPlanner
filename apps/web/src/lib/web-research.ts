"use client";

/** Device-local preference: use Keenable web fact-checking while generating AI notes. */
const STORAGE_KEY = "sp_notes_web_research_v1";

export function loadWebResearchEnabled(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveWebResearchEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // Storage unavailable (private mode/quota): toggle still works for this session.
  }
}
