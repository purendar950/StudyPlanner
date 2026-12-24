import { parseTimestampSec } from "./note-timestamp";

const FOLLOW_KEY = "sp_course_notes_follow_v1";
/** The current point may drift within this part of the visible notes before they move. */
const BAND_TOP = 0.05;
const BAND_BOTTOM = 0.6;
const REST_AT = 0.2;

export interface NoteStamp {
  sec: number;
  top: number;
}

export function readFollowVideo(): boolean {
  try {
    return localStorage.getItem(FOLLOW_KEY) !== "0";
  } catch {
    return true;
  }
}

export function writeFollowVideo(on: boolean): void {
  try {
    localStorage.setItem(FOLLOW_KEY, on ? "1" : "0");
  } catch {}
}

/** Timestamps in lecture order. AI sections win over the student's own notes, which can be in any order. */
export function collectNoteStamps(editor: HTMLElement): NoteStamp[] {
  const inSections = editor.querySelectorAll<HTMLElement>(".sp-note-section [data-timestamp]");
  const els = inSections.length ? inSections : editor.querySelectorAll<HTMLElement>("[data-timestamp]");
  const origin = editor.getBoundingClientRect().top - editor.scrollTop;
  const stamps: NoteStamp[] = [];
  els.forEach((el) => {
    if (el.closest(".sp-note-summary")) return;
    const sec = parseTimestampSec(el.dataset.timestamp || "");
    if (sec !== null) stamps.push({ sec, top: el.getBoundingClientRect().top - origin });
  });
  return stamps.sort((a, b) => a.sec - b.sec || a.top - b.top);
}

/** Where in the notes the video is now, estimated between two timestamps by elapsed time. */
export function noteOffsetAt(stamps: NoteStamp[], sec: number): number | null {
  const nextIdx = stamps.findIndex((s) => s.sec > sec);
  const passed = nextIdx < 0 ? stamps : stamps.slice(0, nextIdx);
  if (!passed.length) return null;
  const latest = passed[passed.length - 1].sec;
  const cur = passed.find((s) => s.sec === latest)!;
  const next = nextIdx < 0 ? null : stamps[nextIdx];
  if (!next || next.top <= cur.top) return cur.top;
  return cur.top + ((next.top - cur.top) * (sec - cur.sec)) / (next.sec - cur.sec);
}

export function isOffsetVisible(offset: number, scrollTop: number, height: number): boolean {
  return offset >= scrollTop && offset <= scrollTop + height;
}

/** New scroll position, or null while the current point is still comfortably in view. */
export function followScrollTop(offset: number, scrollTop: number, height: number, scrollHeight: number): number | null {
  const pos = (offset - scrollTop) / Math.max(1, height);
  if (pos >= BAND_TOP && pos <= BAND_BOTTOM) return null;
  const target = Math.max(0, Math.min(offset - height * REST_AT, scrollHeight - height));
  return Math.abs(target - scrollTop) < 2 ? null : target;
}
