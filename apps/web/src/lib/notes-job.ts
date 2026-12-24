"use client";

/**
 * Background notes-generation job.
 *
 * Lives at module scope (not inside a React component), so switching tabs,
 * videos or routes inside the SPA never kills a running generation.
 * Components subscribe for progress; the job itself keeps streaming,
 * updating the editor cache and the course note in localStorage.
 */

import { extractOwnNotes, hasNoteText, type NotesLanguage } from "./course-note-versions";
import {
  clearCheckpoint,
  loadTranscript,
  storeTranscript,
  writeCheckpoint,
  type NotesCheckpoint,
} from "./notes-resume";
import { sanitizeHtml } from "./sanitize-html";
import {
  clearCourseNoteDraft,
  clearNoteModels,
  generateCompleteVideoNotes,
  generateCompleteVideoNotesStream,
  getTranscriptSnippet,
  notifyCourseNoteUpdated,
  readNoteModels,
  writeCourseNoteDraft,
  writeNoteModels,
} from "./courses-client";

export type NotesJobPhase = "transcript" | "writing" | "summary";
export type NotesJobStatus = "running" | "stopping" | "stopped" | "done" | "error" | "needs-transcript";
export type NotesTranscriptStatus = "checking" | "received" | "missing";

export interface NotesJob {
  key: string;
  enrollmentId: string;
  videoId: string;
  phase: NotesJobPhase;
  status: NotesJobStatus;
  label: string;
  done: number;
  total: number;
  transcript: NotesTranscriptStatus;
  transcriptChars: number;
  streamChars: number;
  lastActivityAt: number;
  startedAt: number;
  html: string;
  error?: string;
}

type Listener = (job: NotesJob | null) => void;

const listeners = new Set<Listener>();
let job: NotesJob | null = null;
/** Incremented on every startNotesJob call. A superseded run must not mutate
 * the newer job's global state (finish/patch/title/abortCtl) when its
 * in-flight chunk finally settles — see startNotesJob. */
let jobGeneration = 0;
let cancelRequested = false;
let abortCtl: AbortController | null = null;
let stalledAbort = false;
let lastEmit = 0;
let titleBefore = "";

function emit(force = false) {
  const now = Date.now();
  if (!force && now - lastEmit < 120) return;
  lastEmit = now;
  for (const fn of listeners) fn(job);
}

function patch(partial: Partial<NotesJob>, force = false) {
  if (!job) return;
  job = { ...job, ...partial };
  emit(force);
}

function setTitle(text: string | null) {
  if (typeof document === "undefined") return;
  if (text === null) {
    document.title = titleBefore || "StudyPlanner";
    return;
  }
  document.title = text;
}

function finish(status: NotesJobStatus, error?: string, generation?: number, ctl?: AbortController | null) {
  if (!job) return;
  // A stale run finishing late must not overwrite the current job's state.
  if (generation !== undefined && generation !== jobGeneration) return;
  const label =
    status === "done"
      ? "Notes complete ✓"
      : status === "stopped"
        ? "Stopped · partial notes saved"
        : status === "error"
          ? "Note generation failed"
          : status === "needs-transcript"
            ? "No transcript found for this video"
            : job.label;
  job = { ...job, status, error, label };
  emit(true);
  cancelRequested = false;
  if (!ctl || abortCtl === ctl) abortCtl = null;
  setTitle(null);
}

export function subscribeNotesJob(fn: Listener): () => void {
  listeners.add(fn);
  fn(job);
  return () => {
    listeners.delete(fn);
  };
}

export function getNotesJob(): NotesJob | null {
  return job;
}

export function stopNotesJob() {
  if (!job || (job.status !== "running" && job.status !== "stopping")) return;
  cancelRequested = true;
  try {
    abortCtl?.abort();
  } catch {}
  abortCtl = null;
  patch({ status: "stopping", label: "Stopping…" }, true);
}

export function dismissNotesJob() {
  if (job && (job.status === "running" || job.status === "stopping")) return;
  job = null;
  emit(true);
}

/** Transcript from the user's own Termux helper on this device (127.0.0.1). */
async function fetchLocalTranscript(videoId: string): Promise<string> {
  try {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 9000);
    try {
      const r = await fetch(`http://127.0.0.1:8765/transcript?video=${encodeURIComponent(videoId)}`, { signal: ctrl.signal });
      if (!r.ok) return "";
      const j = await r.json();
      return typeof j?.transcript === "string" && j.transcript.trim() ? j.transcript : "";
    } finally {
      window.clearTimeout(timer);
    }
  } catch {
    return "";
  }
}

