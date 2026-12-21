"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { UserPass, UserProfile } from "./types";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
const VAULT_KEY = "sp_vault";
const VAULT_SALT = "sp_vault_key_99";

let _client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient | null {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
  if (!_client) {
    _client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  }
  return _client;
}

export function getLocalProfile(): UserProfile | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(VAULT_KEY);
    if (!raw) return null;
    const decoded = decodeURIComponent(escape(atob(raw))).replace(VAULT_SALT, "");
    const parsed = JSON.parse(decoded) as UserProfile;
    return parsed && parsed.id ? parsed : null;
  } catch {
    return null;
  }
}

export function saveLocalProfile(profile: UserProfile): void {
  if (typeof window === "undefined") return;
  // SECURITY NOTE: sp_vault is an unauthenticated client UI cache only (never an authorization source;
  // all API gates re-verify JWT + DB entitlements). Strip PII fields (email/mobile) before persisting.
  const sanitized: UserProfile = {
    ...profile,
    email: "",
    mobile: "",
  };
  const json = JSON.stringify(sanitized) + VAULT_SALT;
  const encoded = btoa(unescape(encodeURIComponent(json)));
  try {
    localStorage.setItem(VAULT_KEY, encoded);
    localStorage.setItem("sp_ek", JSON.stringify({ u: profile.id, ek: profile.username }));
    window.dispatchEvent(new Event("spProfileUpdated"));
  } catch {}
}

export function clearLocalProfile(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(VAULT_KEY);
    localStorage.removeItem("sp_ek");
    window.dispatchEvent(new Event("spProfileUpdated"));
  } catch {}
}

export function hasPassFor(pkgs: string | string[] | undefined, profile?: UserProfile | null): boolean {
  const p = profile ?? getLocalProfile();
  if (!p) return false;
  const nowS = Math.floor(Date.now() / 1000);
  const req = (Array.isArray(pkgs) ? pkgs : pkgs ? [pkgs] : [])
    .map((x) => String(x || "").trim().toLowerCase())
    .filter(Boolean);

  if (Array.isArray(p.passes) && p.passes.length > 0) {
    return p.passes.some((pass) => {
      if (!pass || pass.exp <= nowS) return false;
      const inc = new Set((pass.includes || []).map((s) => String(s || "").trim().toLowerCase()));
      if (inc.has("rrb")) inc.add("railway");
      if (inc.has("railway")) inc.add("rrb");
      if (inc.has("all") || req.length === 0) return true;
      return req.some((r) => inc.has(r));
    });
  }
  return Boolean(p.is_paid);
}

export function updatePassesFromHeader(rawHeader: string | null): void {
  if (!rawHeader) return;
  try {
    const passes = JSON.parse(rawHeader) as UserPass[];
    const p = getLocalProfile();
    if (!p || !Array.isArray(passes)) return;
    saveLocalProfile({ ...p, passes, is_paid: passes.some((x) => x.exp > Math.floor(Date.now() / 1000)) });
  } catch {}
}

export async function fetchAndCacheProfile(force = false): Promise<UserProfile | null> {
  const client = getSupabase();
  if (!client) return null;
  const { data: sessionData } = await client.auth.getSession();
  const user = sessionData.session?.user;
  if (!user) {
    clearLocalProfile();
    return null;
  }
  const existing = getLocalProfile();
  const cached = existing && existing.id === user.id && existing.username ? existing : null;
  // Always revalidate: a cached profile can hold stale pass coverage (for
  // example after fixing catalog RLS), so the cache is only a fallback.
  let row: Record<string, unknown> | null = null;
  const fullRes = await client
    .from("profiles")
    .select(
      "id,email,username,full_name,mobile,state,target_exam,onboarding_completed,role,is_paid,expires_at,created_at,user_passes(package_id,exp,packages(name,package_items(pkg)))"
    )
    .eq("id", user.id)
    .maybeSingle();

  if (fullRes.error) {
    const baseRes = await client
      .from("profiles")
      .select("id,email,username,full_name,mobile,role,is_paid,expires_at,created_at,user_passes(package_id,exp,packages(name,package_items(pkg)))")
      .eq("id", user.id)
      .maybeSingle();
    row = (baseRes.data as Record<string, unknown> | null) ?? null;
  } else {
    row = (fullRes.data as Record<string, unknown> | null) ?? null;
  }
  if (!row) return cached;

  const prevPasses = new Map((cached?.passes || []).map((p) => [p.id, p]));
  const passes: UserPass[] = Array.isArray(row.user_passes)
    ? (row.user_passes as Array<Record<string, unknown>>).map((up) => {
        const pk = (up.packages as Record<string, unknown>) || {};
        const items = Array.isArray(pk.package_items)
          ? (pk.package_items as Array<{ pkg?: string }>).map((x) => x.pkg || "").filter(Boolean)
          : [];
        const expMs = up.exp ? Date.parse(String(up.exp)) : 0;
        const prev = prevPasses.get(String(up.package_id));
        return {
          id: String(up.package_id),
          name: String(pk.name || prev?.name || up.package_id),
          exp: Math.floor(expMs / 1000),
          // An empty join result means the catalog rows were unreadable, not
          // that the pass covers nothing: keep the last known coverage.
          includes: (items.length ? items : prev?.includes || []).sort(),
        };
      })
    : [];

  const meta = (user.user_metadata || {}) as Record<string, unknown>;
  const emailVal = String(row.email || user.email || "");
  const fallbackName = emailVal ? emailVal.split("@")[0] : "Aspirant";
  const fullNameVal = String(row.full_name || meta.full_name || "");
  const mobileVal = String(row.mobile || meta.mobile || "");
  const stateVal = String(row.state || meta.state || "");
  const targetExamVal = String(row.target_exam || meta.target_exam || "");
  const onboarded = Boolean(
    row.onboarding_completed ||
      meta.onboarding_completed ||
      (fullNameVal.trim() && mobileVal.trim() && stateVal.trim() && targetExamVal.trim())
  );

  const profile: UserProfile = {
    id: user.id,
    email: emailVal,
    username: String(row.username || meta.username || fallbackName),
    full_name: fullNameVal,
    mobile: mobileVal,
    state: stateVal,
    target_exam: targetExamVal,
    onboarding_completed: onboarded,
    role: String(row.role || "user"),
    is_paid: Boolean(row.is_paid) || passes.some((x) => x.exp > Math.floor(Date.now() / 1000)),
    expires_at: (row.expires_at as string | null | undefined) || null,
    created_at: (row.created_at as string | null | undefined) || user.created_at || null,
    passes,
  };

  saveLocalProfile(profile);
  return profile;
}
