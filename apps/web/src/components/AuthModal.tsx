"use client";

import { useEffect, useRef, useState } from "react";
import { apiJson } from "@/lib/api";
import { fetchAndCacheProfile, getSupabase } from "@/lib/supabase";

const AUTH_SEEN_KEY = "sp_auth_seen_v1";

function passwordStrength(pw: string): number {
  let score = 0;
  if (pw.length >= 6) score++;
  if (pw.length >= 10 && /[A-Za-z]/.test(pw) && /\d/.test(pw)) score++;
  if (pw.length >= 12 && /[^A-Za-z0-9]/.test(pw)) score++;
  return score;
}

export function AuthModal({
  open,
  initialStage = "welcome",
  initialMode = "signin",
  onClose,
}: {
  open: boolean;
  initialStage?: "welcome" | "form";
  initialMode?: "signin" | "signup";
  onClose: () => void;
}) {
  const [stage, setStage] = useState<"welcome" | "form">(initialStage);
  const [mode, setMode] = useState<"signin" | "signup" | "forgot">(initialMode);

  const [fullName, setFullName] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [remember, setRemember] = useState(true);

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok?: boolean } | null>(null);

  const overlayRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      setStage(initialStage);
      setMode(initialMode);
      setMsg(null);
      setBusy(false);
    }
  }, [open, initialStage, initialMode]);

  // Dialog focus management: move focus into the overlay when opened,
  // trap Tab/Shift+Tab within the overlay's focusable elements, close
  // on Escape, and restore focus to the previously focused element.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const getFocusable = (): HTMLElement[] => {
      if (!overlayRef.current) return [];
      return Array.from(
        overlayRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])'
        )
      );
    };
    const focusables = getFocusable();
    if (focusables.length > 0) focusables[0].focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onCloseRef.current();
        return;
      }
      if (e.key === "Tab") {
        const focusables = getFocusable();
        if (focusables.length === 0) return;
        const current = document.activeElement as HTMLElement | null;
        const idx = current ? focusables.indexOf(current) : -1;
        if (e.shiftKey) {
          if (idx <= 0) focusables[focusables.length - 1].focus();
        } else {
          if (idx === focusables.length - 1) focusables[0].focus();
        }
      }
    };
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previouslyFocused?.focus();
    };
  }, [open]);

  if (!open) return null;

  const markSeenAndClose = () => {
    try {
      localStorage.setItem(AUTH_SEEN_KEY, "1");
    } catch {}
    onClose();
  };

  const handleGoogle = async () => {
    const sb = getSupabase();
    if (!sb) {
      setStage("form");
      setMode("signin");
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      try {
        localStorage.setItem(AUTH_SEEN_KEY, "1");
      } catch {}
      const { error } = await sb.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: window.location.origin + window.location.pathname },
      });
      if (error) throw error;
    } catch (err: unknown) {
      setBusy(false);
      setMsg({ text: "Google sign-in failed: " + (err instanceof Error ? err.message : String(err)) });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const sb = getSupabase();
    if (!sb) {
      setMsg({ text: "Supabase is not configured in environment variables." });
      return;
    }
    const rawId = identifier.trim();
    if (mode === "forgot") {
      if (!rawId) {
        setMsg({ text: "Enter your email address, mobile, or username." });
        return;
      }
      setBusy(true);
      setMsg(null);
      try {
        const res = await apiJson<{ ok: boolean; message?: string }>("/auth/forgot-password", {
          method: "POST",
          body: JSON.stringify({
            identifier: rawId,
            redirect_to: window.location.origin + "/reset-password",
          }),
        });
        setMsg({
          text: res.message || "If an account matches that identifier, a password reset link has been sent.",
          ok: true,
        });
      } catch (err: unknown) {
        setMsg({ text: err instanceof Error ? err.message : String(err) });
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!rawId || !password) {
      setMsg({ text: "Enter your email and password." });
      return;
    }
    setBusy(true);
    setMsg(null);

    try {
      if (mode === "signin") {
        const loginRes = await apiJson<{
          ok: boolean;
          access_token: string;
          refresh_token: string;
        }>("/auth/login", {
          method: "POST",
          body: JSON.stringify({ identifier: rawId, password }),
        });
        const { data, error } = await sb.auth.setSession({
          access_token: loginRes.access_token,
          refresh_token: loginRes.refresh_token,
        });
        if (error) throw error;
        if (!data.session) throw new Error("Sign in did not return a session.");
        await fetchAndCacheProfile(true);
        markSeenAndClose();
      } else {
        if (!rawId.includes("@")) {
          throw new Error("Please enter a valid email address to create an account.");
        }
        const { data, error } = await sb.auth.signUp({
          email: rawId,
          password,
          options: {
            data: { full_name: fullName.trim() },
          },
        });
        if (error) throw error;

        if (!data.session) {
          setMsg({
            text: "Account created. Please check your inbox to confirm your email, then sign in.",
            ok: true,
          });
          setMode("signin");
          setBusy(false);
          return;
        }
        await fetchAndCacheProfile(true);
        markSeenAndClose();
      }
    } catch (err: unknown) {
      setMsg({ text: err instanceof Error ? err.message : String(err) });
      setBusy(false);
    }
  };

  const strength = passwordStrength(password);

  return (
    <div
      ref={overlayRef}
      className="sp-auth-ov"
      onClick={(e) => {
        if (e.target === e.currentTarget) markSeenAndClose();
      }}
    >
      {stage === "welcome" ? (
        <div className="wm-card" role="dialog" aria-modal="true" aria-label="Welcome">
          <button type="button" className="wm-x" onClick={markSeenAndClose} aria-label="Close">
            ×
          </button>
          <div className="wm-logo">SP</div>
          <div className="wm-brand">
            <span style={{ color: "var(--text)" }}>STUDY</span>
            <span style={{ color: "#059669" }}>PLANNER</span>
          </div>
          <h2>Welcome Back</h2>
          <p className="wm-sub">Choose how you want to sign in to your account.</p>

          <button type="button" className="wm-btn wm-google" disabled={busy} onClick={handleGoogle}>
            <span style={{ color: "#4285F4", fontWeight: 900, marginRight: 6 }}>G</span>
            {busy ? "Redirecting to Google…" : "Sign in with Google"}
            <span className="wm-rec">RECOMMENDED</span>
          </button>

          <div className="wm-or">OR</div>

          <button
            type="button"
            className="wm-btn wm-email"
            onClick={() => {
              setStage("form");
              setMode("signin");
              setMsg(null);
            }}
          >
            👤 Sign in with Email, Mobile or Username
          </button>

          <div className="wm-new">
            New aspirant?{" "}
            <button
              type="button"
              onClick={() => {
                setStage("form");
                setMode("signup");
                setMsg(null);
              }}
            >
              Create New Account
            </button>
          </div>

          <div className="wm-links">
            <span>Terms</span>
            <span>Privacy</span>
            <span>Refunds</span>
            <span>About</span>
            <span>Contact</span>
          </div>

          <button type="button" className="wm-guest" onClick={markSeenAndClose}>
            Continue as guest
          </button>

          <div className="wm-msg">{msg?.text || ""}</div>
        </div>
      ) : (
        <div className="au-wrap" role="dialog" aria-modal="true" aria-label="Account access">
          <button type="button" className="au-x" onClick={markSeenAndClose} aria-label="Close">
            ×
          </button>

          <div className="au-side">
            <div>
              <div className="au-brand-row">
                <div className="au-brand-logo">SP</div>
                <span className="au-brand-word">STUDYPLANNER</span>
              </div>
              <div style={{ marginTop: 18 }}>
                <span className="au-lock">🔒 Secure account access</span>
              </div>
            </div>

            <div>
              <h1>
                Your practice,
                <br />
                everywhere.
              </h1>
              <p>
                Sign in to keep your mock attempts, answers, scores and revision progress in sync across all your devices.
              </p>
              <div className="au-trust">
                <span>✓ End-to-end account isolation</span>
                <span>✓ Your attempts, just for you</span>
                <span>✓ Offline cache, syncs when online</span>
              </div>
            </div>

            <small>EDIQUITY · TCS · RAILWAY &amp; SSC</small>
          </div>

          <div className="au-formbox">
            <form className="au-form" onSubmit={handleSubmit}>
              <div className="au-tabs">
                <button
                  type="button"
                  className={`au-tab ${mode === "signin" ? "on" : ""}`}
                  onClick={() => {
                    setMode("signin");
                    setMsg(null);
                  }}
                >
                  Sign in
                </button>
                <button
                  type="button"
                  className={`au-tab ${mode === "signup" ? "on" : ""}`}
                  onClick={() => {
                    setMode("signup");
                    setMsg(null);
                  }}
                >
                  Create account
                </button>
              </div>

              <h2>
                {mode === "signin"
                  ? "Welcome back"
                  : mode === "forgot"
                  ? "Reset your password"
                  : "Create your account"}
              </h2>
              <p className="au-sub">
                {mode === "signin"
                  ? "Sign in to sync your attempts across devices."
                  : mode === "forgot"
                  ? "Enter your email, username, or mobile to get a reset link."
                  : "One account for all your practice progress."}
              </p>

              {mode === "signup" && (
                <label className="au-fld">
                  Full name
                  <input
                    type="text"
                    autoComplete="name"
                    placeholder="Your name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                  />
                </label>
              )}

              <label className="au-fld">
                {mode === "signup" ? "Email address" : "Email, Mobile or Username"}
                <input
                  type={mode === "signup" ? "email" : "text"}
                  autoComplete={mode === "signup" ? "email" : "username"}
                  required
                  placeholder={mode === "signup" ? "you@example.com" : "you@example.com or username"}
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                />
              </label>

              {mode !== "forgot" && (
                <>
                  <label className="au-fld">
                    Password
                    <div className="au-pw">
                      <input
                        type={showPw ? "text" : "password"}
                        autoComplete={mode === "signin" ? "current-password" : "new-password"}
                        required
                        minLength={6}
                        placeholder="At least 6 characters"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                      <button
                        type="button"
                        className="au-eye"
                        aria-label="Show password"
                        onClick={() => setShowPw((s) => !s)}
                      >
                        {showPw ? "🙈" : "👁"}
                      </button>
                    </div>
                  </label>

                  <div className="au-strength">
                    {[0, 1, 2].map((i) => (
                      <i key={i} className={i < strength ? (strength < 2 ? "mid" : "on") : ""} />
                    ))}
                  </div>

                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <label className="au-remember" style={{ margin: 0 }}>
                      <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                      Keep me signed in
                    </label>
                    {mode === "signin" && (
                      <button
                        type="button"
                        onClick={() => {
                          setMode("forgot");
                          setMsg(null);
                        }}
                        style={{
                          border: 0,
                          background: "transparent",
                          color: "var(--primary)",
                          font: "inherit",
                          fontSize: 12.5,
                          fontWeight: 700,
                          cursor: "pointer",
                          padding: 0,
                        }}
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                </>
              )}

              <div className={`au-err ${msg?.ok ? "ok" : ""}`}>{msg?.text || ""}</div>

              <button type="submit" className="au-btn" disabled={busy}>
                {busy
                  ? "Please wait…"
                  : mode === "signin"
                  ? "Sign in →"
                  : mode === "forgot"
                  ? "Send reset link →"
                  : "Create account →"}
              </button>

              {mode === "forgot" && (
                <button
                  type="button"
                  className="au-skip"
                  onClick={() => {
                    setMode("signin");
                    setMsg(null);
                  }}
                >
                  ← Back to Sign in
                </button>
              )}

              <button type="button" className="au-skip" onClick={markSeenAndClose}>
                Continue without signing in
              </button>

              <div className="au-foot">
                Your practice data stays yours.
                <br />
                Protected by Supabase Row Level Security.
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
