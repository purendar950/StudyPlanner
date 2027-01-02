"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { UserPass, UserProfile } from "./types";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
const VAULT_KEY = "sp_vault";
const VAULT_SALT = "sp_vault_key_99";
const STALE_PASS_KEY = "sp_pass_stale_ts";
const STALE_PASS_THROTTLE_MS = 600_000;

let _client: SupabaseClient | null = null;
let _storageBound = false;

function ensureCrossTabSync(): void {
  if (typeof window === "undefined" || _storageBound) return;
  _storageBound = true;
  window.addEventListener("storage", (e) => {
    if (e.key === VAULT_KEY) {
      try {
        window.dispatchEvent(new Event("spProfileUpdated"));
      } catch {}
    }
  });
}

function normExpSec(exp: unknown): number {
  if (exp == null || exp === "") return 0;
  if (typeof exp === "number") return exp > 1e12 ? Math.floor(exp / 1000) : Math.floor(exp);
  const ms = Date.parse(String(exp));
  return Number.isNaN(ms) ? 0 : Math.floor(ms / 1000);
}

function maybeHealStalePasses(p: UserProfile | null): void {
  if (typeof window === "undefined" || !p?.id || !p.is_paid) return;
  const nowS = Math.floor(Date.now() / 1000);
  const expS = normExpSec(p.expires_at);
  const hasActive = (p.passes || []).some((x) => x && normExpSec(x.exp) > nowS);
  if (hasActive) return;
  if (expS > 0 && expS <= nowS) return;
  try {
    const last = Number(sessionStorage.getItem(STALE_PASS_KEY) || 0);
    if (Date.now() - last < STALE_PASS_THROTTLE_MS) return;
    sessionStorage.setItem(STALE_PASS_KEY, String(Date.now()));
    setTimeout(() => {
      void fetchAndCacheProfile(true);
    }, 0);
  } catch {}
}

export function getSupabase(): SupabaseClient | null {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
  if (!_client) {
    _client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  }
  return _client;
}

