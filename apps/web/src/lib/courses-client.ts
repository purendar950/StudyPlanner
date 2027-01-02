"use client";

import { apiFetch, apiJson } from "./api";
import { getActiveProvider, loadAiConfig, providerApiKeys } from "./ai-client";

export interface CourseChapter {
  time: number;
  timeStr: string;
  title: string;
}

export interface CourseEnrollment {
  id: string;
  playlist_id: string;
  title: string;
  channel_title?: string;
  thumbnail_url?: string;
  target_date?: string | null;
  videos_per_day?: number;
  last_video_id?: string;
  last_position_sec?: number;
  updated_at?: string;
  totalVideos?: number;
  completedVideos?: number;
  progressPct?: number;
  totalDurationSec?: number;
  nextVideoId?: string;
  resumeLecture?: number | null;
  resumeVideoId?: string | null;
}

export interface CourseVideo {
  id: string;
  enrollment_id: string;
  youtube_video_id: string;
  title: string;
  duration_sec: number;
  thumbnail_url: string;
  description?: string;
  chapters_json?: CourseChapter[];
  position: number;
  completed: boolean;
  watched_sec: number;
}

export interface CourseDetail {
  enrollment: CourseEnrollment;
  videos: CourseVideo[];
}

export interface CourseQuizQuestion {
  question: string;
  options: string[];
  correctAnswer: number;
  explanation?: string;
  time?: number;
  timeStr?: string;
}

export function formatHms(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

export function formatShortDur(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  if (s <= 0) return "";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
  return `${rem}s`;
}

export function getActiveChapter(chapters: CourseChapter[], currentSec: number): CourseChapter | null {
  if (!chapters.length) return null;
  let active = chapters[0];
  for (const ch of chapters) {
    if (currentSec >= ch.time) active = ch;
    else break;
  }
  return active;
}

export function extractOutlineTopics(description: string): string[] {
  if (!description) return [];
  const lines = description.split(/\r?\n/).map((l) => l.trim());
  const topics: string[] = [];
  let inSection = false;
  for (const raw of lines) {
    const low = raw.toLowerCase();
    if (/topics?\s*covered|what you.?ll|in this (?:class|lecture|session)/i.test(low)) {
      inSection = true;
      continue;
    }
    if (!raw) {
      if (inSection && topics.length > 0) break;
      continue;
    }
    if (/https?:\/\/|subscribe|telegram|whatsapp|instagram|twitter|call us|contacts/i.test(low)) {
      if (inSection && topics.length > 0) break;
      continue;
    }
    const clean = raw.replace(/^[-*•📚🎯📌✅👉\d.)\s]+/, "").trim();
    if (clean.length < 3 || clean.length > 85) continue;
    if (inSection || /^[-*•]/.test(raw)) {
      topics.push(clean);
      if (topics.length >= 16) break;
    }
  }
  return topics;
}

function activeProviderPayload() {
  try {
    const cfg = loadAiConfig();
    const custom = getActiveProvider(cfg);
    if (custom?.baseUrl) {
      const keys = providerApiKeys(custom);
      return {
        baseUrl: custom.baseUrl,
        apiKey: keys[0] || "",
        apiKeys: keys,
        accountIds: custom.accountIds || [],
        model: custom.model || "",
        mode: custom.mode || "",
        appendChat: custom.appendChat !== false,
      };
    }
    if (cfg.activeId === "aihorde") {
      return {
        baseUrl: "https://aihorde.net/api/v2",
        apiKey: "0000000000",
        model: "auto",
        mode: "horde",
        appendChat: true,
      };
    }
  } catch {}
  return undefined;
}

export async function listCourses(): Promise<CourseEnrollment[]> {
  return apiJson<CourseEnrollment[]>("/courses");
}

const courseListKey = (userId: string) => `sp_course_list_v1:${userId}`;

