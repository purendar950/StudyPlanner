import type { NotesLanguage } from "./course-note-versions";

/** Where an unfinished AI notes run stopped. nextChunk === totalChunks means only the summary is left. */
export interface NotesCheckpoint {
  nextChunk: number;
  totalChunks: number;
  sectionOffset: number;
  language: NotesLanguage;
  /** The transcript came from this device (phone helper or pasted) and is kept in IndexedDB. */
  ownTranscript: boolean;
}

const checkpointKey = (e: string, v: string) => `sp_course_notes_resume_v1:${e}:${v}`;

export function readCheckpoint(enrollmentId: string, videoId: string): NotesCheckpoint | null {
  try {
    const p = JSON.parse(localStorage.getItem(checkpointKey(enrollmentId, videoId)) || "null");
    return p && p.nextChunk >= 1 && p.totalChunks >= p.nextChunk && p.sectionOffset >= 1 ? p : null;
  } catch {
    return null;
  }
}

export function writeCheckpoint(enrollmentId: string, videoId: string, checkpoint: NotesCheckpoint): void {
  try {
    localStorage.setItem(checkpointKey(enrollmentId, videoId), JSON.stringify(checkpoint));
  } catch {}
}

export function clearCheckpoint(enrollmentId: string, videoId: string): void {
  try {
    localStorage.removeItem(checkpointKey(enrollmentId, videoId));
  } catch {}
  void storeTranscript(enrollmentId, videoId, null);
}

/** The finished parts of a note, without sections cut off mid-way. Null when they are no longer all there. */
export function resumableNote(html: string, checkpoint: NotesCheckpoint): string | null {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const lastDone = checkpoint.sectionOffset - 1;
  let hasLastDone = false;
  doc.querySelectorAll(".sp-note-section").forEach((section) => {
    const num = Number(section.querySelector(".sp-note-num")?.textContent || 0);
    if (num > lastDone) section.remove();
    else if (num === lastDone) hasLastDone = true;
  });
  doc.querySelectorAll(".sp-note-summary").forEach((el) => el.remove());
  const complete = hasLastDone || doc.querySelectorAll(".sp-note-section").length >= lastDone;
  return complete ? doc.body.innerHTML : null;
}

// Transcripts can approach 1 MB, so they stay out of localStorage, where they could crowd out the notes.
const DB_NAME = "sp_course_transcripts";
const STORE = "transcripts";

function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(STORE, mode);
      const req = run(tx.objectStore(STORE));
      tx.oncomplete = () => {
        db.close();
        resolve(req.result);
      };
      tx.onabort = tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}

export async function storeTranscript(enrollmentId: string, videoId: string, transcript: string | null): Promise<void> {
  const key = `${enrollmentId}:${videoId}`;
  try {
    await withStore<unknown>("readwrite", (s) => (transcript ? s.put(transcript, key) : s.delete(key)) as IDBRequest);
  } catch {}
}

export async function loadTranscript(enrollmentId: string, videoId: string): Promise<string> {
  try {
    return String((await withStore("readonly", (s) => s.get(`${enrollmentId}:${videoId}`))) || "");
  } catch {
    return "";
  }
}
