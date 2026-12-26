"use client";

import { LectureReview, type View } from "./LectureReview";
import { sanitizeHtml } from "@/lib/sanitize-html";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDownUp,
  Bold,
  Check,
  Clock,
  Copy,
  Eraser,
  Globe,
  Heading2,
  Italic,
  List,
  ListOrdered,
  Loader2,
  MoreHorizontal,
  NotebookPen,
  RotateCcw,
  Save,
  Sparkles,
  Square,
  Trash2,
  Underline,
  X,
} from "lucide-react";
import { getActiveProviderLabel } from "@/lib/ai-client";
import { loadWebResearchEnabled, saveWebResearchEnabled } from "@/lib/web-research";
import {
  backupNote,
  hasNoteBackup,
  hasNoteText,
  NOTES_LANGUAGES,
  readNotesLanguage,
  restoreNoteBackup,
  writeNotesLanguage,
  type NotesLanguage,
} from "@/lib/course-note-versions";
import {
  clearCourseNoteDraft,
  clearNoteModels,
  courseNoteCacheKey,
  formatStoredCourseNote,
  getCourseNote,
  notifyCourseNoteUpdated,
  parseStoredCourseNote,
  pickLoadedCourseNote,
  readCourseNoteDraft,
  readNoteModels,
  saveCourseNote,
  type StoredCourseNote,
} from "@/lib/courses-client";
import { parseTimestampSec } from "@/lib/note-timestamp";
import {
  collectNoteStamps,
  followScrollTop,
  isOffsetVisible,
  noteOffsetAt,
  readFollowVideo,
  writeFollowVideo,
} from "@/lib/notes-follow";
import { parsePastedTranscript } from "@/lib/pasted-transcript";
import { clearCheckpoint, readCheckpoint, resumableNote } from "@/lib/notes-resume";
import {
  dismissNotesJob,
  NotesJob,
  startNotesJob,
  type StartNotesOptions,
  stopNotesJob,
  subscribeNotesJob,
} from "@/lib/notes-job";

const FOLLOW_QUIET_MS = 5000;

const CP1252_EXTRA: Record<string, number> = {
  "\u20ac": 0x80, "\u201a": 0x82, "\u0192": 0x83, "\u201e": 0x84, "\u2026": 0x85,
  "\u2020": 0x86, "\u2021": 0x87, "\u02c6": 0x88, "\u2030": 0x89, "\u0160": 0x8a,
  "\u2039": 0x8b, "\u0152": 0x8c, "\u017d": 0x8e, "\u2018": 0x91, "\u2019": 0x92,
  "\u201c": 0x93, "\u201d": 0x94, "\u2022": 0x95, "\u2013": 0x96, "\u2014": 0x97,
  "\u02dc": 0x98, "\u2122": 0x99, "\u0161": 0x9a, "\u203a": 0x9b, "\u0153": 0x9c,
  "\u017e": 0x9e, "\u0178": 0x9f,
};
const MOJIBAKE_RE = /[\u00c2\u00c3\u00e2\u00e0\u00f0][\u0080-\u00ff\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u0192\u02c6\u02dc\u2013-\u203a\u20ac\u2122]+/g;

function fixMojibake(text: string): string {
  if (!text || !/[\u00c2\u00c3\u00e2\u00e0\u00f0]/.test(text)) return text;
  const decoder = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8", { fatal: true }) : null;
  if (!decoder) return text;
  return text.replace(MOJIBAKE_RE, (seg) => {
    const bytes = new Uint8Array(seg.length);
    for (let i = 0; i < seg.length; i++) {
      const ch = seg[i];
      const code = seg.charCodeAt(i);
      if (code <= 0xff) {
        bytes[i] = code;
      } else if (CP1252_EXTRA[ch] !== undefined) {
        bytes[i] = CP1252_EXTRA[ch];
      } else {
        return seg;
      }
    }
    try {
      return decoder.decode(bytes) || seg;
    } catch {
      return seg;
    }
  });
}