export interface StartNotesOptions {
  enrollmentId: string;
  videoId: string;
  existingHtml?: string;
  language?: NotesLanguage;
  cleanHtml?: (raw: string) => string;
  /** Transcript pasted by the student. */
  transcript?: string;
  /** Write from the video's title, chapters and description when there is no transcript. */
  allowNoTranscript?: boolean;
  /** Continue an unfinished run; existingHtml must then hold only its finished parts. */
  resume?: NotesCheckpoint;
  /** Keenable web fact-checking for this generation run (device toggle). */
  useWebResearch?: boolean;
}

const MAX_CHUNK_RETRIES = 6;

function sleep(ms: number) {
  return new Promise<void>((r) => setTimeout(r, ms));
}

/** On Android the page is frozen in the background: wait until the app is visible again. */
async function pauseWhileHidden() {
  if (typeof document === "undefined") return;
  while (document.visibilityState === "hidden" && !cancelRequested) {
    await new Promise<void>((resolve) => {
      const onVis = () => {
        document.removeEventListener("visibilitychange", onVis);
        resolve();
      };
      document.addEventListener("visibilitychange", onVis);
    });
  }
}

function isRetryableError(err: unknown): boolean {
  if (cancelRequested) return false;
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  if (/abort/i.test(msg)) return false;
  const status = (err as { status?: number } | null)?.status;
  if (status) return status === 429 || status >= 500;
  const http = msg.match(/HTTP (\d{3})/);
  if (http) return http[1] === "429" || http[1].startsWith("5");
  return true; // network drops, stream resets, timeouts
}