export function getLocalProfile(): UserProfile | null {
  if (typeof window === "undefined") return null;
  ensureCrossTabSync();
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

const ALL_ACCESS_IDS = new Set([
  "all",
  "all-access",
  "all-exams",
  "complete",
  "complete-all-exams",
  "pro-all",
]);

export interface ActivePassSummary {
  isPaid: boolean;
  hasAllExams: boolean;
  activePass: UserPass | null;
  activePasses: UserPass[];
  scopeLabel: string;
}

export function getActivePassSummary(profile?: UserProfile | null): ActivePassSummary {
  // AppShell passes null on the server and its first client render, before it loads the profile.
  const p = profile === undefined ? getLocalProfile() : profile;
  if (!p) {
    return { isPaid: false, hasAllExams: false, activePass: null, activePasses: [], scopeLabel: "₹99 Offer" };
  }
  maybeHealStalePasses(p);
  const nowS = Math.floor(Date.now() / 1000);
  const activePasses = (p.passes || [])
    .filter((pass) => pass && normExpSec(pass.exp) > nowS)
    .sort((a, b) => normExpSec(b.exp) - normExpSec(a.exp));
  const activePass = activePasses[0] || null;
  const legacyValid = Boolean(p.is_paid) && (normExpSec(p.expires_at) === 0 || normExpSec(p.expires_at) > nowS);
  const isPaid = Boolean(activePass || legacyValid);
  const hasAllExams =
    activePasses.some((pass) => {
      const pid = String(pass.id || "").trim().toLowerCase();
      const inc = (pass.includes || []).map((x) => String(x || "").trim().toLowerCase());
      return (
        ALL_ACCESS_IDS.has(pid) ||
        inc.includes("all") ||
        inc.includes("all-access") ||
        inc.includes("all-exams")
      );
    }) || (legacyValid && activePasses.length === 0);
  const scopeLabel = !isPaid
    ? "₹99 Offer"
    : hasAllExams
    ? "ALL EXAMS"
    : String(activePass?.name || activePass?.id || "PRO").toUpperCase();
  return { isPaid, hasAllExams, activePass, activePasses, scopeLabel };
}

export function hasPassFor(pkgs: string | string[] | undefined, profile?: UserProfile | null): boolean {
  const p = profile ?? getLocalProfile();
  if (!p) return false;
  maybeHealStalePasses(p);
  const nowS = Math.floor(Date.now() / 1000);
  const req = (Array.isArray(pkgs) ? pkgs : pkgs ? [pkgs] : [])
    .map((x) => String(x || "").trim().toLowerCase())
    .filter(Boolean);

  if (Array.isArray(p.passes) && p.passes.length > 0) {
    return p.passes.some((pass) => {
      if (!pass) return false;
      const expS = normExpSec(pass.exp);
      if (expS <= nowS) return false;
      const pid = String(pass.id || "").trim().toLowerCase();
      const inc = new Set(
        (pass.includes || []).map((s) => String(s || "").trim().toLowerCase()).filter(Boolean)
      );
      if (inc.has("rrb") || pid === "rrb") inc.add("railway");
      if (inc.has("railway") || pid === "railway") inc.add("rrb");
      if (
        ALL_ACCESS_IDS.has(pid) ||
        inc.has("all") ||
        inc.has("all-access") ||
        inc.has("all-exams") ||
        req.length === 0
      ) {
        return true;
      }
      return req.some((r) => inc.has(r) || pid === r);
    });
  }
  return Boolean(p.is_paid) && (normExpSec(p.expires_at) === 0 || normExpSec(p.expires_at) > nowS);
}

export function updatePassesFromHeader(rawHeader: string | null): void {
  if (!rawHeader) return;
  try {
    const incoming = JSON.parse(rawHeader) as UserPass[];
    const p = getLocalProfile();
    if (!p || !Array.isArray(incoming)) return;
    const prevById = new Map((p.passes || []).map((x) => [String(x.id), x]));
    const next: UserPass[] = incoming
      .map((x) => {
        const id = String(x.id);
        const old = prevById.get(id);
        const inc = Array.isArray(x.includes) ? x.includes.slice().sort() : [];
        return {
          id,
          name: old?.name || x.name || id,
          exp: normExpSec(x.exp),
          includes: inc.length ? inc : ALL_ACCESS_IDS.has(id.toLowerCase()) ? ["all"] : old?.includes || [],
        };
      })
      .sort((a, b) => b.exp - a.exp);
    if (JSON.stringify(next) === JSON.stringify(p.passes || [])) return;
    const nowS = Math.floor(Date.now() / 1000);
    saveLocalProfile({ ...p, passes: next, is_paid: next.some((x) => x.exp > nowS) });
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
  let passes: UserPass[] = Array.isArray(row.user_passes)
    ? (row.user_passes as Array<Record<string, unknown>>).map((up) => {
        const pk = (up.packages as Record<string, unknown>) || {};
        const items = Array.isArray(pk.package_items)
          ? (pk.package_items as Array<{ pkg?: string }>).map((x) => x.pkg || "").filter(Boolean)
          : [];
        const expMs = up.exp ? Date.parse(String(up.exp)) : 0;
        const pid = String(up.package_id);
        const prev = prevPasses.get(pid);
        const mergedInc = items.length ? items : prev?.includes || [];
        return {
          id: pid,
          name: String(pk.name || prev?.name || pid),
          exp: Math.floor(expMs / 1000),
          // An empty join result means the catalog rows were unreadable, not
          // that the pass covers nothing: keep the last known coverage and
          // normalize known all-access packages immediately.
          includes: (mergedInc.length ? mergedInc : ALL_ACCESS_IDS.has(pid.toLowerCase()) ? ["all"] : []).sort(),
        };
      })
    : [];

  // Fallback to service-role /api/profile/me if any active pass returned empty includes (e.g. RLS blocked join)
  const nowS = Math.floor(Date.now() / 1000);
  const accessToken = sessionData.session?.access_token;
  if (accessToken && passes.some((p) => p.exp > nowS && p.includes.length === 0)) {
    try {
      const apiBase = (process.env.NEXT_PUBLIC_API_BASE || "/api").replace(/\/+$/, "");
      const res = await fetch(`${apiBase}/profile/me`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (res.ok) {
        const body = (await res.json()) as { passes?: UserPass[] };
        if (Array.isArray(body?.passes) && body.passes.length > 0) {
          passes = body.passes.map((bp) => ({
            id: String(bp.id),
            name: String(bp.name || bp.id),
            exp: Number(bp.exp || 0),
            includes: Array.isArray(bp.includes) ? [...bp.includes].sort() : [],
          }));
        }
      }
    } catch {}
  }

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
