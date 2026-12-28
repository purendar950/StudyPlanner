"use client";

import { getSupabase, updatePassesFromHeader } from "./supabase";

const API_BASE = "/api";

export async function getAccessToken(): Promise<string | null> {
  const client = getSupabase();
  if (!client) return null;
  const { data } = await client.auth.getSession();
  return data.session?.access_token ?? null;
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await getAccessToken();
  const headers = new Headers(init.headers || {});
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  // Leave caller-managed cancellation and long-running AI/stream requests alone.
  const timeout = !init.signal && (!init.method || init.method.toUpperCase()==="GET")
    && !/^\/?(ai|courses|builder)\//.test(path) && typeof AbortSignal.timeout === "function"
    ? AbortSignal.timeout(25000) : undefined;
  const res = await fetch(`${API_BASE}${path.startsWith("/") ? path : `/${path}`}`, {
    ...init,
    signal: init.signal ?? timeout,
    headers,
  });
  updatePassesFromHeader(res.headers.get("X-SP-Access"));
  return res;
}

export async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await apiFetch(path, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error((data && (data.detail || data.error)) || `HTTP ${res.status}`) as Error & {
      status?: number;
      pkg?: string | null;
    };
    err.status = res.status;
    err.pkg = res.headers.get("X-SP-Pkg");
    throw err;
  }
  return data as T;
}