export async function startNotesJob(opts: StartNotesOptions): Promise<void> {
  const key = `${opts.enrollmentId}:${opts.videoId}`;
  if (job && (job.status === "running" || job.status === "stopping")) {
    if (job.key === key && job.status === "running") return;
    stopNotesJob();
  }

  const clean = opts.cleanHtml || ((h: string) => h);
  const previousHtml = opts.existingHtml || "";
  // The student's own notes stay on top; only the AI blocks are regenerated.
  const ownHtml = opts.resume ? "" : extractOwnNotes(previousHtml);
  let savedHtml = previousHtml;
  const generation = ++jobGeneration;
  let myAbort = new AbortController();
  const isCurrent = () => generation === jobGeneration;
  const patchMine: typeof patch = (partial, force) => {
    if (isCurrent()) patch(partial, force);
  };
  cancelRequested = false;
  abortCtl = myAbort;
  const currentTitle = typeof document !== "undefined" ? document.title : "";
  if (currentTitle && !currentTitle.startsWith("⏳")) titleBefore = currentTitle;
  job = {
    key,
    enrollmentId: opts.enrollmentId,
    videoId: opts.videoId,
    phase: "transcript",
    status: "running",
    label: "Fetching lecture transcript…",
    done: 0,
    total: 1,
    transcript: "checking",
    transcriptChars: 0,
    streamChars: 0,
    lastActivityAt: Date.now(),
    startedAt: Date.now(),
    html: previousHtml,
  };
  const finishRun = (status: NotesJobStatus, error?: string) => {
    if (status !== "done" && hasNoteText(savedHtml)) {
      patchMine({ html: savedHtml }, true);
      // Resuming rewrites the part that was cut off, so its draft is not worth recovering.
      if (isCurrent() && (opts.resume || savedHtml !== previousHtml)) clearCourseNoteDraft(opts.enrollmentId, opts.videoId);
    }
    finish(status, error, generation, myAbort);
  };
  emit(true);

  try {
    let localTx = opts.transcript || "";
    if (!localTx && opts.resume?.ownTranscript) localTx = await loadTranscript(opts.enrollmentId, opts.videoId);
    if (!localTx && (!opts.resume || opts.resume.ownTranscript)) localTx = await fetchLocalTranscript(opts.videoId);
    let found = Boolean(localTx || opts.resume);
    if (!found && !opts.allowNoTranscript && isCurrent() && !cancelRequested) {
      found = Boolean((await getTranscriptSnippet(opts.videoId, 0)).snippet);
    }
    if (!isCurrent()) return;
    if (cancelRequested) {
      finishRun("stopped");
      return;
    }
    if (!found && !opts.allowNoTranscript) {
      patchMine({ transcript: "missing" });
      finishRun("needs-transcript");
      return;
    }
    // This run supersedes any recovered streaming draft for this video
    // (its content, if kept, is already in existingHtml/editor above).
    clearCourseNoteDraft(opts.enrollmentId, opts.videoId);
    if (!opts.resume) clearNoteModels(opts.enrollmentId, opts.videoId);
    patchMine(
      {
        transcript: found ? "received" : "missing",
        transcriptChars: localTx.length,
        phase: "writing",
        label: found ? "Transcript received · writing notes…" : "No transcript found · writing from video context…",
        lastActivityAt: Date.now(),
      },
      true
    );

    const resume = opts.resume;
    let chunkIndex: number | null = resume ? (resume.nextChunk < resume.totalChunks ? resume.nextChunk : null) : 0;
    let sectionOffset = resume?.sectionOffset ?? 1;
    let totalChunks = resume?.totalChunks ?? 0;
    let hasTranscript = Boolean(resume);
    let latestHtml = resume ? previousHtml : "";
    const models: string[] = resume ? readNoteModels(opts.enrollmentId, opts.videoId) : [];
    const recordModel = (meta: { provider?: string | null; model?: string | null }) => {
      const used = [meta.provider, meta.model].filter(Boolean).join(" · ");
      if (used && !models.includes(used)) models.push(used);
      writeNoteModels(opts.enrollmentId, opts.videoId, models);
    };

    while (chunkIndex !== null) {
      if (!isCurrent()) return;
      if (cancelRequested) break;
      patchMine(
        {
          label: totalChunks > 0 ? `Writing part ${chunkIndex + 1} / ${totalChunks}…` : "Writing part 1…",
          done: chunkIndex,
          total: Math.max(1, totalChunks),
        },
        true
      );
      setTitle(totalChunks > 0 ? `⏳ Notes ${chunkIndex + 1}/${totalChunks} · StudyPlanner` : "⏳ Writing notes · StudyPlanner");

      const runChunk = () =>
        new Promise<Awaited<ReturnType<typeof generateCompleteVideoNotes>>>((resolve, reject) => {
          let live = latestHtml;
          let painted = 0;
          let lastDraftAt = 0;
          let settled = false;
          let stallTimer: number | null = null;
          const settle = () => {
            settled = true;
            if (stallTimer) window.clearTimeout(stallTimer);
          };
          // A stream frozen by Android backgrounding never errors on its own: abort it.
          const armStall = () => {
            if (stallTimer) window.clearTimeout(stallTimer);
            stallTimer = window.setTimeout(() => {
              if (settled) return;
              stalledAbort = true;
              try {
                myAbort.abort();
              } catch {}
            }, 90000);
          };
          armStall();
          generateCompleteVideoNotesStream(
            opts.enrollmentId,
            opts.videoId,
            { chunkIndex: chunkIndex ?? 0, sectionOffset, transcript: localTx || undefined, existingHtml: latestHtml, language: opts.language, expectedChunks: hasTranscript ? totalChunks : undefined, useWebResearch: Boolean(opts.useWebResearch), signal: myAbort.signal },
            {
              onDelta: (d) => {
                armStall();
                live += d;
                painted += d.length;
                if (!job || !isCurrent()) return;
                job.streamChars += d.length;
                job.lastActivityAt = Date.now();
                // Persist the streaming partial locally (throttled) so an app
                // kill mid-chunk can recover it; cleared once the chunk saves.
                if (Date.now() - lastDraftAt >= 1000) {
                  lastDraftAt = Date.now();
                  writeCourseNoteDraft(opts.enrollmentId, opts.videoId, sanitizeHtml(ownHtml + live));
                }
                if (painted < 32) return; // batch tiny repaints
                painted = 0;
                patchMine({ html: sanitizeHtml(ownHtml + live) });
              },
              onReset: () => {
                armStall();
                live = latestHtml;
                painted = 0;
                patchMine({ html: sanitizeHtml(ownHtml + live) });
              },
              onDone: (final) => {
                settle();
                resolve(final);
              },
            }
          ).catch((e) => {
            settle();
            reject(e);
          });
        });

      let res: Awaited<ReturnType<typeof generateCompleteVideoNotes>> | null = null;
      let retries = 0;
      while (!res) {
        if (!isCurrent()) return;
        if (cancelRequested) break;
        try {
          res = await runChunk();
        } catch (err) {
          const retryable = stalledAbort || isRetryableError(err);
          stalledAbort = false;
          if (!retryable || retries >= MAX_CHUNK_RETRIES) throw err;
          retries += 1;
          myAbort = new AbortController();
          abortCtl = myAbort;
          patchMine(
            { label: `Connection lost · retrying (${retries}/${MAX_CHUNK_RETRIES})…`, lastActivityAt: Date.now() },
            true
          );
          await pauseWhileHidden();
          await sleep(Math.min(30000, 2000 * 2 ** (retries - 1)));
        }
      }
      if (!res) break;

      latestHtml = clean(res.contentHtml || latestHtml);
      hasTranscript = Boolean(res.hasTranscript);
      totalChunks = Number(res.totalChunks || 1);
      sectionOffset = Number(res.nextSectionNumber || sectionOffset + 1);
      const nextIdx = res.nextChunkIndex;
      patchMine(
        {
          html: ownHtml + latestHtml,
          done: nextIdx === null || nextIdx === undefined ? totalChunks : nextIdx,
          total: totalChunks,
          label: res.coverageLabel ? `Covered ${res.coverageLabel}` : `Part ${chunkIndex + 1} done`,
          lastActivityAt: Date.now(),
        },
        true
      );
      notifyCourseNoteUpdated(opts.enrollmentId, opts.videoId, ownHtml + latestHtml, {
        ts: res.updatedAt ? Date.parse(res.updatedAt) : undefined,
        localOnly: true,
      });
      const firstSave = savedHtml === previousHtml;
      savedHtml = ownHtml + latestHtml;
      if (hasTranscript) {
        if (firstSave && !resume) await storeTranscript(opts.enrollmentId, opts.videoId, localTx || null);
        writeCheckpoint(opts.enrollmentId, opts.videoId, {
          nextChunk: typeof nextIdx === "number" ? nextIdx : totalChunks,
          totalChunks,
          sectionOffset,
          language: opts.language ?? "english",
          ownTranscript: Boolean(localTx),
        });
      } else {
        clearCheckpoint(opts.enrollmentId, opts.videoId);
      }
      recordModel(res);
      clearCourseNoteDraft(opts.enrollmentId, opts.videoId);
      chunkIndex = typeof nextIdx === "number" ? nextIdx : null;
    }

    if (!cancelRequested && hasTranscript && latestHtml) {
      patchMine(
        { phase: "summary", label: "Adding Quick Revision & Exam Summary…", done: totalChunks, total: totalChunks + 1 },
        true
      );
      setTitle("⏳ Adding exam summary · StudyPlanner");
      let fin: Awaited<ReturnType<typeof generateCompleteVideoNotes>> | null = null;
      let finRetries = 0;
      while (!fin) {
        if (!isCurrent()) return;
        if (cancelRequested) break;
        try {
          fin = await generateCompleteVideoNotes(opts.enrollmentId, opts.videoId, {
            chunkIndex: totalChunks,
            sectionOffset,
            finalize: true,
            transcript: localTx || undefined,
            existingHtml: latestHtml,
            language: opts.language,
          });
        } catch (err) {
          if (!isRetryableError(err) || finRetries >= MAX_CHUNK_RETRIES) throw err;
          finRetries += 1;
          patchMine({ label: `Connection lost · retrying summary (${finRetries}/${MAX_CHUNK_RETRIES})…`, lastActivityAt: Date.now() }, true);
          await pauseWhileHidden();
          await sleep(Math.min(30000, 2000 * 2 ** (finRetries - 1)));
        }
      }
      if (fin) {
        const finalHtml = ownHtml + clean(fin.contentHtml || latestHtml);
        patchMine({ html: finalHtml, lastActivityAt: Date.now() }, true);
        notifyCourseNoteUpdated(opts.enrollmentId, opts.videoId, finalHtml, {
          ts: fin.updatedAt ? Date.parse(fin.updatedAt) : undefined,
          localOnly: true,
        });
        recordModel(fin);
        clearCheckpoint(opts.enrollmentId, opts.videoId);
        clearCourseNoteDraft(opts.enrollmentId, opts.videoId);
      }
    }

    finishRun(cancelRequested ? "stopped" : "done");
  } catch (err) {
    const aborted =
      cancelRequested ||
      (err instanceof DOMException && err.name === "AbortError") ||
      (err instanceof Error && /abort/i.test(`${err.name} ${err.message}`));
    if (aborted) finishRun("stopped");
    else finishRun("error", err instanceof Error ? err.message : "Could not generate AI lecture notes.");
  }
}
