"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { getSupabase } from "@/lib/supabase";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [hasSession, setHasSession] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok?: boolean } | null>(null);

  useEffect(() => {
    const sb = getSupabase();
    if (!sb) {
      setReady(true);
      return;
    }
    let active = true;
    const { data: sub } = sb.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === "PASSWORD_RECOVERY" || !!session) {
        setHasSession(true);
        setReady(true);
      }
    });
    sb.auth.getSession().then(({ data }) => {
      if (!active) return;
      if (data.session) setHasSession(true);
      setReady(true);
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 6) {
      setMsg({ text: "Password must be at least 6 characters." });
      return;
    }
    if (password !== confirmPw) {
      setMsg({ text: "Passwords do not match." });
      return;
    }
    const sb = getSupabase();
    if (!sb) {
      setMsg({ text: "Authentication client is not configured." });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const { error } = await sb.auth.updateUser({ password });
      if (error) throw error;
      setMsg({ text: "Password updated! Redirecting you now…", ok: true });
      setTimeout(() => router.push("/"), 1500);
    } catch (err: unknown) {
      setMsg({ text: err instanceof Error ? err.message : "Could not update password." });
      setBusy(false);
    }
  };

  return (
    <main style={{ maxWidth: 460, margin: "48px auto", padding: "0 16px" }}>
      <div className="sp-card" style={{ padding: 28 }}>
        <h1 style={{ fontSize: 22, fontWeight: 800, margin: "0 0 8px" }}>Reset Password</h1>
        {!ready ? (
          <p style={{ color: "var(--muted)", fontSize: 13.5 }}>Verifying recovery link…</p>
        ) : !hasSession ? (
          <div>
            <p style={{ color: "var(--muted)", fontSize: 13.5, lineHeight: 1.55 }}>
              This recovery link is missing or has expired. Open Sign in → Forgot password? to request a new link.
            </p>
            <Link href="/" className="sp-btn sp-btn-primary" style={{ marginTop: 12, display: "inline-flex" }}>
              Back to Home
            </Link>
          </div>
        ) : (
          <form onSubmit={handleUpdate} style={{ display: "grid", gap: 14, marginTop: 12 }}>
            <label className="au-fld">
              New Password
              <input
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                placeholder="At least 6 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <label className="au-fld">
              Confirm New Password
              <input
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                placeholder="Re-enter new password"
                value={confirmPw}
                onChange={(e) => setConfirmPw(e.target.value)}
              />
            </label>
            {msg && (
              <div className={`au-err ${msg.ok ? "ok" : ""}`} style={{ minHeight: 20 }}>
                {msg.text}
              </div>
            )}
            <button type="submit" className="au-btn" disabled={busy}>
              {busy ? "Updating…" : "Set New Password →"}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
