"use client";

import { apiJson } from "./api";
import { getActiveProvider, loadAiConfig } from "./ai-client";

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
      return {
        baseUrl: custom.baseUrl,
        apiKey: custom.apiKey || "",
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
  body: { completed?: boolean; watchedSec?: number }
): Promise<void> {
  await apiJson(
    `/courses/${encodeURIComponent(enrollmentId)}/videos/${encodeURIComponent(videoId)}/progress`,
    { method: "PATCH", body: JSON.stringify(body) }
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

export async function courseAiChat(body: {
  enrollmentId: string;
  videoId: string;
  videoTitle: string;
  videoDescription: string;
  timestamp: number;
  activeChapter: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
}): Promise<{ reply: string; provider: string; model: string }> {
  return apiJson("/courses/ai/chat", {
    method: "POST",
    body: JSON.stringify({ ...body, provider: activeProviderPayload() }),
  });
}

export async function generateCourseQuiz(body: {
  enrollmentId: string;
  videoId: string;
  videoTitle: string;
  videoDescription: string;
  activeChapter: string;
}): Promise<{ success: boolean; questions: CourseQuizQuestion[]; provider?: string; model?: string }> {
  return apiJson("/courses/quiz/generate", {
    method: "POST",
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
