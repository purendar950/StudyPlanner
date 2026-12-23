"use client";

/**
 * Background notes-generation job.
 *
 * Lives at module scope (not inside a React component), so switching tabs,
 * videos or routes inside the SPA never kills a running generation.
 * Components subscribe for progress; the job itself keeps streaming,
 * updating the editor cache and the course note in localStorage.
 */

import { sanitizeHtml } from "./sanitize-html";
import {
  generateCompleteVideoNotes,
  generateCompleteVideoNotesStream,
  notifyCourseNoteUpdated,
} from "./courses-client";

export type NotesJobPhase = "transcript" | "writing" | "summary";
export type NotesJobStatus = "running" | "stopping" | "stopped" | "done" | "error";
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
let cancelRequested = false;
let abortCtl: AbortController | null = null;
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

function finish(status: NotesJobStatus, error?: string) {
  if (!job) return;
  const label =
    status === "done"
      ? "Notes complete ✓"
      : status === "stopped"
        ? "Stopped · partial notes saved"
        : status === "error"
          ? "Note generation failed"
          : job.label;
  job = { ...job, status, error, label };
  emit(true);
  cancelRequested = false;
  abortCtl = null;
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
  cleanHtml?: (raw: string) => string;
}

export async function startNotesJob(opts: StartNotesOptions): Promise<void> {
  const key = `${opts.enrollmentId}:${opts.videoId}`;
  if (job && (job.status === "running" || job.status === "stopping")) {
    if (job.key === key && job.status === "running") return;
    stopNotesJob();
  }

  const clean = opts.cleanHtml || ((h: string) => h);
  cancelRequested = false;
  abortCtl = new AbortController();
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
    html: opts.existingHtml || "",
  };
  emit(true);

  try {
    const localTx = await fetchLocalTranscript(opts.videoId);
    if (cancelRequested) {
      finish("stopped");
      return;
    }
    patch(
      {
        transcript: localTx ? "received" : "missing",
        transcriptChars: localTx.length,
        phase: "writing",
        label: localTx ? "Transcript received · writing notes…" : "No transcript found · writing from video context…",
        lastActivityAt: Date.now(),
      },
      true
    );

    let chunkIndex: number | null = 0;
    let sectionOffset = 1;
    let totalChunks = 0;
    let hasTranscript = false;
    let latestHtml = job?.html || "";

    while (chunkIndex !== null) {
      if (cancelRequested) break;
      patch(
        {
          label: totalChunks > 0 ? `Writing part ${chunkIndex + 1} / ${totalChunks}…` : "Writing part 1…",
          done: chunkIndex,
          total: Math.max(1, totalChunks),
        },
        true
      );
      setTitle(totalChunks > 0 ? `⏳ Notes ${chunkIndex + 1}/${totalChunks} · StudyPlanner` : "⏳ Writing notes · StudyPlanner");

      let live = latestHtml;
      let painted = 0;
      const res = await new Promise<Awaited<ReturnType<typeof generateCompleteVideoNotes>>>((resolve, reject) => {
        generateCompleteVideoNotesStream(
          opts.enrollmentId,
          opts.videoId,
          { chunkIndex: chunkIndex ?? 0, sectionOffset, transcript: localTx || undefined, signal: abortCtl?.signal },
          {
            onDelta: (d) => {
              live += d;
              painted += d.length;
              if (!job) return;
              job.streamChars += d.length;
              job.lastActivityAt = Date.now();
              if (painted < 32) return; // batch tiny repaints
              painted = 0;
              patch({ html: sanitizeHtml(live) });
            },
            onDone: (final) => resolve(final),
          }
        ).catch(reject);
      });

      latestHtml = clean(res.contentHtml || latestHtml);
      hasTranscript = Boolean(res.hasTranscript);
      totalChunks = Number(res.totalChunks || 1);
      sectionOffset = Number(res.nextSectionNumber || sectionOffset + 1);
      const nextIdx = res.nextChunkIndex;
      patch(
        {
          html: latestHtml,
          done: nextIdx === null || nextIdx === undefined ? totalChunks : nextIdx,
          total: totalChunks,
          label: res.coverageLabel ? `Covered ${res.coverageLabel}` : `Part ${chunkIndex + 1} done`,
          lastActivityAt: Date.now(),
        },
        true
      );
      notifyCourseNoteUpdated(opts.enrollmentId, opts.videoId, latestHtml);
      chunkIndex = typeof nextIdx === "number" ? nextIdx : null;
    }

    if (!cancelRequested && hasTranscript && latestHtml) {
      patch(
        { phase: "summary", label: "Adding Quick Revision & Exam Summary…", done: totalChunks, total: totalChunks + 1 },
        true
      );
      setTitle("⏳ Adding exam summary · StudyPlanner");
      const fin = await generateCompleteVideoNotes(opts.enrollmentId, opts.videoId, {
        chunkIndex: totalChunks,
        sectionOffset,
        finalize: true,
        transcript: localTx || undefined,
      });
      const finalHtml = clean(fin.contentHtml || latestHtml);
      patch({ html: finalHtml, lastActivityAt: Date.now() }, true);
      notifyCourseNoteUpdated(opts.enrollmentId, opts.videoId, finalHtml);
    }

    finish(cancelRequested ? "stopped" : "done");
  } catch (err) {
    const aborted =
      cancelRequested ||
      (err instanceof DOMException && err.name === "AbortError") ||
      (err instanceof Error && /abort/i.test(`${err.name} ${err.message}`));
    if (aborted) finish("stopped");
    else finish("error", err instanceof Error ? err.message : "Could not generate AI lecture notes.");
  }
}