function cleanLoadedNoteHtml(raw: string): string {
  if (!raw) return "";
  const tidied = fixMojibake(raw)
    .replace(/^\s*```(?:html|md|markdown)?\s*(?:<br\s*\/?>)?\s*/i, "")
    .replace(/\s*(?:<br\s*\/?>)?\s*```\s*$/i, "")
    .replace(/<p>\s*```(?:html|md|markdown)?\s*<\/p>/gi, "")
    .replace(/>\s*\r?\n\s*</g, "><")
    .replace(/<p>\s*(?:&nbsp;|<br\s*\/?>)?\s*<\/p>/gi, "")
    .trim();
  const sanitized = sanitizeHtml(tidied);
  if (typeof window === "undefined" || !sanitized.includes("<table")) return sanitized;
  try {
    const doc = new DOMParser().parseFromString(sanitized, "text/html");
    for (const tbl of Array.from(doc.querySelectorAll("table"))) {
      if (tbl.closest(".sp-note-table-wrap")) continue;
      const wrap = doc.createElement("div");
      wrap.className = "sp-note-table-wrap";
      tbl.parentNode?.insertBefore(wrap, tbl);
      wrap.appendChild(tbl);
    }
    return doc.body.innerHTML;
  } catch {
    return sanitized;
  }
}

function fmtTag(secTotal: number): string {
  const t = Math.max(0, Math.floor(secTotal || 0));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  return h > 0
    ? `[${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}]`
    : `[${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}]`;
}

function readLocalNote(enrollmentId: string, videoId: string): StoredCourseNote {
  try {
    return typeof window !== "undefined"
      ? parseStoredCourseNote(localStorage.getItem(courseNoteCacheKey(enrollmentId, videoId)))
      : { html: "", ts: 0 };
  } catch {
    return { html: "", ts: 0 };
  }
}

function writeLocalNote(
  enrollmentId: string,
  videoId: string,
  html: string,
  ts: number = Date.now(),
  localOnly = false
): boolean {
  try {
    if (typeof window !== "undefined") {
      localStorage.setItem(courseNoteCacheKey(enrollmentId, videoId), formatStoredCourseNote(html, ts, localOnly));
      return true;
    }
  } catch {}
  return false;
}

/** Transcript from the user's own Termux helper on this device (127.0.0.1). */
export function NotesTab({
  enrollmentId,
  videoId,
  videoTitle = "",
  activeChapter = "",
  isPaid = false,
  currentTimeSec = 0,
  onGetTimestamp,
  onSeekTo,
}: {
  enrollmentId: string;
  videoId: string;
  isPaid?: boolean;
  videoTitle?: string;
  activeChapter?: string;
  currentTimeSec?: number;
  onGetTimestamp: () => number;
  onSeekTo: (seconds: number) => void;
}) {
  const [view, setView] = useState<View>("Complete");
  const [initialView, setInitialView] = useState<View>("Complete");
  const [format, setFormat] = useState(false);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);
  const loadedRef = useRef(false);
  const lastJobHtmlRef = useRef("");
  const lastTouchedRef = useRef(0);
  const [followVideo, setFollowVideo] = useState(true);
  const [followPaused, setFollowPaused] = useState(false);

  const [status, setStatus] = useState<"loading" | "idle" | "saving" | "saved" | "error">("loading");
  const [started, setStarted] = useState(false);
  const [htmlState, setHtmlState] = useState("");
  const [copied, setCopied] = useState(false);
  const [aiJob, setAiJob] = useState<NotesJob | null>(null);
  const [, setJobTick] = useState(0);
  const [confirmClear, setConfirmClear] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmGenerate, setConfirmGenerate] = useState(false);
  const [generateError, setGenerateError] = useState("");
  const [language, setLanguage] = useState<NotesLanguage>("english");
  const startingRef = useRef(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [recoveredDraft, setRecoveredDraft] = useState("");
  const [noteLocalOnly, setNoteLocalOnly] = useState(false);
  const [storageError, setStorageError] = useState(false);
  // Device-local toggle: let AI notes fact-check unclear details via Keenable web search.
  const [webResearch, setWebResearch] = useState(false);
  useEffect(() => {
    setWebResearch(loadWebResearchEnabled());
  }, []);
  const toggleWebResearch = useCallback(() => {
    setWebResearch((cur) => {
      const next = !cur;
      saveWebResearchEnabled(next);
      return next;
    });
  }, []);
  const localOnlyRef = useRef(false);
  const setLocalOnly = useCallback((v: boolean) => {
    localOnlyRef.current = v;
    setNoteLocalOnly(v);
  }, []);
  const baseLoadedHtmlRef = useRef("");

  const persistNow = useCallback(
    async (html: string, eid = enrollmentId, vid = videoId, syncLocal = false) => {
      // Local-only (AI-generated) notes never touch the server.
      if (!syncLocal && localOnlyRef.current && eid === enrollmentId && vid === videoId) {
        if (!writeLocalNote(eid, vid, html, Date.now(), true)) {
          setStorageError(true);
          setStatus("error");
          return;
        }
        setStorageError(false);
        dirtyRef.current = false;
        setStatus("saved");
        window.setTimeout(() => setStatus((s) => (s === "saved" ? "idle" : s)), 2000);
        return;
      }
      const wroteLocal = writeLocalNote(eid, vid, html, Date.now(), syncLocal);
      if (html.length > 500_000) {
        setStorageError(!wroteLocal);
        setStatus("error");
        return;
      }
      setStorageError(!wroteLocal);
      setStatus("saving");
      try {
        const saved = await saveCourseNote(eid, vid, html);
        // An older save must never overwrite edits made while the request was pending.
        if (editorRef.current && editorRef.current.innerHTML !== html) return;
        if (!syncLocal && localOnlyRef.current) return;
        if (syncLocal) setLocalOnly(false);
        dirtyRef.current = false;
        setStorageError(false);
        // Align the local timestamp to the server's updated_at so later
        // local-vs-server precedence compares the same clock.
        const savedTs = saved.updatedAt ? Date.parse(saved.updatedAt) : NaN;
        writeLocalNote(eid, vid, html, Number.isFinite(savedTs) ? savedTs : Date.now());
        setStatus("saved");
        window.setTimeout(() => setStatus((s) => (s === "saved" ? "idle" : s)), 2000);
      } catch {
        setStatus("error");
      }
    },
    [enrollmentId, videoId, setLocalOnly]
  );

  useEffect(() => {
    let alive = true;
    loadedRef.current = false;
    dirtyRef.current = false;

    const localNote = readLocalNote(enrollmentId, videoId);
    setLocalOnly(localNote.localOnly === true);
    setRecoveredDraft("");
    setView("Complete");
    setConfirmGenerate(false);
    setGenerateError("");
    const cached = cleanLoadedNoteHtml(localNote.html);
    const hasCachedText = cached.replace(/<[^>]*>/g, "").trim().length > 0;
    if (hasCachedText) {
      setHtmlState(cached);
      setStarted(true);
      if (editorRef.current) editorRef.current.innerHTML = cached;
    } else {
      setHtmlState("");
      setStarted(false);
    }

    setStatus("loading");
    void getCourseNote(enrollmentId, videoId)
      .then((res) => {
        if (!alive) return;
        const remote = cleanLoadedNoteHtml(res.contentHtml || "");
        // Newer local copy wins over a stale server copy (offline edits) and is
        // re-saved below; otherwise the server copy wins and refreshes the cache.
        const picked = dirtyRef.current
          ? { html: editorRef.current?.innerHTML || cached, source: "local" as const }
          : pickLoadedCourseNote({ html: cached, ts: localNote.ts }, remote, res.updatedAt);
        const finalHtml = picked.html;
        const hasFinal = finalHtml.replace(/<[^>]*>/g, "").trim().length > 0;
        setHtmlState(finalHtml);
        setStarted(hasFinal);
        if (picked.source === "remote") {
          const remoteTs = res.updatedAt ? Date.parse(res.updatedAt) : NaN;
          writeLocalNote(enrollmentId, videoId, remote, Number.isFinite(remoteTs) ? remoteTs : Date.now());
        } else if (!dirtyRef.current && finalHtml !== remote) {
          void persistNow(finalHtml);
        }
        if (editorRef.current && !dirtyRef.current) {
          editorRef.current.innerHTML = finalHtml;
        }
        // Recover a streaming draft left by an interrupted generation (app
        // killed mid-chunk). Shown for review but NOT auto-saved — it may
        // end mid-sentence; Keep & save / Discard / editing decides its fate.
        if (!dirtyRef.current) {
          const draft = readCourseNoteDraft(enrollmentId, videoId);
          const draftHtml = cleanLoadedNoteHtml(draft.html);
          const remoteTs = res.updatedAt ? Date.parse(res.updatedAt) : NaN;
          const threshold = Math.max(localNote.ts, Number.isFinite(remoteTs) ? remoteTs : 0);
          const draftTextLen = draftHtml.replace(/<[^>]*>/g, "").trim().length;
          const finalTextLen = finalHtml.replace(/<[^>]*>/g, "").trim().length;
          if (draft.html && draft.ts > threshold && draftHtml !== finalHtml && draftTextLen > finalTextLen) {
            baseLoadedHtmlRef.current = finalHtml;
            setRecoveredDraft(draftHtml);
            setHtmlState(draftHtml);
            setStarted(true);
            if (editorRef.current) editorRef.current.innerHTML = draftHtml;
          }
        }
        loadedRef.current = true;
        setStatus("idle");
      })
      .catch(() => {
        if (!alive) return;
        loadedRef.current = true;
        setStatus(hasCachedText ? "idle" : "error");
      });

    return () => {
      alive = false;
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (dirtyRef.current && editorRef.current) {
        const latest = editorRef.current.innerHTML;
        writeLocalNote(enrollmentId, videoId, latest, Date.now(), localOnlyRef.current);
        if (!localOnlyRef.current) void saveCourseNote(enrollmentId, videoId, latest).catch(() => {});
      }
    };
  }, [enrollmentId, videoId, persistNow, setLocalOnly]);

  useEffect(() => {
    if (started && editorRef.current && editorRef.current.innerHTML !== htmlState) {
      editorRef.current.innerHTML = htmlState;
    }
  }, [started, htmlState]);

  useEffect(() => {
    const onExternalUpdate = (ev: Event) => {
      const detail = (ev as CustomEvent<{ enrollmentId: string; videoId: string; contentHtml: string }>).detail;
      if (!detail || detail.enrollmentId !== enrollmentId || detail.videoId !== videoId) return;
      const next = cleanLoadedNoteHtml(detail.contentHtml || "");
      setLocalOnly(readLocalNote(enrollmentId, videoId).localOnly === true);
      setHtmlState(next);
      setStarted(next.replace(/<[^>]*>/g, "").trim().length > 0);
      dirtyRef.current = false;
      if (editorRef.current) editorRef.current.innerHTML = next;
    };
    window.addEventListener("sp-course-note-updated", onExternalUpdate);
    return () => window.removeEventListener("sp-course-note-updated", onExternalUpdate);
  }, [enrollmentId, videoId, setLocalOnly]);

  useEffect(() => setLanguage(readNotesLanguage()), []);
  useEffect(() => setFollowVideo(readFollowVideo()), []);
  useEffect(() => setFollowPaused(false), [videoId]);

  useEffect(() => subscribeNotesJob(setAiJob), []);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
        setConfirmClear(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [menuOpen]);

  const aiBusy = aiJob?.status === "running" || aiJob?.status === "stopping";
  const aiNotesBusy = Boolean(aiBusy);
  const writingThisNote = aiNotesBusy && aiJob?.videoId === videoId;

  useEffect(() => {
    if (!aiBusy) return;
    const t = window.setInterval(() => setJobTick((x) => x + 1), 1000);
    return () => window.clearInterval(t);
  }, [aiBusy]);

  // Live preview of the streaming note; completed parts also arrive via sp-course-note-updated.
  useEffect(() => {
    if (!aiJob || aiJob.videoId !== videoId || aiJob.html === lastJobHtmlRef.current) return;
    lastJobHtmlRef.current = aiJob.html;
    if (aiJob.html.replace(/<[^>]*>/g, "").trim().length > 0) setStarted(true);
    setHtmlState(aiJob.html);
    const ed = editorRef.current;
    if (ed && document.activeElement !== ed) {
      const top = ed.scrollTop;
      const atBottom = ed.scrollHeight - top - ed.clientHeight < 80;
      ed.innerHTML = aiJob.html;
      ed.scrollTop = atBottom ? ed.scrollHeight : top;
    }
  }, [aiJob, videoId]);

  useEffect(() => {
    if (!aiJob || aiJob.videoId !== videoId) return;
    if (aiJob.status === "done" || aiJob.status === "stopped" || aiJob.status === "error" || aiJob.status === "needs-transcript") {
      // A run that saved nothing leaves the previous note, and its sync mode, in place.
      setLocalOnly(readLocalNote(enrollmentId, videoId).localOnly === true);
    }
    if (aiJob.status === "done") {
      setStatus("saved");
      window.setTimeout(() => setStatus((s) => (s === "saved" ? "idle" : s)), 2200);
    } else if (aiJob.status === "error") {
      setStatus("error");
    }
  }, [aiJob, enrollmentId, videoId, setLocalOnly]);

  const followTo = useCallback((sec: number) => {
    const editor = editorRef.current;
    if (!editor) return;
    const offset = noteOffsetAt(collectNoteStamps(editor), sec);
    if (offset === null) return;
    const top = followScrollTop(offset, editor.scrollTop, editor.clientHeight, editor.scrollHeight);
    if (top === null) return;
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    editor.scrollTo?.({ top, behavior: reduceMotion ? "auto" : "smooth" });
  }, []);

  // Keep the part being taught in view. Once the student scrolls or types, wait until that part is on screen again.
  useEffect(() => {
    const editor = editorRef.current;
    if (view !== "Complete" || !followVideo || !started || writingThisNote || !editor) return;
    if (Date.now() - lastTouchedRef.current < FOLLOW_QUIET_MS) return;
    if (followPaused) {
      const offset = noteOffsetAt(collectNoteStamps(editor), currentTimeSec);
      if (offset === null || !isOffsetVisible(offset, editor.scrollTop, editor.clientHeight)) return;
      setFollowPaused(false);
    }
    followTo(currentTimeSec);
  }, [currentTimeSec, followVideo, followPaused, started, writingThisNote, followTo, view]);

  const pauseFollow = () => {
    lastTouchedRef.current = Date.now();
    if (followVideo) setFollowPaused(true);
  };

  const resumeFollow = () => {
    lastTouchedRef.current = 0;
    setFollowPaused(false);
    followTo(onGetTimestamp());
  };

  const toggleFollow = () => {
    const next = !followVideo;
    setFollowVideo(next);
    writeFollowVideo(next);
    if (next) resumeFollow();
  };

  const beginJob = async (current: string, opts: Partial<StartNotesOptions>) => {
    setConfirmGenerate(false);
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (dirtyRef.current) {
      startingRef.current = true;
      await persistNow(current);
      startingRef.current = false;
    }
    dirtyRef.current = false;
    setRecoveredDraft("");
    // AI-generated notes are kept only on this device (never server-saved).
    setLocalOnly(true);
    setView(initialView);
    setFormat(false);
    void startNotesJob({
      enrollmentId,
      videoId,
      existingHtml: current,
      language,
      cleanHtml: cleanLoadedNoteHtml,
      ...opts,
      useWebResearch: webResearch,
    });
  };

  const handleGenerateFullNotes = async (opts: Pick<StartNotesOptions, "transcript" | "allowNoTranscript"> = {}) => {
    if (aiNotesBusy || startingRef.current || status === "loading") return;
    const current = editorRef.current?.innerHTML ?? htmlState;
    setGenerateError("");
    try {
      backupNote(enrollmentId, videoId, { html: current, ts: Date.now(), localOnly: localOnlyRef.current });
    } catch (err) {
      setGenerateError(err instanceof Error ? err.message : "Could not back up your current notes.");
      return;
    }
    await beginJob(current, opts);
  };

  const checkpoint = isPaid && !aiNotesBusy && status !== "loading" ? readCheckpoint(enrollmentId, videoId) : null;
  const canResume = useMemo(
    () => Boolean(checkpoint && !recoveredDraft && resumableNote(htmlState, checkpoint) !== null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [htmlState, recoveredDraft, checkpoint?.nextChunk, checkpoint?.sectionOffset]
  );

  const handleResume = async () => {
    if (aiNotesBusy || startingRef.current || !checkpoint) return;
    const finished = resumableNote(editorRef.current?.innerHTML ?? htmlState, checkpoint);
    if (finished === null) return;
    setGenerateError("");
    await beginJob(finished, { resume: checkpoint, language: checkpoint.language });
  };

  const needsTranscript = aiJob?.status === "needs-transcript" && aiJob.videoId === videoId && (
    <TranscriptPrompt
      onUse={(transcript) => void handleGenerateFullNotes({ transcript })}
      onSkip={() => void handleGenerateFullNotes({ allowNoTranscript: true })}
      onCancel={dismissNotesJob}
    />
  );

  const restorePreviousVersion = () => {
    const current = { html: editorRef.current?.innerHTML ?? htmlState, ts: Date.now(), localOnly: localOnlyRef.current };
    let previous: StoredCourseNote | null = null;
    try {
      previous = restoreNoteBackup(enrollmentId, videoId, current);
    } catch {
      setGenerateError("Could not restore the previous version because browser storage is full. Nothing was changed.");
    }
    if (!previous) return;
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const html = cleanLoadedNoteHtml(previous.html);
    dismissNotesJob();
    clearCourseNoteDraft(enrollmentId, videoId);
    clearNoteModels(enrollmentId, videoId);
    clearCheckpoint(enrollmentId, videoId);
    setRecoveredDraft("");
    setLocalOnly(previous.localOnly === true);
    setHtmlState(html);
    if (editorRef.current) editorRef.current.innerHTML = html;
    void persistNow(html);
  };

  const readingModeSelect = (
    <select aria-label="Open generated notes in" value={initialView}
      onChange={event => setInitialView(event.target.value as View)}
      style={{padding:"5px 8px",fontSize:12,borderRadius:8,border:"1px solid var(--border)",background:"var(--surface-2)",color:"var(--text)"}}>
      <option value="Complete">Complete notes</option>
      <option value="Exam">Exam focus</option>
      <option value="One-liners">Last-minute one-liners</option>
    </select>
  );
  const languageSelect = (
    <select
      aria-label="AI notes language"
      value={language}
      onChange={(e) => {
        const next = e.target.value as NotesLanguage;
        setLanguage(next);
        writeNotesLanguage(next);
      }}
      style={{
        padding: "5px 8px",
        borderRadius: 8,
        border: "1px solid var(--border)",
        background: "var(--surface-2)",
        color: "var(--text)",
        fontSize: 12,
      }}
    >
      {NOTES_LANGUAGES.map((l) => (
        <option key={l.id} value={l.id}>
          {l.label}
        </option>
      ))}
    </select>
  );

  const scheduleSave = (html: string) => {
    setHtmlState(html);
    dirtyRef.current = true;
    // A manual edit supersedes any recovered streaming draft.
    clearCourseNoteDraft(enrollmentId, videoId);
    setRecoveredDraft("");
    const wroteLocal = writeLocalNote(enrollmentId, videoId, html, Date.now(), localOnlyRef.current);
    setStorageError(!wroteLocal);
    if (!wroteLocal && localOnlyRef.current) {
      setStatus("error");
    }
    if (!loadedRef.current) return;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      void persistNow(html);
    }, 1000);
  };

  const discardRecoveredDraft = () => {
    clearCourseNoteDraft(enrollmentId, videoId);
    setRecoveredDraft("");
    const base = baseLoadedHtmlRef.current;
    setHtmlState(base);
    setStarted(base.replace(/<[^>]*>/g, "").trim().length > 0);
    if (editorRef.current) editorRef.current.innerHTML = base;
  };
  const keepRecoveredDraft = () => {
    const html = recoveredDraft;
    clearCourseNoteDraft(enrollmentId, videoId);
    setRecoveredDraft("");
    // Drafts come from AI generation, which is local-only: keep on device.
    setLocalOnly(true);
    if (html) {
      if (!writeLocalNote(enrollmentId, videoId, html, Date.now(), true)) {
        setStorageError(true);
        setStatus("error");
        return;
      }
      setStorageError(false);
      dirtyRef.current = false;
      setStatus("saved");
      window.setTimeout(() => setStatus((s) => (s === "saved" ? "idle" : s)), 2000);
    }
  };
  const execFmt = (cmd: string, val?: string) => {
    if (writingThisNote) return;
    editorRef.current?.focus();
    try {
      document.execCommand(cmd, false, val);
      if (editorRef.current) scheduleSave(editorRef.current.innerHTML);
    } catch {}
  };

  const insertTimestamp = () => {
    const tag = fmtTag(onGetTimestamp());
    const editor = editorRef.current;
    if (!editor || writingThisNote) return;
    editor.focus();

    const tsNode = document.createElement("strong");
    tsNode.setAttribute("data-timestamp", tag);
    tsNode.style.color = "#34d399";
    tsNode.style.cursor = "pointer";
    tsNode.style.fontFamily = "monospace";
    tsNode.style.background = "rgba(16,185,129,0.14)";
    tsNode.style.padding = "1px 6px";
    tsNode.style.borderRadius = "6px";
    tsNode.textContent = tag;

    const spaceAfter = document.createTextNode("\u00A0");
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && editor.contains(sel.anchorNode)) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      range.insertNode(spaceAfter);
      range.insertNode(tsNode);
      range.setStartAfter(spaceAfter);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    } else {
      editor.appendChild(document.createTextNode(" "));
      editor.appendChild(tsNode);
      editor.appendChild(spaceAfter);
    }
    scheduleSave(editor.innerHTML);
  };

  const addPersonal = (message: string, sec: number) => {
    const editor = editorRef.current;
    if (!editor || writingThisNote) return;
    const p = document.createElement("p");
    p.className = "sp-note-personal";
    const time = document.createElement("strong");
    time.dataset.timestamp = fmtTag(sec);
    time.textContent = fmtTag(sec);
    p.append(time, document.createTextNode(" " + message));
    editor.prepend(p);
    pauseFollow();
    editor.scrollTop = 0;
    scheduleSave(editor.innerHTML);
  };

  const handleEditorClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement | null;
    if (!el) return;
    const tsEl = el.closest("[data-timestamp]") as HTMLElement | null;
    const raw = tsEl?.dataset.timestamp || el.textContent?.match(/\[(?:\d{1,2}:)?\d{2}:\d{2}\]/)?.[0] || "";
    if (!raw) return;
    const sec = parseTimestampSec(raw);
    if (sec !== null) {
      e.preventDefault();
      setFollowPaused(false);
      onSeekTo(sec);
    }
  };

  const copyNotesText = async () => {
    const plain = (editorRef.current?.innerText || "").trim();
    if (!plain) return;
    try {
      await navigator.clipboard.writeText(plain);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  if (!started) {
    return (
      <div style={{ height: "100%", display: "flex", flexDirection: "column", minHeight: 0, overflowY:"auto" }}>
        {aiJob && <AiJobBanner job={aiJob} videoId={videoId} />}
        {needsTranscript}
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            padding: 24,
            textAlign: "center",
            gap: 16,
          }}
        >
        {/* SyncStudy-style pinned yellow/blue sticky note illustration */}
        <svg width="76" height="76" viewBox="0 0 76 76" fill="none" aria-hidden="true">
          <rect x="10" y="18" width="44" height="46" rx="8" transform="rotate(-7 10 18)" fill="#38BDF8" />
          <rect x="20" y="14" width="44" height="48" rx="8" fill="#FACC15" />
          <path d="M52 62L64 50H54C52.8954 50 52 50.8954 52 52V62Z" fill="#EAB308" />
          <rect x="28" y="27" width="26" height="3.5" rx="1.75" fill="#CA8A04" fillOpacity="0.65" />
          <rect x="28" y="35" width="22" height="3.5" rx="1.75" fill="#CA8A04" fillOpacity="0.65" />
          <rect x="28" y="43" width="24" height="3.5" rx="1.75" fill="#CA8A04" fillOpacity="0.65" />
          <circle cx="42" cy="14" r="5" fill="#EF4444" />
          <path d="M40.5 18L37 25L43 19.5" fill="#DC2626" />
        </svg>
        <div>
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: "var(--text)" }}>Your Study Notes</h3>
          <p style={{ margin: "8px 0 0", fontSize: 13, color: "var(--muted)", maxWidth: 310, lineHeight: 1.55 }}>
            Add timestamped notes as you watch. Turn your lecture into exam facts, one-liners and recall cards.
          </p>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "center" }}>
          <button
            type="button"
            onClick={() => {
              setStarted(true);
              window.setTimeout(() => editorRef.current?.focus(), 40);
            }}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              padding: "10px 18px",
              borderRadius: 10,
              border: "none",
              background: "#2563eb",
              color: "#fff",
              fontWeight: 700,
              fontSize: 13,
              cursor: "pointer",
              boxShadow: "0 6px 20px rgba(37,99,235,0.35)",
            }}
          >
            <NotebookPen size={15} /> Start Taking Notes
          </button>
          {isPaid && (
            <button
              type="button"
              disabled={aiNotesBusy || status === "loading"}
              aria-pressed={webResearch}
              onClick={toggleWebResearch}
              title={
                webResearch
                  ? "Web lookup is on. Keenable can supply references for unclear details."
                  : "Web lookup is off. Turn on to look up references with Keenable."
              }
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "10px 12px",
                borderRadius: 10,
                border: webResearch ? "1px solid rgba(96,165,250,0.6)" : "1px solid rgba(148,163,184,0.35)",
                background: webResearch ? "rgba(37,99,235,0.2)" : "rgba(148,163,184,0.1)",
                color: webResearch ? "#93c5fd" : "var(--muted)",
                fontWeight: 700,
                fontSize: 12,
                cursor: aiNotesBusy ? "not-allowed" : "pointer",
                opacity: aiNotesBusy ? 0.6 : 1,
              }}
            >
              <Globe size={14} /> Web lookup {webResearch ? "On" : "Off"}
            </button>
          )}
          {isPaid && (
            <button
              type="button"
              disabled={aiNotesBusy || status === "loading"}
              onClick={() => void handleGenerateFullNotes()}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 7,
                padding: "10px 16px",
                borderRadius: 10,
                border: "1px solid rgba(16,185,129,0.45)",
                background: "rgba(16,185,129,0.16)",
                color: "var(--notes-green, #34d399)",
                fontWeight: 700,
                fontSize: 13,
                cursor: aiNotesBusy ? "wait" : "pointer",
              }}
            >
              {aiNotesBusy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
              {aiNotesBusy ? "Writing Complete Notes..." : "Generate notes"}
            </button>
          )}
          {isPaid && !aiNotesBusy && <>{languageSelect}{readingModeSelect}</>}
        </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ position: "relative", display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <style>{`
        .sp-notes-editor:empty::before {
          content: attr(data-placeholder);
          color: var(--muted);
          opacity: 0.65;
          pointer-events: none;
        }
        .sp-notes-editor p { margin: 0 0 6px; }
        .sp-notes-editor p:last-child { margin-bottom: 0; }
        .sp-notes-editor ul { list-style: disc; padding-left: 18px; margin: 5px 0 7px; }
        .sp-notes-editor ol { list-style: decimal; padding-left: 18px; margin: 5px 0 7px; }
        .sp-notes-editor li { margin: 3px 0; line-height: 1.5; }
        .sp-notes-editor li strong { color: var(--text); }
        .sp-notes-editor h2 { font-size: 15px; font-weight: 800; margin: 0 0 6px; line-height: 1.3; color: var(--text); }
        .sp-notes-editor h3, .sp-notes-editor h4 { font-size: 13.5px; font-weight: 800; margin: 10px 0 5px; line-height: 1.35; }
        .sp-notes-editor hr { border: none; border-top: 1px solid var(--border); margin: 10px 0; }
        .sp-notes-editor code {
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          font-size: 11.5px;
          background: rgba(148,163,184,0.16);
          padding: 1px 5px;
          border-radius: 5px;
        }
        .sp-notes-editor sub, .sp-notes-editor sup { font-size: 0.72em; line-height: 0; }
        .sp-notes-editor blockquote {
          margin: 7px 0;
          padding: 8px 11px;
          border-radius: 9px;
          border-left: 3px solid #60a5fa;
          background: rgba(59,130,246,0.08);
          font-size: 12.5px;
          line-height: 1.5;
        }
        .sp-notes-editor .sp-note-header {
          background: linear-gradient(135deg, rgba(37,99,235,0.16), rgba(16,185,129,0.10));
          border: 1px solid rgba(96,165,250,0.28);
          border-radius: 12px;
          padding: 11px 13px;
          margin-bottom: 10px;
        }
        .sp-notes-editor .sp-note-meta {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
          margin-top: 6px;
        }
        .sp-notes-editor .sp-note-chip {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          font-size: 10.5px;
          font-weight: 700;
          padding: 2px 8px;
          border-radius: 999px;
          background: rgba(148,163,184,0.14);
          border: 1px solid var(--border);
          color: var(--muted);
        }
        .sp-notes-editor .sp-note-section {
          border: 1px solid var(--border);
          border-left: 3px solid #3b82f6;
          border-radius: 11px;
          background: rgba(148,163,184,0.04);
          padding: 10px 12px;
          margin-bottom: 10px;
          max-width: 100%;
          min-width: 0;
        }
        .sp-notes-editor .sp-note-sec-head {
          display: flex;
          align-items: center;
          gap: 8px;
          flex-wrap: wrap;
          margin-bottom: 6px;
          padding-bottom: 5px;
          border-bottom: 1px solid rgba(148,163,184,0.18);
        }
        .sp-notes-editor .sp-note-num {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          min-width: 22px;
          height: 22px;
          padding: 0 6px;
          border-radius: 7px;
          background: rgba(59,130,246,0.20);
          color: #60a5fa;
          font-size: 11px;
          font-weight: 800;
          flex-shrink: 0;
        }
        .sp-notes-editor .sp-note-sec-title {
          margin: 0 !important;
          font-size: 13.5px !important;
          font-weight: 800;
          color: var(--text);
          flex: 1;
          min-width: 120px;
        }
        .sp-notes-editor [data-timestamp],
        .sp-notes-editor .sp-note-ts {
          display: inline-flex;
          align-items: center;
          cursor: pointer;
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          font-size: 10.5px;
          font-weight: 700;
          color: #34d399;
          background: rgba(16,185,129,0.15);
          border: 1px solid rgba(16,185,129,0.28);
          padding: 1px 6px;
          border-radius: 6px;
          white-space: nowrap;
        }
        .sp-notes-editor [data-timestamp]:hover { background: rgba(16,185,129,0.26); }
        .sp-notes-editor .sp-note-box {
          margin: 7px 0 4px;
          padding: 8px 10px;
          border-radius: 9px;
          font-size: 12.2px;
          line-height: 1.5;
        }
        .sp-notes-editor .sp-note-callout-title {
          font-size: 10.5px;
          font-weight: 800;
          text-transform: uppercase;
          letter-spacing: 0.04em;
          margin-bottom: 3px;
        }
        .sp-notes-editor .sp-note-formula { border-left: 3px solid #10b981; background: rgba(16,185,129,0.09); }
        .sp-notes-editor .sp-note-formula .sp-note-callout-title { color: #34d399; }
        .sp-notes-editor .sp-note-trap { border-left: 3px solid #f59e0b; background: rgba(245,158,11,0.10); }
        .sp-notes-editor .sp-note-trap .sp-note-callout-title { color: #fbbf24; }
        .sp-notes-editor .sp-note-exception { border-left: 3px solid #ef4444; background: rgba(239,68,68,0.10); }
        .sp-notes-editor .sp-note-exception .sp-note-callout-title { color: #f87171; }
        .sp-notes-editor .sp-note-mnemonic { border-left: 3px solid #a855f7; background: rgba(168,85,247,0.10); }
        .sp-notes-editor .sp-note-mnemonic .sp-note-callout-title { color: #c084fc; }
        .sp-notes-editor .sp-note-pyq { border-left: 3px solid #38bdf8; background: rgba(56,189,248,0.09); }
        .sp-notes-editor .sp-note-pyq .sp-note-callout-title { color: #38bdf8; }
        .sp-notes-editor .sp-note-summary {
          border: 1px solid rgba(16,185,129,0.38);
          border-top: 3px solid #10b981;
          border-radius: 12px;
          background: rgba(16,185,129,0.07);
          padding: 10px 12px;
          margin: 10px 0 6px;
        }
        .sp-notes-editor .sp-note-summary .sp-note-callout-title { color: #34d399; font-size: 11.5px; margin-bottom: 5px; }
        .sp-notes-editor .sp-note-table-wrap {
          overflow-x: auto;
          max-width: 100%;
          -webkit-overflow-scrolling: touch;
          margin: 7px 0;
          border-radius: 8px;
          border: 1px solid var(--border);
        }
        .sp-notes-editor table {
          width: max-content;
          min-width: 100%;
          border-collapse: collapse;
          font-size: 12px;
          line-height: 1.4;
        }
        .sp-notes-editor th {
          text-align: left;
          font-weight: 800;
          padding: 6px 8px;
          background: rgba(59,130,246,0.14);
          color: var(--text);
          border-bottom: 1px solid var(--border);
          white-space: nowrap;
          word-break: normal;
        }
        .sp-notes-editor td {
          padding: 5px 8px;
          border-top: 1px solid rgba(148,163,184,0.16);
          vertical-align: top;
          word-break: normal;
          overflow-wrap: break-word;
          max-width: 260px;
        }
        .sp-notes-editor tr:nth-child(even) td { background: rgba(148,163,184,0.04); }
        .sp-notes-editor .sp-note-footer {
          font-size: 11px;
          font-weight: 700;
          color: #34d399;
          text-align: center;
          padding: 7px 10px;
          border-radius: 8px;
          background: rgba(16,185,129,0.08);
          border: 1px dashed rgba(16,185,129,0.32);
          margin-top: 8px;
        }
        .sp-notes-editor { padding: 16px 16px 96px; font-size: 14.5px; line-height: 1.65; }
        .sp-notes-editor h2 { font-size: 1.4em; }
        .sp-notes-editor .sp-note-sec-title { font-size: 1.15em !important; }
        .sp-notes-editor li { margin: 6px 0; line-height: inherit; }
        .sp-notes-editor .sp-note-box,
        .sp-notes-editor table { font-size: 0.94em; line-height: 1.55; }
        .sp-notes-editor .sp-note-callout-title { font-size: 0.8em; }

        /* Open sections instead of boxes inside boxes */
        .sp-notes-editor .sp-note-section {
          border: 0;
          border-bottom: 1px solid var(--border);
          border-radius: 0;
          background: none;
          padding: 20px 0;
          margin: 0;
        }
        .sp-notes-editor .sp-note-sec-head { border-bottom: 0; }

        /* Readable in both themes */
        .sp-notes-editor .sp-note-num { color: var(--primary); }
        .sp-notes-editor .sp-note-ts,
        .sp-notes-editor [data-timestamp] { color: var(--emerald) !important; }
        .sp-notes-editor .sp-note-footer,
        .sp-notes-editor .sp-note-formula .sp-note-callout-title,
        .sp-notes-editor .sp-note-summary .sp-note-callout-title { color: var(--emerald); }
        .sp-notes-editor .sp-note-trap .sp-note-callout-title { color: var(--amber); }
        .sp-notes-editor .sp-note-exception .sp-note-callout-title { color: var(--rose); }
        .sp-notes-editor .sp-note-mnemonic .sp-note-callout-title { color: var(--purple); }
        .sp-notes-editor .sp-note-pyq .sp-note-callout-title { color: var(--primary); }

        /* Focus mode: 760px reading column, with space kept for the video */
        .sp-course-split--notes-focus .sp-notes-editor {
          font-size: 17px;
          line-height: 1.75;
          padding: 32px max(20px, calc((100% - 760px) / 2)) 45vh;
        }
        @media (min-width: 1200px) {
          .sp-course-split--notes-focus .sp-notes-editor {
            --side: max(32px, calc((100% - 800px - var(--float-w, 360px)) / 2));
            padding-left: var(--side);
            padding-right: calc(var(--side) + var(--float-w, 360px) + 40px);
          }
        }
      `}</style>

      <div className="lr-toolbar"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
          padding: "7px 10px",
          borderBottom: "1px solid var(--border)",
          flexWrap: "nowrap",
          flexShrink: 0,
        }}
      >
        <button type="button" className="lr-format" aria-label="Formatting and timestamp tools" aria-expanded={format && view==="Complete"}
          onClick={()=>{setFormat(view !== "Complete" || !format); setView("Complete");}}>Aa</button>
        {format && view === "Complete" && (<div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 2,
            minWidth: 0, width:"100%", order:2,
            overflowX: "auto",
            scrollbarWidth: "none",
          }}
        >
          <button type="button" onClick={() => execFmt("formatBlock", "H3")} title="Heading" style={{ ...tbBtnStyle, flexShrink: 0 }}>
            <Heading2 size={14} />
          </button>
          <button type="button" onClick={() => execFmt("bold")} title="Bold" style={{ ...tbBtnStyle, flexShrink: 0 }}>
            <Bold size={14} />
          </button>
          <button type="button" onClick={() => execFmt("italic")} title="Italic" style={{ ...tbBtnStyle, flexShrink: 0 }}>
            <Italic size={14} />
          </button>
          <button type="button" onClick={() => execFmt("underline")} title="Underline" style={{ ...tbBtnStyle, flexShrink: 0 }}>
            <Underline size={14} />
          </button>
          <button type="button" onClick={() => execFmt("insertUnorderedList")} title="Bullet List" style={{ ...tbBtnStyle, flexShrink: 0 }}>
            <List size={14} />
          </button>
          <button type="button" onClick={() => execFmt("insertOrderedList")} title="Numbered List" style={{ ...tbBtnStyle, flexShrink: 0 }}>
            <ListOrdered size={14} />
          </button>
          <button type="button" onClick={() => execFmt("removeFormat")} title="Clear Formatting" style={{ ...tbBtnStyle, flexShrink: 0 }}>
            <Eraser size={14} />
          </button>
          <span style={{ width: 1, height: 16, background: "var(--border)", margin: "0 3px", flexShrink: 0 }} />
          {["#f87171", "#fbbf24", "#34d399", "#e2e8f0"].map((c) => (
            <button
              key={c}
              type="button"
              title={`Color ${c}`}
              onClick={() => execFmt("foreColor", c)}
              style={{
                width: 14,
                height: 14,
                borderRadius: 999,
                border: "1px solid rgba(255,255,255,0.22)",
                background: c,
                cursor: "pointer",
                flexShrink: 0,
              }}
            />
          ))}
          <span style={{ width: 1, height: 16, background: "var(--border)", margin: "0 3px", flexShrink: 0 }} />
          <button
            type="button"
            onClick={insertTimestamp}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "4px 8px",
              borderRadius: 8,
              border: "1px solid rgba(16,185,129,0.35)",
              background: "rgba(16,185,129,0.14)",
              color: "var(--notes-green, #34d399)",
              fontSize: 11,
              fontWeight: 700,
              cursor: "pointer",
              whiteSpace: "nowrap",
              flexShrink: 0,
            }}
          >
            <Clock size={12} /> Timestamp
          </button>
        </div>)}
        <div className="lr-actions" style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span role="status" style={{ fontSize: 11, whiteSpace: "nowrap", color: status === "error" ? "#f87171" : status === "saved" ? "#34d399" : "var(--muted)" }}>
            {status === "loading" && <Loader2 size={12} className="animate-spin" />}
            {status === "saving" && "Saving..."}
            {status === "saved" && (noteLocalOnly ? "Saved locally" : "Saved")}
            {status === "error" && (storageError ? "Storage full" : htmlState.length > 500_000 ? "Too long to sync · 500k limit" : "Sync unavailable")}
          </span>
          {isPaid && (
            <button
              type="button"
              disabled={aiNotesBusy}
              aria-pressed={webResearch}
              onClick={toggleWebResearch}
              aria-label="Web lookup"
              title={webResearch ? "Web lookup ON (click to turn off)" : "Web lookup OFF (click to turn on)"}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "4px 7px",
                borderRadius: 8,
                border: webResearch ? "1px solid rgba(96,165,250,0.55)" : "1px solid rgba(148,163,184,0.3)",
                background: webResearch ? "rgba(37,99,235,0.2)" : "rgba(148,163,184,0.08)",
                color: webResearch ? "#93c5fd" : "var(--muted)",
                fontSize: 11,
                fontWeight: 700,
                cursor: aiNotesBusy ? "not-allowed" : "pointer",
                opacity: aiNotesBusy ? 0.5 : 1,
                whiteSpace: "nowrap",
              }}
            >
              <Globe size={11} /><span className="lr-web-name">Web</span>{webResearch ? "On" : "Off"}
            </button>
          )}
          {isPaid && !aiNotesBusy && (
            <button
              type="button"
              onClick={() => setConfirmGenerate((o) => !o)}
              title={
                htmlState.replace(/<[^>]*>/g, "").trim().length > 0
                  ? "Regenerate complete sequential lecture notes across full transcript"
                  : "Generate complete sequential color-coded lecture notes across full transcript"
              }
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "4px 8px",
                borderRadius: 8,
                border: "1px solid rgba(16,185,129,0.35)",
                background: "rgba(16,185,129,0.14)",
                color: "var(--notes-green, #34d399)",
                fontSize: 11,
                fontWeight: 700,
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
            >
              {htmlState.replace(/<[^>]*>/g, "").trim().length > 0 ? (
                <>
                  <RotateCcw size={11} /> Regenerate
                </>
              ) : (
                <>
                  <Sparkles size={11} /> AI Full Notes
                </>
              )}
            </button>
          )}
          {aiNotesBusy && (
            <button
              type="button"
              onClick={stopNotesJob}
              title="Stop generating remaining parts"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "4px 8px",
                borderRadius: 8,
                border: "1px solid rgba(239,68,68,0.4)",
                background: "rgba(239,68,68,0.14)",
                color: "#f87171",
                fontSize: 11,
                fontWeight: 700,
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
            >
              <Square size={10} fill="currentColor" /> Stop
            </button>
          )}
          <button
            type="button"
            disabled={writingThisNote}
            onClick={() => editorRef.current && void persistNow(editorRef.current.innerHTML)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              padding: "5px 10px",
              borderRadius: 8,
              border: "1px solid rgba(59,130,246,0.35)",
              background: "rgba(59,130,246,0.16)",
              color: "var(--notes-blue, #60a5fa)",
              fontSize: 11,
              fontWeight: 700,
              cursor: "pointer",
              whiteSpace: "nowrap",
            }}
          >
            <Save size={12} /><span>Save</span>
          </button>
          <div ref={menuRef} style={{ position: "relative" }}>
            <button
              type="button"
              onClick={() => {
                setMenuOpen((o) => !o);
                setConfirmClear(false);
              }}
              title="More note actions"
              aria-label="More note actions"
              style={{
                ...tbBtnStyle,
                border: menuOpen ? "1px solid var(--border)" : "1px solid transparent",
                background: menuOpen ? "var(--surface-2)" : "transparent",
              }}
            >
              <MoreHorizontal size={14} />
            </button>
            {menuOpen && (
              <div
                style={{
                  position: "absolute",
                  right: 0,
                  top: "calc(100% + 6px)",
                  zIndex: 60,
                  minWidth: 160,
                  padding: 4,
                  borderRadius: 10,
                  border: "1px solid var(--border)",
                  background: "var(--surface)",
                  boxShadow: "0 12px 28px rgba(0,0,0,0.45)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 2,
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    void copyNotesText();
                    setMenuOpen(false);
                  }}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "7px 10px",
                    borderRadius: 7,
                    border: "none",
                    background: "transparent",
                    color: copied ? "#34d399" : "var(--text)",
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: "pointer",
                    textAlign: "left",
                  }}
                >
                  {copied ? <Check size={13} style={{ color: "var(--notes-green, #34d399)" }} /> : <Copy size={13} />}
                  <span>{copied ? "Copied" : "Copy notes"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    toggleFollow();
                    setMenuOpen(false);
                  }}
                  aria-pressed={followVideo}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "7px 10px",
                    borderRadius: 7,
                    border: "none",
                    background: "transparent",
                    color: "var(--text)",
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: "pointer",
                    textAlign: "left",
                  }}
                >
                  <ArrowDownUp size={13} />
                  <span>Follow video: {followVideo ? "On" : "Off"}</span>
                </button>
                {!aiNotesBusy && hasNoteBackup(enrollmentId, videoId) && (
                  <button
                    type="button"
                    onClick={() => {
                      restorePreviousVersion();
                      setMenuOpen(false);
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      padding: "7px 10px",
                      borderRadius: 7,
                      border: "none",
                      background: "transparent",
                      color: "var(--text)",
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                  >
                    <RotateCcw size={13} />
                    <span>Restore previous version</span>
                  </button>
                )}
                {!aiNotesBusy && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!confirmClear) {
                        setConfirmClear(true);
                        window.setTimeout(() => setConfirmClear(false), 3000);
                        return;
                      }
                      setConfirmClear(false);
                      setMenuOpen(false);
                      if (saveTimerRef.current) {
                        window.clearTimeout(saveTimerRef.current);
                        saveTimerRef.current = null;
                      }
                      dirtyRef.current = false;
                      setHtmlState("");
                      setStarted(false);
                      dismissNotesJob();
                      clearCheckpoint(enrollmentId, videoId);
                      clearNoteModels(enrollmentId, videoId);
                      if (editorRef.current) editorRef.current.innerHTML = "";
                      if (localOnlyRef.current) {
                        // Local-only note: clear this device's copy and show the
                        // account copy again. ts 0 lets that copy win on the next load.
                        notifyCourseNoteUpdated(enrollmentId, videoId, "", { ts: 0 });
                        clearCourseNoteDraft(enrollmentId, videoId);
                        void getCourseNote(enrollmentId, videoId)
                          .then((res) => {
                            if (dirtyRef.current || !res.contentHtml) return;
                            const ts = res.updatedAt ? Date.parse(res.updatedAt) : 0;
                            notifyCourseNoteUpdated(enrollmentId, videoId, res.contentHtml, { ts });
                          })
                          .catch(() => {});
                      } else {
                        notifyCourseNoteUpdated(enrollmentId, videoId, "");
                        clearCourseNoteDraft(enrollmentId, videoId);
                        void saveCourseNote(enrollmentId, videoId, "")
                          .then((saved) => {
                            const savedTs = saved.updatedAt ? Date.parse(saved.updatedAt) : NaN;
                            if (Number.isFinite(savedTs)) notifyCourseNoteUpdated(enrollmentId, videoId, "", { ts: savedTs });
                          })
                          .catch(() => {});
                      }
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      padding: "7px 10px",
                      borderRadius: 7,
                      border: "none",
                      background: confirmClear ? "rgba(239,68,68,0.14)" : "transparent",
                      color: confirmClear ? "#f87171" : "#f87171",
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                  >
                    <Trash2 size={13} />
                    <span>{confirmClear ? "Tap again to delete" : "Delete notes"}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {(() => {
        const models = readNoteModels(enrollmentId, videoId);
        const hasContent = htmlState.replace(/<[^>]*>/g, "").trim().length > 0;
        if (!aiNotesBusy && models.length === 0 && !(noteLocalOnly && hasContent)) return null;
        return (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              flexWrap: "wrap",
              padding: "4px 12px",
              fontSize: 11,
              color: "var(--muted)",
              overflowWrap: "anywhere",
              borderBottom: "1px solid var(--border)",
              flexShrink: 0,
            }}
          >
            <span>
              {aiNotesBusy
                ? `Writing with: ${getActiveProviderLabel()}`
                : models.length > 0
                  ? `Generated by: ${models.join(", ")}`
                  : "Saved only on this device"}
            </span>
            {!aiNotesBusy && noteLocalOnly && hasContent && (
              <button
                type="button"
                onClick={() => {
                  const latest = editorRef.current?.innerHTML ?? htmlState;
                  void persistNow(latest, enrollmentId, videoId, true);
                }}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  padding: "2px 8px",
                  borderRadius: 6,
                  border: "1px solid rgba(59,130,246,0.35)",
                  background: "rgba(59,130,246,0.12)",
                  color: "var(--notes-blue, #60a5fa)",
                  fontSize: 10.5,
                  fontWeight: 700,
                  cursor: "pointer",
                  flexShrink: 0,
                }}
              >
                Save to account
              </button>
            )}
          </div>
        );
      })()}

      {aiJob && <AiJobBanner job={aiJob} videoId={videoId} />}
      {needsTranscript}
      {canResume && checkpoint && !confirmGenerate && !needsTranscript && (
        <div style={{ ...noticeStyle, background: "rgba(59,130,246,0.10)", borderBottom: "1px solid rgba(59,130,246,0.35)" }}>
          <span style={{ flex: "1 1 220px" }}>
            {checkpoint.nextChunk < checkpoint.totalChunks
              ? `These AI notes are unfinished: ${checkpoint.nextChunk} of ${checkpoint.totalChunks} parts are written.`
              : "These AI notes are unfinished: only the exam summary is missing."}
          </span>
          <button type="button" onClick={() => void handleResume()} className="sp-btn" style={{ padding: "3px 9px", fontSize: 11 }}>
            Resume
          </button>
        </div>
      )}
      {confirmGenerate && !aiNotesBusy && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 8,
            padding: "8px 10px",
            background: "rgba(16,185,129,0.10)",
            borderBottom: "1px solid rgba(16,185,129,0.35)",
            fontSize: 12,
            color: "var(--text)",
            flexShrink: 0,
          }}
        >
          <span style={{ flex: "1 1 220px" }}>
            {hasNoteText(htmlState)
              ? "Notes you typed outside the AI sections stay at the top. AI sections are rewritten, including your edits inside them. The current version can be restored from the ⋯ menu."
              : "Choose a language for the AI notes."}
          </span>
          {languageSelect}{readingModeSelect}
          <button type="button" onClick={() => void handleGenerateFullNotes()} className="sp-btn" style={{ padding: "3px 9px", fontSize: 11 }}>
            {hasNoteText(htmlState) ? "Regenerate" : "Generate"}
          </button>
          <button type="button" onClick={() => setConfirmGenerate(false)} className="sp-btn" style={{ padding: "3px 9px", fontSize: 11 }}>
            Cancel
          </button>
        </div>
      )}
      {generateError && (
        <div role="alert" style={{ padding: "7px 10px", fontSize: 12, color: "#f87171", flexShrink: 0 }}>
          {generateError}
        </div>
      )}
      {recoveredDraft && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "7px 10px",
            background: "rgba(245,158,11,0.12)",
            borderBottom: "1px solid rgba(245,158,11,0.35)",
            fontSize: 12,
            color: "var(--text)",
            flexShrink: 0,
          }}
        >
          <span style={{ flex: 1 }}>
            Recovered an unsaved streaming draft from an interrupted generation. It is <b>not</b> in your saved
            notes yet.
          </span>
          <button type="button" onClick={keepRecoveredDraft} className="sp-btn" style={{ padding: "3px 9px", fontSize: 11 }}>
            Keep &amp; save
          </button>
          <button type="button" onClick={discardRecoveredDraft} className="sp-btn" style={{ padding: "3px 9px", fontSize: 11 }}>
            Discard
          </button>
        </div>
      )}

      <LectureReview key={enrollmentId + "/" + videoId} html={htmlState} editor={editorRef}
        enrollmentId={enrollmentId} videoId={videoId} videoTitle={videoTitle} activeChapter={activeChapter}
        paid={isPaid} writing={writingThisNote} view={view} changeView={setView} follow={followVideo}
        toggleFollow={toggleFollow} pauseFollow={pauseFollow} sec={currentTimeSec} now={onGetTimestamp}
        seek={onSeekTo} add={addPersonal} language={language}>
      <div
        ref={editorRef}
        className="sp-notes-editor"
        contentEditable={!writingThisNote}
        suppressContentEditableWarning
        onInput={(e) => scheduleSave((e.currentTarget as HTMLDivElement).innerHTML)}
        onClick={handleEditorClick}
        onWheel={pauseFollow}
        onTouchMove={pauseFollow}
        onPointerDown={pauseFollow}
        onKeyDown={pauseFollow}
        data-placeholder="Type lecture notes here... Click [Timestamp] to insert a clickable video jump link."
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          overflowX: "hidden",
          color: "var(--text)",
          outline: "none",
          overflowWrap: "anywhere",
          wordBreak: "break-word",
        }}
      />
      </LectureReview>
      {view==="Complete" && followVideo && followPaused && !writingThisNote && htmlState.includes("data-timestamp") && (
        <button
          type="button"
          onClick={resumeFollow}
          style={{
            position: "absolute",
            bottom: 14,
            left: "50%",
            transform: "translateX(-50%)",
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
            padding: "6px 12px",
            borderRadius: 999,
            border: "1px solid rgba(59,130,246,0.45)",
            background: "var(--surface-2)",
            color: "var(--notes-blue, #60a5fa)",
            fontSize: 11.5,
            fontWeight: 700,
            cursor: "pointer",
            whiteSpace: "nowrap",
            boxShadow: "0 4px 14px rgba(0,0,0,0.3)",
          }}
        >
          <ArrowDownUp size={12} /> Back to current topic
        </button>
      )}
    </div>
  );
}

function AiJobBanner({ job: aiJob, videoId }: { job: NotesJob; videoId: string }) {
  const pct = Math.min(100, Math.round((aiJob.done / Math.max(1, aiJob.total)) * 100));
  const agoSec = Math.max(0, Math.round((Date.now() - aiJob.lastActivityAt) / 1000));
  const elapsedSec = Math.max(0, Math.round((Date.now() - aiJob.startedAt) / 1000));
  const running = aiJob.status === "running" || aiJob.status === "stopping";
  const accent = aiJob.status === "error" ? "#f87171" : aiJob.status === "stopped" ? "var(--muted)" : aiJob.status === "needs-transcript" ? "#fbbf24" : "#34d399";
  const fmt = (s: number) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`);
  return (
    <div
      style={{
        padding: "7px 12px",
        borderBottom: "1px solid var(--border)",
        background: aiJob.status === "error" ? "rgba(239,68,68,0.10)" : "rgba(16,185,129,0.08)",
        display: "flex",
        flexDirection: "column",
        gap: 5,
        flexShrink: 0,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11.5, fontWeight: 700, color: accent }}>
        {running ? (
          <Loader2 size={12} className="animate-spin" />
        ) : aiJob.status === "error" || aiJob.status === "needs-transcript" ? (
          <AlertTriangle size={12} />
        ) : aiJob.status === "done" ? (
          <Check size={12} />
        ) : (
          <Square size={9} fill="currentColor" />
        )}
        <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {aiJob.label}
          {aiJob.videoId !== videoId ? " · other video" : ""}
        </span>
        <span style={{ marginLeft: "auto", flexShrink: 0 }}>{running ? `${pct}%` : ""}</span>
        {running ? (
          <button
            type="button"
            onClick={stopNotesJob}
            title="Stop generating"
            style={{
              flexShrink: 0,
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "3px 8px",
              borderRadius: 7,
              border: "1px solid rgba(239,68,68,0.4)",
              background: "rgba(239,68,68,0.14)",
              color: "#f87171",
              fontSize: 10.5,
              fontWeight: 800,
              cursor: "pointer",
            }}
          >
            <Square size={8} fill="currentColor" /> Stop
          </button>
        ) : (
          <button
            type="button"
            onClick={dismissNotesJob}
            title="Dismiss"
            style={{ flexShrink: 0, border: 0, background: "transparent", color: "var(--muted)", cursor: "pointer", padding: 2 }}
          >
            <X size={12} />
          </button>
        )}
      </div>
      {aiJob.status !== "needs-transcript" && (
        <>
          <div style={{ height: 4, borderRadius: 999, background: "rgba(16,185,129,0.18)", overflow: "hidden" }}>
            <div
              style={{
                height: "100%",
                width: `${Math.max(6, pct)}%`,
                background: aiJob.status === "error" ? "#ef4444" : "linear-gradient(90deg, #10b981, #38bdf8)",
                transition: "width 0.3s ease",
              }}
            />
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4, fontSize: 10.5, color: "var(--muted)" }}>
            <span
              style={{
                fontWeight: 600,
                color: aiJob.transcript === "missing" ? "#fbbf24" : aiJob.transcript === "received" ? "#34d399" : "var(--muted)",
              }}
            >
              {aiJob.transcript === "checking"
                ? "⏳ Checking transcript…"
                : aiJob.transcript === "received"
                  ? `✓ Transcript received${aiJob.transcriptChars ? ` · ${aiJob.transcriptChars.toLocaleString()} chars` : ""}`
                  : "⚠ No transcript · only the video's title, chapters and description"}
            </span>
            {running && <span>· {aiJob.streamChars.toLocaleString()} chars streamed</span>}
            {running && <span>· active {fmt(agoSec)} ago</span>}
            {running && <span>· elapsed {fmt(elapsedSec)}</span>}
            {aiJob.status === "error" && aiJob.error && <span style={{ color: "#f87171" }}>· {aiJob.error}</span>}
          </div>
        </>
      )}
    </div>
  );
}

function TranscriptPrompt({
  onUse,
  onSkip,
  onCancel,
}: {
  onUse: (transcript: string) => void;
  onSkip: () => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [untimed, setUntimed] = useState("");
  const submit = () => {
    try {
      const parsed = parsePastedTranscript(text);
      if (parsed.hasTimes || untimed) onUse(parsed.text);
      else setUntimed(parsed.text);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read this transcript.");
    }
  };
  const btn = { padding: "4px 10px", fontSize: 11.5 };
  return (
    <div style={{ ...noticeStyle, background: "rgba(245,158,11,0.10)", borderBottom: "1px solid rgba(245,158,11,0.35)", textAlign: "left" }}>
      <span style={{ flex: "1 1 100%", lineHeight: 1.5 }}>
        Paste the transcript for complete notes. On YouTube in a computer browser, open the video description, click{" "}
        <b>Show transcript</b>, then copy all the text with its times. Without it, notes use only the video&apos;s title,
        chapters and description, so they may miss a lot.
      </span>
      <textarea
        aria-label="Lecture transcript"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setError("");
          setUntimed("");
        }}
        placeholder="Paste the transcript here"
        rows={5}
        style={{
          flex: "1 1 100%",
          minWidth: 0,
          padding: 8,
          borderRadius: 8,
          border: "1px solid var(--border)",
          background: "var(--surface)",
          color: "var(--text)",
          fontSize: 12,
          resize: "vertical",
        }}
      />
      {(error || untimed) && (
        <span role="alert" style={{ flex: "1 1 100%", color: error ? "#f87171" : "#fbbf24" }}>
          {error || "This text has no times, so the notes will have no clickable timestamps and cannot follow the video."}
        </span>
      )}
      <button type="button" disabled={!text.trim()} onClick={submit} className="sp-btn" style={btn}>
        {untimed ? "Use it without times" : "Use this transcript"}
      </button>
      <button type="button" onClick={onSkip} className="sp-btn" style={btn}>
        Continue without transcript
      </button>
      <button type="button" onClick={onCancel} className="sp-btn" style={btn}>
        Cancel
      </button>
    </div>
  );
}

const noticeStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: 8,
  padding: "8px 10px",
  fontSize: 12,
  color: "var(--text)",
  flexShrink: 0,
};

const tbBtnStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 26,
  height: 26,
  borderRadius: 6,
  border: "none",
  background: "transparent",
  color: "var(--muted)",
  cursor: "pointer",
};
