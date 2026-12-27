import { apiFetch } from "./api";

export async function loadStudyBank<T>(path: string, signal: AbortSignal): Promise<T> {
  const res = await apiFetch("/study-banks/" + path, { signal, cache: "no-store" });
  if (res.status === 401) throw new Error("Sign in to open this question bank.");
  if (res.status === 402 || res.status === 403) throw new Error("You need an active pass covering this question bank.");
  if (!res.ok) throw new Error("Could not load questions. Please try again.");
  return res.json();
}
