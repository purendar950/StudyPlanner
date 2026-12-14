"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { fetchAndCacheProfile, getSupabase } from "@/lib/supabase";

export function AuthModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [identifier, setIdentifier] = useState("");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [mobile, setMobile] = useState("");
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState<{ text: string; err?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const sb = getSupabase();
    if (!sb) {
      setMsg({ text: "Configure NEXT_PUBLIC_SUPABASE_URL & ANON_KEY in .env.local first.", err: true });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      let targetEmail = identifier.trim();
      if (!targetEmail.includes("@")) {
        const { data: resolved, error: rpcErr } = await sb.rpc("get_login_email", { p_identifier: targetEmail });
        if (rpcErr || !resolved) throw new Error("No account found for that username or mobile.");
        targetEmail = String(resolved);
      }
      const { error } = await sb.auth.signInWithPassword({ email: targetEmail, password });
      if (error) throw error;
      await fetchAndCacheProfile(true);
      onClose();
    } catch (err: unknown) {
      setMsg({ text: err instanceof Error ? err.message : "Login failed", err: true });
    } finally {
      setBusy(false);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    const sb = getSupabase();
    if (!sb) {
      setMsg({ text: "Configure NEXT_PUBLIC_SUPABASE_URL & ANON_KEY in .env.local first.", err: true });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const { data: avail, error: checkErr } = await sb.rpc("check_availability", {
        p_email: email.trim(),
        p_username: username.trim(),
        p_mobile: mobile.trim(),
      });
      if (checkErr) throw checkErr;
      if (avail?.email_taken) throw new Error("Email is already registered.");
      if (avail?.username_taken) throw new Error("Username is already taken.");
      if (avail?.mobile_taken) throw new Error("Mobile number is already registered.");

      const { error } = await sb.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: {
            username: username.trim(),
            full_name: fullName.trim(),
            mobile: mobile.trim(),
          },
        },
      });
      if (error) throw error;
      setMsg({ text: "Signup successful! Check your email for verification, or login if auto-confirmed." });
      await fetchAndCacheProfile(true);
    } catch (err: unknown) {
      setMsg({ text: err instanceof Error ? err.message : "Signup failed", err: true });
    } finally {
      setBusy(false);
    }
  };

  const handleGoogle = async () => {
    const sb = getSupabase();
    if (!sb) return;
    await sb.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.href },
    });
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 100,
        background: "rgba(15,23,42,0.55)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <div className="sp-card" style={{ width: "100%", maxWidth: 420, position: "relative" }}>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          style={{ position: "absolute", top: 14, right: 14, background: "transparent", border: 0, cursor: "pointer", color: "var(--muted)" }}
        >
          <X size={18} />
        </button>

        <h2 style={{ margin: "0 0 6px", fontSize: 20 }}>
          {mode === "login" ? "Login to StudyPlanner" : "Create StudyPlanner Account"}
        </h2>
        <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--muted)" }}>
          Sync your mock attempts, saved questions, and all-India rank across devices.
        </p>

        <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
          <button type="button" className={`sp-btn ${mode === "login" ? "sp-btn-primary" : ""}`} style={{ flex: 1 }} onClick={() => setMode("login")}>
            Login
          </button>
          <button type="button" className={`sp-btn ${mode === "signup" ? "sp-btn-primary" : ""}`} style={{ flex: 1 }} onClick={() => setMode("signup")}>
            Sign Up
          </button>
        </div>

        {mode === "login" ? (
          <form onSubmit={handleLogin} style={{ display: "grid", gap: 10 }}>
            <input
              required
              placeholder="Email, Username, or Mobile"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              style={{ padding: 10, borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
            />
            <input
              required
              type="password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              style={{ padding: 10, borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
            />
            <button type="submit" disabled={busy} className="sp-btn sp-btn-primary">
              {busy ? "Signing in..." : "Login"}
            </button>
          </form>
        ) : (
          <form onSubmit={handleSignup} style={{ display: "grid", gap: 10 }}>
            <input
              required
              placeholder="Full Name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              style={{ padding: 10, borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
            />
            <input
              required
              placeholder="Unique Username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              style={{ padding: 10, borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
            />
            <input
              required
              type="email"
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              style={{ padding: 10, borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
            />
            <input
              required
              placeholder="10-Digit Mobile"
              value={mobile}
              onChange={(e) => setMobile(e.target.value)}
              style={{ padding: 10, borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
            />
            <input
              required
              type="password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              style={{ padding: 10, borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
            />
            <button type="submit" disabled={busy} className="sp-btn sp-btn-primary">
              {busy ? "Creating Account..." : "Register"}
            </button>
          </form>
        )}

        <button type="button" onClick={handleGoogle} className="sp-btn" style={{ width: "100%", marginTop: 10 }}>
          Continue with Google
        </button>

        {msg && (
          <div
            style={{
              marginTop: 12,
              padding: 10,
              borderRadius: 10,
              fontSize: 13,
              background: msg.err ? "var(--rose-soft)" : "var(--emerald-soft)",
              color: msg.err ? "var(--rose)" : "var(--emerald)",
            }}
          >
            {msg.text}
          </div>
        )}
      </div>
    </div>
  );
}
