"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Crown,
  LogOut,
  Pencil,
  Receipt,
  RefreshCw,
  Settings,
  Ticket,
  Trash2,
  User,
} from "lucide-react";
import { apiJson } from "@/lib/api";
import { clearLocalAiConfig } from "@/lib/ai-client";
import {
  clearLocalProfile,
  fetchAndCacheProfile,
  getLocalProfile,
  getSupabase,
  saveLocalProfile,
} from "@/lib/supabase";
import type { PaymentReceipt, UserPass, UserProfile } from "@/lib/types";
import { PaymentReceiptsModal } from "@/components/profile/PaymentReceiptsModal";
import { TelegramSettingsCard } from "@/components/TelegramSettingsCard";
import { INDIAN_STATES_AND_UTS, TARGET_EXAM_OPTIONS } from "@/lib/constants/onboarding";

function fmtDate(raw?: string | number | null): string {
  if (!raw) return "—";
  const d = typeof raw === "number" ? new Date(raw * 1000) : new Date(raw);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export default function ProfilePage() {
  const router = useRouter();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [passes, setPasses] = useState<UserPass[]>([]);
  const [payments, setPayments] = useState<PaymentReceipt[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState("");
  const [receiptsOpen, setReceiptsOpen] = useState(false);

  const [editField, setEditField] = useState<"username" | "full_name" | "email" | "mobile" | "state" | "target_exam" | null>(null);
  const [editVal, setEditVal] = useState("");
  const [savingField, setSavingField] = useState(false);

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? "" : cur)), 3200);
  };

  const loadFromServer = useCallback(async (showSpin = false) => {
    if (showSpin) setRefreshing(true);
    try {
      const cached = await fetchAndCacheProfile(true);
      if (!cached) {
        setProfile(null);
        setLoading(false);
        return;
      }
      setProfile(cached);
      setPasses(cached.passes || []);

      const data = await apiJson<{
        profile?: Partial<UserProfile>;
        passes?: UserPass[];
        payments?: PaymentReceipt[];
      }>("/profile/me").catch(() => null);

      if (data?.profile) {
        const merged: UserProfile = {
          ...cached,
          ...data.profile,
          username: data.profile.username || cached.username,
          full_name: data.profile.full_name || cached.full_name,
          email: data.profile.email || cached.email,
          mobile: data.profile.mobile ?? cached.mobile ?? "",
          state: data.profile.state ?? cached.state ?? "",
          target_exam: data.profile.target_exam ?? cached.target_exam ?? "",
          onboarding_completed:
            typeof data.profile.onboarding_completed === "boolean"
              ? data.profile.onboarding_completed
              : cached.onboarding_completed,
          created_at: data.profile.created_at ?? cached.created_at ?? null,
          passes: data.passes || cached.passes || [],
          is_paid: Boolean(data.profile.is_paid) || (data.passes || []).some((x) => x.exp > Math.floor(Date.now() / 1000)),
        };
        saveLocalProfile(merged);
        setProfile(merged);
        setPasses(merged.passes);
        setPayments(data.payments || []);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const local = getLocalProfile();
    if (local) {
      setProfile(local);
      setPasses(local.passes || []);
    }
    loadFromServer(false);
    const onProf = () => {
      const lp = getLocalProfile();
      if (!lp) {
        setProfile(null);
        return;
      }
      setProfile((cur) =>
        cur && cur.id === lp.id
          ? { ...lp, email: lp.email || cur.email, mobile: lp.mobile || cur.mobile }
          : lp
      );
    };
    window.addEventListener("spProfileUpdated", onProf);
    return () => window.removeEventListener("spProfileUpdated", onProf);
  }, [loadFromServer]);

  const activePass = useMemo(() => {
    const nowS = Math.floor(Date.now() / 1000);
    const valid = passes.filter((p) => p.exp > nowS).sort((a, b) => b.exp - a.exp);
    return valid[0] || null;
  }, [passes]);

  const daysLeft = useMemo(() => {
    const nowS = Math.floor(Date.now() / 1000);
    const expS = activePass?.exp || (profile?.expires_at ? Math.floor(Date.parse(profile.expires_at) / 1000) : 0);
    if (!expS || expS <= nowS) return 0;
    return Math.max(1, Math.ceil((expS - nowS) / 86400));
  }, [activePass, profile?.expires_at]);

  const expiryText = useMemo(() => {
    if (activePass?.exp) return fmtDate(activePass.exp);
    if (profile?.expires_at) return fmtDate(profile.expires_at);
    return "Free tier";
  }, [activePass, profile?.expires_at]);

  const startEdit = (field: "username" | "full_name" | "email" | "mobile" | "state" | "target_exam", current: string) => {
    setEditField(field);
    setEditVal(current || "");
  };

  const saveEdit = async () => {
    if (!editField || savingField) return;
    setSavingField(true);
    try {
      const trimmed = editVal.trim();
      if (editField === "email") {
        const cleanEmail = trimmed.toLowerCase();
        if (!cleanEmail || cleanEmail.includes("%") || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
          throw new Error("Enter a valid email address.");
        }
        const sb = getSupabase();
        if (!sb) throw new Error("Authentication client is not configured.");
        const { error } = await sb.auth.updateUser(
          { email: cleanEmail },
          { emailRedirectTo: window.location.origin + "/profile" }
        );
        if (error) throw error;
        setEditField(null);
        notify(`Verification link sent to ${cleanEmail}. Check your inbox to confirm.`);
        return;
      }

      await apiJson<{ ok: boolean }>("/profile/me", {
        method: "PATCH",
        body: JSON.stringify({ [editField]: trimmed }),
      });
      setEditField(null);
      await loadFromServer(true);
      notify("Profile updated!");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not update field");
    } finally {
      setSavingField(false);
    }
  };

  const handleLogout = async () => {
    const sb = getSupabase();
    clearLocalProfile();
    clearLocalAiConfig();
    if (sb) await sb.auth.signOut();
    router.push("/");
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirm.trim().toUpperCase() !== "DELETE" || deleting) return;
    setDeleting(true);
    try {
      await apiJson<{ ok: boolean }>("/profile/me", { method: "DELETE" });
      const sb = getSupabase();
      clearLocalProfile();
      if (sb) await sb.auth.signOut().catch(() => {});
      setDeleteOpen(false);
      router.push("/");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Failed to delete account");
    } finally {
      setDeleting(false);
    }
  };

  if (loading && !profile) {
    return (
      <main className="mmh-prof-wrap">
        <div className="sp-card" style={{ padding: 28, textAlign: "center", color: "var(--muted)" }}>
          Loading profile...
        </div>
      </main>
    );
  }

  if (!profile) {
    return (
      <main className="mmh-prof-wrap">
        <div className="sp-card" style={{ padding: 32, textAlign: "center" }}>
          <h2 style={{ margin: "0 0 8px" }}>Sign in to view My Profile</h2>
          <p style={{ color: "var(--muted)", margin: "0 0 18px", fontSize: 13.5 }}>
            Manage your account details, active exam passes, and payment receipts.
          </p>
          <button
            type="button"
            className="sp-btn sp-btn-primary"
            onClick={() => window.dispatchEvent(new Event("spOpenAuth"))}
          >
            Login / Create Account
          </button>
        </div>
      </main>
    );
  }

  const displayName = profile.full_name || profile.username || profile.email.split("@")[0] || "Student";
  const initial = displayName.charAt(0).toUpperCase();
  const ringPct = Math.min(100, Math.max(8, Math.round((daysLeft / 365) * 100)));
  const ringR = 25;
  const ringC = 2 * Math.PI * ringR;
  const ringDash = ringC - (ringPct / 100) * ringC;

  const accountRows: Array<{
    key: "username" | "full_name" | "email" | "mobile" | "state" | "target_exam";
    label: string;
    val: string;
  }> = [
    { key: "username", label: "USERNAME", val: profile.username || "" },
    { key: "full_name", label: "FULL NAME", val: profile.full_name || "" },
    { key: "email", label: "EMAIL", val: profile.email || "" },
    { key: "mobile", label: "MOBILE", val: profile.mobile || "" },
    { key: "state", label: "STATE / UT", val: profile.state || "" },
    { key: "target_exam", label: "TARGET EXAM", val: profile.target_exam || "" },
  ];

  return (
    <main className="mmh-prof-wrap">
      {toast && <div className="mmh-toast">{toast}</div>}

      <div className="mmh-prof-toprow">
        <button type="button" className="mmh-circle-btn" onClick={() => router.back()} aria-label="Back">
          <ChevronLeft size={17} />
        </button>
        <h1 style={{ margin: 0, fontSize: 20, fontWeight: 800 }}>My Profile</h1>
      </div>

      {/* Hero Profile + Active Pass Banner */}
      <section className="sp-card mmh-prof-hero">
        <div className="mmh-prof-id">
          <div className="mmh-prof-avatar">{initial}</div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: "-0.02em" }}>{displayName}</div>
            <div style={{ fontSize: 13.5, color: "var(--primary)", fontWeight: 700, marginTop: 2 }}>
              @{profile.username || "student"}
            </div>
            <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 2, wordBreak: "break-all" }}>
              {profile.email}
            </div>
          </div>
        </div>

        <div className="mmh-prof-passbox">
          {daysLeft > 0 ? (
            <div className="mmh-ring-wrap">
              <svg width="64" height="64" viewBox="0 0 64 64">
                <circle cx="32" cy="32" r={ringR} stroke="rgba(245, 158, 11, 0.2)" strokeWidth="5" fill="none" />
                <circle
                  cx="32"
                  cy="32"
                  r={ringR}
                  stroke="#f59e0b"
                  strokeWidth="5"
                  fill="none"
                  strokeLinecap="round"
                  strokeDasharray={ringC}
                  strokeDashoffset={ringDash}
                  transform="rotate(-90 32 32)"
                />
              </svg>
              <div className="mmh-ring-txt">
                <strong>{daysLeft}</strong>
                <span>DAYS</span>
              </div>
            </div>
          ) : (
            <div className="mmh-ring-wrap">
              <div className="mmh-ring-empty">
                <Crown size={22} color="#94a3b8" />
              </div>
            </div>
          )}

          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span style={{ fontWeight: 800, fontSize: 15.5, color: daysLeft > 0 ? "#fbbf24" : "var(--text)" }}>
                {activePass ? activePass.name : profile.is_paid ? "Complete Pass" : "Free Account"}
              </span>
              {daysLeft > 0 && (
                <span className="sp-badge sp-badge-free" style={{ fontSize: 10.5 }}>ACTIVE</span>
              )}
            </div>
            <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 4 }}>
              {daysLeft > 0 ? `Valid till ${expiryText}` : "Upgrade for unlimited PYQs & mocks"}
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
              <Link href="/my-passes" className="sp-btn" style={{ padding: "6px 12px", fontSize: 12.5 }}>
                My Passes
              </Link>
              <Link
                href="/my-passes#explore"
                className="sp-btn"
                style={{
                  padding: "6px 14px",
                  fontSize: 12.5,
                  background: "linear-gradient(135deg, #f59e0b, #d97706)",
                  borderColor: "#f59e0b",
                  color: "#fff",
                  fontWeight: 700,
                }}
              >
                {daysLeft > 0 ? "Extend" : "Upgrade"}
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* 3-Column Bento Grid matching mockmatrixhub.in/profile */}
      <section className="mmh-prof-grid">
        {/* Card 1: Account */}
        <div className="sp-card mmh-prof-col">
          <div className="mmh-col-head">
            <User size={16} color="var(--primary)" />
            <span>Account</span>
          </div>

          <div className="mmh-acc-list">
            {accountRows.map((row) => (
              <div key={row.key} className="mmh-acc-row">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="mmh-acc-lbl">{row.label}</div>
                  {editField === row.key ? (
                    <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
                      {row.key === "state" || row.key === "target_exam" ? (
                        <select
                          value={editVal}
                          onChange={(e) => setEditVal(e.target.value)}
                          style={{
                            flex: 1,
                            minWidth: 0,
                            padding: "6px 9px",
                            fontSize: 13,
                            borderRadius: 8,
                            border: "1px solid var(--primary)",
                            background: "var(--surface-2)",
                            color: "var(--text)",
                          }}
                        >
                          <option value="">
                            {row.key === "state" ? "Select State / UT" : "Select Target Exam"}
                          </option>
                          {(row.key === "state" ? INDIAN_STATES_AND_UTS : TARGET_EXAM_OPTIONS).map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          value={editVal}
                          onChange={(e) => setEditVal(e.target.value)}
                          style={{
                            flex: 1,
                            minWidth: 0,
                            padding: "6px 9px",
                            fontSize: 13,
                            borderRadius: 8,
                            border: "1px solid var(--primary)",
                            background: "var(--surface-2)",
                            color: "var(--text)",
                          }}
                        />
                      )}
                      <button
                        type="button"
                        className="sp-btn sp-btn-primary"
                        style={{ padding: "6px 10px", fontSize: 12 }}
                        disabled={savingField}
                        onClick={saveEdit}
                      >
                        {savingField ? "..." : "Save"}
                      </button>
                      <button
                        type="button"
                        className="sp-btn"
                        style={{ padding: "6px 9px", fontSize: 12 }}
                        onClick={() => setEditField(null)}
                      >
                        ✕
                      </button>
                    </div>
                  ) : (
                    <div className="mmh-acc-val">{row.val || "—"}</div>
                  )}
                </div>
                {editField !== row.key && (
                  <button
                    type="button"
                    className="mmh-circle-btn"
                    onClick={() => startEdit(row.key, row.val)}
                    title={`Edit ${row.label.toLowerCase()}`}
                    aria-label={`Edit ${row.label.toLowerCase()}`}
                  >
                    <Pencil size={13} color="var(--primary)" />
                  </button>
                )}
              </div>
            ))}

            <div className="mmh-acc-row" style={{ borderBottom: 0 }}>
              <div>
                <div className="mmh-acc-lbl">MEMBER SINCE</div>
                <div className="mmh-acc-val">{fmtDate(profile.created_at)}</div>
              </div>
            </div>
          </div>
        </div>

        {/* Card 2: Pass & billing */}
        <div className="sp-card mmh-prof-col">
          <div className="mmh-col-head">
            <Ticket size={16} color="#f59e0b" />
            <span>Pass &amp; billing</span>
          </div>

          <div className="mmh-acc-row" style={{ paddingTop: 4 }}>
            <div>
              <div className="mmh-acc-lbl">PLAN EXPIRY</div>
              <div className="mmh-acc-val">{expiryText}</div>
            </div>
          </div>

          <div style={{ display: "grid", gap: 10, marginTop: 12 }}>
            <Link href="/my-passes" className="mmh-bill-row">
              <span className="mmh-bill-ico" style={{ background: "rgba(245, 158, 11, 0.14)", color: "#f59e0b" }}>
                <Ticket size={16} />
              </span>
              <span style={{ flex: 1 }}>
                <strong>My Passes</strong>
                <small>Expiry, extend &amp; practice</small>
              </span>
              <ChevronRight size={16} color="var(--muted)" />
            </Link>

            <button
              type="button"
              className="mmh-bill-row"
              onClick={() => setReceiptsOpen(true)}
            >
              <span className="mmh-bill-ico" style={{ background: "rgba(59, 130, 246, 0.14)", color: "var(--primary)" }}>
                <Receipt size={16} />
              </span>
              <span style={{ flex: 1, textAlign: "left" }}>
                <strong>Payment receipts</strong>
                <small>Payment ID, amount, coupon — download</small>
              </span>
              <ChevronRight size={16} color="var(--muted)" />
            </button>

            <button
              type="button"
              className="mmh-bill-row"
              disabled={refreshing}
              onClick={async () => {
                await loadFromServer(true);
                notify("Pass & account details synced from server!");
              }}
            >
              <span className="mmh-bill-ico" style={{ background: "rgba(148, 163, 184, 0.14)", color: "var(--muted)" }}>
                <RefreshCw size={16} className={refreshing ? "animate-spin" : ""} />
              </span>
              <span style={{ flex: 1, textAlign: "left" }}>
                <strong>Refresh details</strong>
                <small>Get your latest pass from the server</small>
              </span>
              <ChevronRight size={16} color="var(--muted)" />
            </button>
          </div>
        </div>

        {/* Card 3: Settings */}
        <div className="sp-card mmh-prof-col">
          <div className="mmh-col-head">
            <Settings size={16} color="var(--muted)" />
            <span>Settings</span>
          </div>

          <div style={{ display: "grid", gap: 12 }}>
            <button type="button" className="mmh-bill-row" onClick={handleLogout}>
              <span className="mmh-bill-ico" style={{ background: "rgba(239, 68, 68, 0.12)", color: "var(--rose)" }}>
                <LogOut size={16} />
              </span>
              <span style={{ flex: 1, textAlign: "left" }}>
                <strong style={{ color: "var(--rose)" }}>Logout</strong>
                <small>Sign out from this device</small>
              </span>
              <ChevronRight size={16} color="var(--muted)" />
            </button>

            <div className="mmh-danger-box">
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 800, fontSize: 13.5, color: "var(--rose)" }}>Delete account</div>
                <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 3, lineHeight: 1.45 }}>
                  Permanently remove your account and all of your data. This cannot be undone.
                </div>
              </div>
              <button
                type="button"
                className="sp-btn"
                style={{
                  borderColor: "rgba(239, 68, 68, 0.45)",
                  color: "var(--rose)",
                  fontWeight: 700,
                  padding: "7px 14px",
                }}
                onClick={() => {
                  setDeleteConfirm("");
                  setDeleteOpen(true);
                }}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      </section>

      <TelegramSettingsCard
        isAdmin={profile.role === "admin" || profile.role === "owner"}
        onToast={notify}
      />

      <PaymentReceiptsModal
        open={receiptsOpen}
        onClose={() => setReceiptsOpen(false)}
        receipts={payments}
        loading={refreshing}
        onRefresh={() => loadFromServer(true)}
        userName={displayName}
        userEmail={profile.email}
      />

      {deleteOpen && (
        <div className="sp-auth-ov" onClick={(e) => e.target === e.currentTarget && setDeleteOpen(false)}>
          <div className="sp-card" style={{ width: "100%", maxWidth: 420 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--rose)", marginBottom: 8 }}>
              <Trash2 size={18} />
              <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>Permanently Delete Account?</h3>
            </div>
            <p style={{ fontSize: 13, color: "var(--muted)", margin: "0 0 12px", lineHeight: 1.5 }}>
              This deletes your Supabase account, attempts, bookmarks, passes, and reports permanently. Type{" "}
              <strong>DELETE</strong> below to confirm.
            </p>
            <input
              value={deleteConfirm}
              onChange={(e) => setDeleteConfirm(e.target.value)}
              placeholder="Type DELETE"
              style={{
                width: "100%",
                padding: "9px 12px",
                borderRadius: 10,
                border: "1px solid rgba(239, 68, 68, 0.45)",
                background: "var(--surface-2)",
                color: "var(--text)",
                marginBottom: 14,
              }}
            />
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" className="sp-btn" onClick={() => setDeleteOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="sp-btn"
                disabled={deleteConfirm.trim().toUpperCase() !== "DELETE" || deleting}
                onClick={handleDeleteAccount}
                style={{
                  background: "var(--rose)",
                  borderColor: "var(--rose)",
                  color: "#fff",
                  fontWeight: 700,
                }}
              >
                {deleting ? "Deleting..." : "Delete Forever"}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
