import { getAccessToken } from "@/lib/api";
import type { SubjectData } from "./GeneralAwarenessClient";

// Cache only titles and counts in memory, scoped to the active session.
type Catalog = Record<string, SubjectData>;
let cache: { token: string; expires: number; value: Promise<Catalog> } | undefined;

export async function catalog() {
  const token = await getAccessToken();
  if (!token) {
    cache = undefined;
    throw new Error("Sign in to access General Awareness.");
  }
  if (cache?.token === token && cache.expires > Date.now()) return cache.value;
  const value = fetch("/api/general-awareness/catalog", {
    headers: { Authorization: "Bearer " + token },
    cache: "no-store",
  }).then(async res => {
    if (!res.ok) throw Object.assign(new Error(res.status === 401 ?
      "Sign in to access General Awareness." : "Could not load catalogue."), { status: res.status });
    return await res.json() as Catalog;
  });
  cache = { token, expires: Date.now() + 30000, value };
  value.catch(() => { if (cache?.value === value) cache = undefined; });
  return value;
}