/** Last course list seen on this device, shown while the current one loads. */
export function readCachedCourses(userId: string): CourseEnrollment[] {
  try {
    const rows = JSON.parse(localStorage.getItem(courseListKey(userId)) || "[]");
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

export function writeCachedCourses(userId: string, courses: CourseEnrollment[]): void {
  try {
    localStorage.setItem(courseListKey(userId), JSON.stringify(courses));
  } catch {}
}

export async function importCourse(body: {
  url: string;
  targetDate?: string;
  videosPerDay?: number;
  scheduleInPlanner?: boolean;
}): Promise<CourseDetail & { scheduledInPlanner?: number }> {
  return apiJson("/courses/import", { method: "POST", body: JSON.stringify(body) });
}

export async function getCourse(enrollmentId: string): Promise<CourseDetail> {
  return apiJson<CourseDetail>(`/courses/${encodeURIComponent(enrollmentId)}`);
}

export interface AddCourseVideoResult {
  video: CourseVideo;
  added: boolean;
}

export function addCourseVideo(enrollmentId: string, url: string): Promise<AddCourseVideoResult> {
  return apiJson<AddCourseVideoResult>(`/courses/${encodeURIComponent(enrollmentId)}/videos`, {
    method: "POST",
    body: JSON.stringify({ url: url.trim() }),
  });
}

export async function deleteCourse(enrollmentId: string): Promise<void> {
  await apiJson(`/courses/${encodeURIComponent(enrollmentId)}`, { method: "DELETE" });
}

export async function getVideoMetadata(
  videoId: string,
  enrollmentId = ""
): Promise<{
  videoId: string;
  title: string;
  description: string;
  durationSec: number;
  chapters: CourseChapter[];
}> {
  const qs = new URLSearchParams({ videoId });
  if (enrollmentId) qs.set("enrollmentId", enrollmentId);
  return apiJson(`/courses/video-metadata?${qs.toString()}`);
}

export async function updateVideoProgress(
  enrollmentId: string,
  videoId: string,
  body: { completed?: boolean; watchedSec?: number },
  init?: RequestInit
): Promise<void> {
  await apiJson(
    `/courses/${encodeURIComponent(enrollmentId)}/videos/${encodeURIComponent(videoId)}/progress`,
    { method: "PATCH", body: JSON.stringify(body), ...init }
  );
}

export async function reorderCourseVideos(enrollmentId: string, videoIds: string[]): Promise<void> {
  await apiJson(`/courses/${encodeURIComponent(enrollmentId)}/reorder`, {
    method: "POST",
    body: JSON.stringify({ videoIds }),
  });
}

export async function scheduleCourse(
  enrollmentId: string,
  body: { targetDate?: string; videosPerDay: number; syncToPlanner: boolean }
): Promise<{ ok: boolean; scheduled: number }> {
  return apiJson(`/courses/${encodeURIComponent(enrollmentId)}/schedule`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function getCourseNote(
  enrollmentId: string,
  videoId: string
): Promise<{ contentHtml: string; updatedAt: string | null }> {
  return apiJson(`/courses/${encodeURIComponent(enrollmentId)}/notes/${encodeURIComponent(videoId)}`);
}

export async function saveCourseNote(
  enrollmentId: string,
  videoId: string,
  contentHtml: string
): Promise<{ ok: boolean; contentHtml: string; updatedAt: string }> {
  return apiJson(`/courses/${encodeURIComponent(enrollmentId)}/notes/${encodeURIComponent(videoId)}`, {
    method: "PUT",
    body: JSON.stringify({ contentHtml }),
  });
}

export type TutorMode = "simple" | "hinglish" | "tricks" | "socratic";

export interface CoursePyqItem {
  quid: string;
  examTitle: string;
  topic: string;
  subject: string;
  question: string;
  options: string[];
  answer: string;
  solution?: string;
}

export async function courseAiChat(body: {
  enrollmentId: string;
  videoId: string;
  videoTitle: string;
  videoDescription: string;
  timestamp: number;
  activeChapter: string;
  mode?: TutorMode | "notes";
  imageDataUrl?: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
}): Promise<{ reply: string; provider: string; model: string }> {
  return apiJson("/courses/ai/chat", {
    method: "POST",
    body: JSON.stringify({ ...body, provider: activeProviderPayload() }),
  });
}

export async function courseAiChatStream(
  body: {
    enrollmentId: string;
    videoId: string;
    videoTitle: string;
    videoDescription: string;
    timestamp: number;
    activeChapter: string;
    quizReview?: boolean;
    mode?: TutorMode;
    imageDataUrl?: string;
    messages: Array<{ role: "user" | "assistant"; content: string }>;
  },
  callbacks: {
    onDelta: (chunk: string) => void;
    onDone?: (meta: { provider?: string; model?: string }) => void;
    signal?: AbortSignal;
  }
): Promise<string> {
  // The tutor uses the most recent 16 messages. Retain older bubbles in the UI.
  const request = { ...body, messages: body.messages.slice(-16) };
  const res = await apiFetch("/courses/ai/stream", {
    method: "POST",
    signal: callbacks.signal,
    body: JSON.stringify({ ...request, provider: activeProviderPayload() }),
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    const err = new Error((errBody && (errBody.detail || errBody.error)) || `HTTP ${res.status}`) as Error & {
      status?: number;
    };
    err.status = res.status;
    throw err;
  }
  if (!res.body) {
    const fallback = await courseAiChat(request);
    callbacks.onDelta(fallback.reply);
    callbacks.onDone?.({ provider: fallback.provider, model: fallback.model });
    return fallback.reply;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let full = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() || "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const payloadStr = trimmed.slice(5).trim();
      if (!payloadStr) continue;
      try {
        const obj = JSON.parse(payloadStr) as {
          delta?: string;
          done?: boolean;
          error?: string;
          provider?: string;
          model?: string;
        };
        if (obj.error) throw new Error(obj.error);
        if (obj.delta) {
          full += obj.delta;
          callbacks.onDelta(obj.delta);
        }
        if (obj.done) {
          callbacks.onDone?.({ provider: obj.provider, model: obj.model });
        }
      } catch (e) {
        if (e instanceof Error && !(e instanceof SyntaxError)) throw e;
      }
    }
  }
  return full;
}

export async function getTranscriptSnippet(
  videoId: string,
  timestamp: number
): Promise<{ videoId: string; timestamp: number; timeStr: string; snippet: string }> {
  const qs = new URLSearchParams({ videoId, timestamp: String(Math.floor(timestamp || 0)) });
  return apiJson(`/courses/transcript-snippet?${qs.toString()}`);
}

export async function findCoursePyqs(body: {
  videoTitle: string;
  activeChapter: string;
  topicQuery?: string;
  limit?: number;
}): Promise<{ items: CoursePyqItem[]; terms: string[] }> {
  return apiJson("/courses/pyqs", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export type CompleteNotesChunkResult = {
  ok: boolean;
  contentHtml: string;
  chunkHtml?: string;
  chunkIndex?: number;
  nextChunkIndex?: number | null;
  totalChunks?: number;
  coverageLabel?: string;
  nextSectionNumber?: number;
  hasTranscript?: boolean;
  webResearchUsed?: boolean;
  updatedAt: string;
  provider?: string | null;
  model?: string | null;
};

export async function generateCompleteVideoNotes(
  enrollmentId: string,
  videoId: string,
  opts?: { chunkIndex?: number; sectionOffset?: number; finalize?: boolean; transcript?: string; existingHtml?: string; language?: string; useWebResearch?: boolean }
): Promise<CompleteNotesChunkResult> {
  return apiJson(
    `/courses/${encodeURIComponent(enrollmentId)}/notes/${encodeURIComponent(videoId)}/generate`,
    {
      method: "POST",
      body: JSON.stringify({
        style: "complete",
        // AI-generated notes live only on this device (never server-saved);
        // the accumulated HTML travels with each chunk as the merge base.
        localOnly: true,
        existingHtml: opts?.existingHtml ?? "",
        chunkIndex: opts?.chunkIndex ?? 0,
        sectionOffset: opts?.sectionOffset ?? 1,
        finalize: Boolean(opts?.finalize),
        transcript: opts?.transcript ?? "",
        language: opts?.language ?? "english",
        useWebResearch: Boolean(opts?.useWebResearch),
        provider: activeProviderPayload(),
      }),
    }
  );
}

/** Same endpoint as generateCompleteVideoNotes but streams the note as it is written. */
export async function generateCompleteVideoNotesStream(
  enrollmentId: string,
  videoId: string,
  opts: {
    chunkIndex?: number;
    sectionOffset?: number;
    finalize?: boolean;
    transcript?: string;
    existingHtml?: string;
    language?: string;
    expectedChunks?: number;
    useWebResearch?: boolean;
    signal?: AbortSignal;
  },
  handlers: { onDelta: (text: string) => void; onDone: (res: CompleteNotesChunkResult) => void; onReset?: () => void }
): Promise<void> {
  const res = await apiFetch(
    `/courses/${encodeURIComponent(enrollmentId)}/notes/${encodeURIComponent(videoId)}/generate`,
    {
      method: "POST",
      signal: opts.signal,
      body: JSON.stringify({
        style: "complete",
        stream: true,
        // Local-only AI notes: see generateCompleteVideoNotes.
        localOnly: true,
        existingHtml: opts.existingHtml ?? "",
        chunkIndex: opts.chunkIndex ?? 0,
        sectionOffset: opts.sectionOffset ?? 1,
        finalize: Boolean(opts.finalize),
        transcript: opts.transcript ?? "",
        language: opts.language ?? "english",
        expectedChunks: opts.expectedChunks,
        useWebResearch: Boolean(opts.useWebResearch),
        provider: activeProviderPayload(),
      }),
    }
  );
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw Object.assign(new Error((data && (data.detail || data.error)) || `HTTP ${res.status}`), { status: res.status });
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const raw = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      for (const line of raw.split("\n")) {
        if (!line.startsWith("data: ")) continue;
        let ev: Record<string, unknown>;
        try { ev = JSON.parse(line.slice(6)); } catch { continue; }
        if (ev.delta) handlers.onDelta(String(ev.delta));
        else if (ev.reset) handlers.onReset?.();
        else if (ev.error) throw new Error(String(ev.error));
        else if (ev.done) handlers.onDone(ev as unknown as CompleteNotesChunkResult);
      }
    }
  }
}

/** One lecture note in localStorage: HTML plus the time it was written.
 * Generated notes are saved server-side after every chunk (Supabase
 * course_notes is the source of truth); this cache makes reloads instant
 * and keeps offline edits safe — see pickLoadedCourseNote. */
export interface StoredCourseNote {
  html: string;
  ts: number;
  /** True for AI-generated notes kept only on this device: they never sync
   * to the server, and on load they always win over any server copy. */
  localOnly?: boolean;
}
export function courseNoteCacheKey(enrollmentId: string, videoId: string): string {
  return `sp_course_note_v1:${enrollmentId}:${videoId}`;
}
export function formatStoredCourseNote(html: string, ts: number, localOnly = false): string {
  return JSON.stringify({ v: 1, ts, html, ...(localOnly ? { localOnly: true } : {}) });
}
export function parseStoredCourseNote(raw: string | null): StoredCourseNote {
  if (!raw) return { html: "", ts: 0 };
  try {
    const p = JSON.parse(raw) as { v?: number; ts?: unknown; html?: unknown; localOnly?: unknown };
    if (p && typeof p === "object" && p.v === 1 && typeof p.html === "string") {
      const ts = typeof p.ts === "number" && Number.isFinite(p.ts) ? p.ts : 0;
      return p.localOnly === true ? { html: p.html, ts, localOnly: true } : { html: p.html, ts };
    }
  } catch {}
  // Legacy plain-HTML entries (written before timestamps existed): oldest.
  return { html: raw, ts: 0 };
}
/**
 * Decide which copy of a note wins after load: the local cache or the server.
 * A strictly newer local copy wins (e.g. an edit saved offline whose server
 * PUT failed) and the caller re-saves it; otherwise the server copy wins —
 * including an empty server copy (note was cleared on another device).
 */
export function pickLoadedCourseNote(
  local: StoredCourseNote,
  remoteHtml: string,
  remoteUpdatedAt: string | null
): { html: string; source: "local" | "remote" } {
  // Local-only AI notes are this device's master copy: they intentionally
  // never reach the server, so they always win over any server copy.
  if (local.localOnly && local.html) return { html: local.html, source: "local" };
  const remoteTs = remoteUpdatedAt ? Date.parse(remoteUpdatedAt) : NaN;
  const hasRemoteTs = Number.isFinite(remoteTs);
  if (local.html !== remoteHtml && (!hasRemoteTs ? Boolean(local.html) : local.ts > remoteTs)) {
    return { html: local.html, source: "local" };
  }
  if (hasRemoteTs || remoteHtml) return { html: remoteHtml, source: "remote" };
  return { html: local.html, source: "local" };
}
export type CourseNoteStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
function resolveNoteStorage(store?: CourseNoteStorage): CourseNoteStorage | null {
  if (store) return store;
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}
/** Separate localStorage slot for the in-progress streaming chunk of an AI
 * generation. Written (throttled) as tokens arrive so an app kill mid-chunk
 * doesn't lose the partial; cleared as soon as a chunk is saved server-side.
 * Kept apart from the main note cache so a draft can never overwrite the
 * last completed (server-saved) note by timestamp precedence. */
export function courseNoteDraftKey(enrollmentId: string, videoId: string): string {
  return `sp_course_note_draft_v1:${enrollmentId}:${videoId}`;
}
export function writeCourseNoteDraft(
  enrollmentId: string,
  videoId: string,
  html: string,
  ts: number = Date.now(),
  store?: CourseNoteStorage
): void {
  try {
    resolveNoteStorage(store)?.setItem(courseNoteDraftKey(enrollmentId, videoId), formatStoredCourseNote(html, ts));
  } catch {}
}
export function readCourseNoteDraft(
  enrollmentId: string,
  videoId: string,
  store?: CourseNoteStorage
): StoredCourseNote {
  try {
    const storage = resolveNoteStorage(store);
    return parseStoredCourseNote(storage ? storage.getItem(courseNoteDraftKey(enrollmentId, videoId)) : null);
  } catch {
    return { html: "", ts: 0 };
  }
}
export function clearCourseNoteDraft(enrollmentId: string, videoId: string, store?: CourseNoteStorage): void {
  try {
    resolveNoteStorage(store)?.removeItem(courseNoteDraftKey(enrollmentId, videoId));
  } catch {}
}
const modelKey = (e: string, v: string) => `sp_course_note_model_v1:${e}:${v}`;
export function readNoteModels(e: string, v: string, store?: CourseNoteStorage): string[] {
  try {
    const storage = resolveNoteStorage(store);
    const parsed = JSON.parse((storage ? storage.getItem(modelKey(e, v)) : null) || "[]");
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
export function writeNoteModels(e: string, v: string, models: string[], store?: CourseNoteStorage): void {
  try {
    resolveNoteStorage(store)?.setItem(modelKey(e, v), JSON.stringify(models));
  } catch {}
}
export function clearNoteModels(e: string, v: string, store?: CourseNoteStorage): void {
  try {
    resolveNoteStorage(store)?.removeItem(modelKey(e, v));
  } catch {}
}
/** Last played position per lecture, saved locally as playback advances so a
 * refresh / app kill / leave-and-return resumes at the same second even if
 * the periodic server save hasn't happened yet. */
export interface CoursePlaybackPosition {
  sec: number;
  ts: number;
}
export function coursePositionKey(enrollmentId: string, videoId: string): string {
  return `sp_course_pos_v1:${enrollmentId}:${videoId}`;
}
export function writeCoursePosition(
  enrollmentId: string,
  videoId: string,
  sec: number,
  store?: CourseNoteStorage
): void {
  const clean = Math.floor(sec);
  if (!Number.isFinite(clean) || clean < 0) return;
  try {
    resolveNoteStorage(store)?.setItem(
      coursePositionKey(enrollmentId, videoId),
      JSON.stringify({ sec: clean, ts: Date.now() })
    );
  } catch {}
}
export function readCoursePosition(
  enrollmentId: string,
  videoId: string,
  store?: CourseNoteStorage
): CoursePlaybackPosition | null {
  try {
    const storage = resolveNoteStorage(store);
    const raw = storage ? storage.getItem(coursePositionKey(enrollmentId, videoId)) : null;
    if (!raw) return null;
    const p = JSON.parse(raw) as { sec?: unknown; ts?: unknown };
    const sec = typeof p?.sec === "number" && Number.isFinite(p.sec) && p.sec >= 0 ? Math.floor(p.sec) : NaN;
    if (!Number.isFinite(sec)) return null;
    return { sec, ts: typeof p.ts === "number" && Number.isFinite(p.ts) ? p.ts : 0 };
  } catch {
    return null;
  }
}
export function clearCoursePosition(enrollmentId: string, videoId: string, store?: CourseNoteStorage): void {
  try {
    resolveNoteStorage(store)?.removeItem(coursePositionKey(enrollmentId, videoId));
  } catch {}
}
export function notifyCourseNoteUpdated(
  enrollmentId: string,
  videoId: string,
  contentHtml: string,
  opts?: { ts?: number; localOnly?: boolean }
): void {
  try {
    if (typeof window !== "undefined") {
      localStorage.setItem(
        courseNoteCacheKey(enrollmentId, videoId),
        formatStoredCourseNote(
          contentHtml,
          opts?.ts !== undefined && Number.isFinite(opts.ts) ? opts.ts : Date.now(),
          opts?.localOnly === true
        )
      );
      window.dispatchEvent(
        new CustomEvent("sp-course-note-updated", { detail: { enrollmentId, videoId, contentHtml } })
      );
    }
  } catch {}
}

export type QuizMode = "solved" | "concept";

export async function generateCourseQuiz(body: {
  enrollmentId: string;
  videoId: string;
  videoTitle: string;
  videoDescription: string;
  activeChapter: string;
  chapterStartSec?: number;
  chapterEndSec?: number;
  mode?: QuizMode;
  chunkIndex?: number;
  count?: number;
}, signal?: AbortSignal): Promise<{
  success: boolean;
  mode?: QuizMode;
  partial?: boolean;
  questions: CourseQuizQuestion[];
  chunkIndex?: number;
  nextChunkIndex?: number | null;
  totalChunks?: number;
  coverageLabel?: string;
  hasTranscript?: boolean;
  transcriptUnavailable?: boolean;
  provider?: string;
  model?: string;
}> {
  return apiJson("/courses/quiz/generate", {
    method: "POST",
    signal,
    body: JSON.stringify({ ...body, provider: activeProviderPayload() }),
  });
}

export async function syncCourseChapters(enrollmentId: string): Promise<{
  updated: number;
  videos: Array<{
    youtube_video_id: string;
    description: string;
    chapters_json: CourseChapter[];
    duration_sec: number;
  }>;
}> {
  return apiJson(`/courses/${encodeURIComponent(enrollmentId)}/sync-chapters`, { method: "POST" });
}

export async function generateAiChapters(
  enrollmentId: string,
  videoId: string
): Promise<{ chapters: CourseChapter[] }> {
  return apiJson(
    `/courses/${encodeURIComponent(enrollmentId)}/videos/${encodeURIComponent(videoId)}/ai-chapters`,
    {
      method: "POST",
      body: JSON.stringify({ provider: activeProviderPayload() }),
    }
  );
}

const VIDEO_META_STORAGE_KEY = "sp_course_video_meta_v1";
const VIDEO_META_MAX_ENTRIES = 250;
const VIDEO_META_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface CachedVideoMeta {
  chapters: CourseChapter[];
  description?: string;
  ts: number;
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function getBrowserStorage(override?: StorageLike): StorageLike | null {
  if (override) return override;
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readCachedVideoMetaMap(storageOverride?: StorageLike): Record<string, CachedVideoMeta> {
  const store = getBrowserStorage(storageOverride);
  if (!store) return {};
  try {
    const raw = store.getItem(VIDEO_META_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, CachedVideoMeta>;
    if (!parsed || typeof parsed !== "object") return {};
    const now = Date.now();
    const valid: Record<string, CachedVideoMeta> = {};
    for (const [vid, entry] of Object.entries(parsed)) {
      if (!entry || typeof entry !== "object") continue;
      if (typeof entry.ts !== "number" || now - entry.ts > VIDEO_META_TTL_MS) continue;
      valid[vid] = {
        chapters: Array.isArray(entry.chapters) ? entry.chapters : [],
        ...(typeof entry.description === "string" ? { description: entry.description } : {}),
        ts: entry.ts,
      };
    }
    return valid;
  } catch {
    return {};
  }
}

export function writeCachedVideoMeta(
  entries: Array<{ videoId: string; chapters?: CourseChapter[]; description?: string }>,
  storageOverride?: StorageLike
): void {
  const store = getBrowserStorage(storageOverride);
  if (!store || !entries.length) return;
  try {
    const cur = readCachedVideoMetaMap(store);
    const now = Date.now();
    for (const item of entries) {
      if (!item.videoId) continue;
      const prev = cur[item.videoId];
      const nextChaps =
        item.chapters !== undefined ? item.chapters : prev?.chapters || [];
      const nextDesc =
        typeof item.description === "string" && item.description
          ? item.description.slice(0, 6000)
          : prev?.description;
      cur[item.videoId] = {
        chapters: nextChaps,
        ...(nextDesc ? { description: nextDesc } : {}),
        ts: now,
      };
    }

    const keys = Object.keys(cur);
    if (keys.length > VIDEO_META_MAX_ENTRIES) {
      keys.sort((a, b) => (cur[a]?.ts || 0) - (cur[b]?.ts || 0));
      for (const k of keys.slice(0, keys.length - VIDEO_META_MAX_ENTRIES)) {
        delete cur[k];
      }
    }
    store.setItem(VIDEO_META_STORAGE_KEY, JSON.stringify(cur));
  } catch {
    // Fallback if quota is exceeded: trim half the cache and retry
    try {
      const store2 = getBrowserStorage(storageOverride);
      if (!store2) return;
      const cur = readCachedVideoMetaMap(store2);
      const keys = Object.keys(cur).sort((a, b) => (cur[a]?.ts || 0) - (cur[b]?.ts || 0));
      for (const k of keys.slice(0, Math.ceil(keys.length / 2))) {
        delete cur[k];
      }
      store2.setItem(VIDEO_META_STORAGE_KEY, JSON.stringify(cur));
    } catch {}
  }
}
