"use client";

import { apiFetch } from "./api";
import { getLocalProfile } from "./supabase";
import type { AssembledQuiz } from "./types";

export interface PrefetchedQuizPayload {
  ok: boolean;
  status: number;
  detail: string;
  attempt: string | null;
  attemptStatus: string | null;
  ak: string | null;
  quiz: AssembledQuiz | null;
}

interface CacheEntry {
  ts: number;
  userId: string;
  promise: Promise<PrefetchedQuizPayload | null>;
}

const PREFETCH_TTL_MS = 600_000;
const DEDUPE_MS = 600_000;
const _cache = new Map<string, CacheEntry>();

function makeKey(quizId: string, section = ""): string {
  return `${quizId}::${section}`;
}

export async function fetchQuizPayload(
  quizId: string,
  section = ""
): Promise<PrefetchedQuizPayload | null> {
  try {
    const qs = section ? `?section=${encodeURIComponent(section)}` : "";
    const res = await apiFetch(`/quizzes/${encodeURIComponent(quizId)}${qs}`);
    const attempt = res.headers.get("X-SP-Attempt");
    const attemptStatus = res.headers.get("X-SP-Attempt-Status");
    const ak = res.headers.get("X-SP-AK");
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      return {
        ok: false,
        status: res.status,
        detail: String((body && (body.detail || body.error)) || `HTTP ${res.status}`),
        attempt,
        attemptStatus,
        ak,
        quiz: null,
      };
    }
    const quiz = (await res.json()) as AssembledQuiz;
    return {
      ok: true,
      status: res.status,
      detail: "",
      attempt,
      attemptStatus,
      ak,
      quiz,
    };
  } catch {
    return null;
  }
}

export function prefetchQuiz(quizId: string, section = ""): void {
  if (typeof window === "undefined" || !quizId || quizId === "saved-custom") return;
  const userId = getLocalProfile()?.id || "";
  if (!userId) return;

  const key = makeKey(quizId, section);
  const existing = _cache.get(key);
  const now = Date.now();
  if (existing && existing.userId === userId && now - existing.ts < DEDUPE_MS) {
    return;
  }

  _cache.set(key, { ts: now, userId, promise: fetchQuizPayload(quizId, section) });
}

export function prefetchQuizFromUrl(testUrl: string): void {
  try {
    const qIdx = testUrl.indexOf("?");
    if (qIdx < 0) return;
    const sp = new URLSearchParams(testUrl.slice(qIdx + 1));
    const id = sp.get("id") || "";
    const section = sp.get("section") || "";
    if (id) prefetchQuiz(id, section);
  } catch {
    // ignore malformed URLs
  }
}

export function consumePrefetchedQuiz(
  quizId: string,
  section = ""
): Promise<PrefetchedQuizPayload | null> | null {
  if (typeof window === "undefined" || !quizId || quizId === "saved-custom") return null;
  const userId = getLocalProfile()?.id || "";
  if (!userId) return null;

  const key = makeKey(quizId, section);
  const entry = _cache.get(key);
  if (!entry) return null;
  _cache.delete(key);
  if (entry.userId !== userId || Date.now() - entry.ts > PREFETCH_TTL_MS) {
    return null;
  }
  return entry.promise;
}
