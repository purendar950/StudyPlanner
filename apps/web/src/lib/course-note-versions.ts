import {
  formatStoredCourseNote,
  parseStoredCourseNote,
  type CourseNoteStorage,
  type StoredCourseNote,
} from "./courses-client";

export type NotesLanguage = "english" | "hindi" | "hinglish";

export const NOTES_LANGUAGES: Array<{ id: NotesLanguage; label: string }> = [
  { id: "english", label: "English" },
  { id: "hindi", label: "हिन्दी (Hindi)" },
  { id: "hinglish", label: "Hinglish" },
];

const LANGUAGE_KEY = "sp_course_notes_language_v1";
const MAX_BACKUPS = 3;
const AI_BLOCKS = ".sp-note-header, .sp-note-section, .sp-note-summary";
const AI_FOOTER_TEXT = "✓ Full lecture covered";

export function readNotesLanguage(store?: CourseNoteStorage): NotesLanguage {
  try {
    const raw = (store ?? localStorage).getItem(LANGUAGE_KEY);
    return NOTES_LANGUAGES.find((l) => l.id === raw)?.id ?? "english";
  } catch {
    return "english";
  }
}

export function writeNotesLanguage(language: NotesLanguage, store?: CourseNoteStorage): void {
  try {
    (store ?? localStorage).setItem(LANGUAGE_KEY, language);
  } catch {}
}

export function hasNoteText(html: string): boolean {
  return html.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim().length > 0;
}

/** Everything in a note outside the AI-generated blocks: what the student typed or saved. */
export function extractOwnNotes(html: string): string {
  if (!hasNoteText(html)) return "";
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll(AI_BLOCKS).forEach((el) => el.remove());
  // Pressing Enter in the footer clones its class onto the typed line, so match on text.
  doc.querySelectorAll(".sp-note-footer").forEach((el) => {
    if ((el.textContent || "").trim().startsWith(AI_FOOTER_TEXT)) el.remove();
    else el.removeAttribute("class");
  });
  const own = doc.body.innerHTML.trim();
  return hasNoteText(own) ? own : "";
}

function backupKey(enrollmentId: string, videoId: string): string {
  return `sp_course_note_backup_v1:${enrollmentId}:${videoId}`;
}

function readBackups(enrollmentId: string, videoId: string, store?: CourseNoteStorage): StoredCourseNote[] {
  try {
    const parsed = JSON.parse((store ?? localStorage).getItem(backupKey(enrollmentId, videoId)) || "[]");
    return Array.isArray(parsed) ? parsed.map((x) => parseStoredCourseNote(String(x))).filter((n) => n.html) : [];
  } catch {
    return [];
  }
}

function writeBackups(enrollmentId: string, videoId: string, notes: StoredCourseNote[], store?: CourseNoteStorage) {
  (store ?? localStorage).setItem(
    backupKey(enrollmentId, videoId),
    JSON.stringify(notes.map((n) => formatStoredCourseNote(n.html, n.ts, n.localOnly)))
  );
}

export function hasNoteBackup(enrollmentId: string, videoId: string, store?: CourseNoteStorage): boolean {
  return readBackups(enrollmentId, videoId, store).length > 0;
}

/** Throws when storage is full: callers must not replace a note they could not back up. */
export function backupNote(enrollmentId: string, videoId: string, note: StoredCourseNote, store?: CourseNoteStorage) {
  if (!hasNoteText(note.html)) return;
  const others = readBackups(enrollmentId, videoId, store).filter((n) => n.html !== note.html);
  try {
    writeBackups(enrollmentId, videoId, [...others, note].slice(-MAX_BACKUPS), store);
  } catch {
    throw new Error("Could not back up your current notes because browser storage is full. Nothing was changed.");
  }
}

/** Swap the current note with the latest backup; the current one becomes the oldest backup. */
export function restoreNoteBackup(
  enrollmentId: string,
  videoId: string,
  current: StoredCourseNote,
  store?: CourseNoteStorage
): StoredCourseNote | null {
  const backups = readBackups(enrollmentId, videoId, store);
  const latest = backups.pop();
  if (!latest) return null;
  const keep = hasNoteText(current.html) && current.html !== latest.html ? [current] : [];
  writeBackups(enrollmentId, videoId, [...keep, ...backups], store);
  return latest;
}
