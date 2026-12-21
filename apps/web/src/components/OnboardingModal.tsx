"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Copy, ExternalLink, Loader2, LogOut, Send, Sparkles, UserCheck } from "lucide-react";
import { apiJson } from "@/lib/api";
import { clearLocalProfile, fetchAndCacheProfile, getSupabase } from "@/lib/supabase";
import { INDIAN_STATES_AND_UTS, TARGET_EXAM_OPTIONS } from "@/lib/constants/onboarding";
import type { UserProfile } from "@/lib/types";

export function OnboardingModal({
  open,
  profile,
  onCompleted,
}: {
  open: boolean;
  profile: UserProfile | null;
  onCompleted: (updated: UserProfile | null) => void;
}) {
  const [step, setStep] = useState<1 | 2>(1);
  const [fullName, setFullName] = useState("");
  const [mobile, setMobile] = useState("");
  const [stateVal, setStateVal] = useState("");
  const [targetExam, setTargetExam] = useState("");

  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  const [tgBusy, setTgBusy] = useState(false);
  const [tgLink, setTgLink] = useState<{ code: string; deepLink: string; botUsername: string } | null>(null);
  const [tgLinked, setTgLinked] = useState(false);
  const [tgMsg, setTgMsg] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open || !profile) return;
    setStep(1);
    setFullName(profile.full_name || "");
    setMobile(profile.mobile || "");
    setStateVal(profile.state || "");
    setTargetExam(profile.target_exam || "");
    setErr("");
    setTgMsg("");
  }, [open, profile?.id]);

  if (!open || !profile) return null;

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    const cleanName = fullName.trim();
    const digits = mobile.replace(/\D+/g, "");
    const cleanMobile = digits.length > 10 && digits.startsWith("91") ? digits.slice(-10) : digits;

    if (!cleanName) {
      setErr("Please enter your full name.");
      return;
    }
    if (cleanMobile.length !== 10) {
      setErr("Please enter a valid 10-digit phone number.");
      return;
    }
    if (!stateVal) {
      setErr("Please select your State / UT.");
      return;
    }
    if (!targetExam) {
      setErr("Please select your target exam.");
      return;
    }

    setSaving(true);
    try {
      await apiJson<{ ok: boolean }>("/profile/me", {
        method: "PATCH",
        body: JSON.stringify({
          full_name: cleanName,
          mobile: cleanMobile,
          state: stateVal,
          target_exam: targetExam,
          onboarding_completed: true,
        }),
      });
      await fetchAndCacheProfile(true);
      setStep(2);
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "Could not save profile details.");
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateTelegram = async () => {
    setTgBusy(true);
    setTgMsg("");
    try {
      const res = await apiJson<{ code: string; deepLink: string; botUsername: string }>(
        "/notifications/telegram/link-code",
        { method: "POST" }
      );
      setTgLink(res);
      if (res.deepLink) {
        window.open(res.deepLink, "_blank", "noopener,noreferrer");
      }
      setTgMsg("Tap Start in Telegram, then click 'I tapped Start — Verify' below.");
    } catch (ex) {
      setTgMsg(ex instanceof Error ? ex.message : "Could not generate Telegram code.");
    } finally {
      setTgBusy(false);
    }
  };

  const handleCheckTelegramAndFinish = async () => {
    setTgBusy(true);
    setTgMsg("");
    try {
      const st = await apiJson<{ linked: boolean; link?: { username?: string } | null }>(
        "/notifications/telegram/status"
      );
      if (st.linked) {
        setTgLinked(true);
        const refreshed = await fetchAndCacheProfile(true);
        setTimeout(() => onCompleted(refreshed), 650);
      } else {
        setTgMsg("Not linked yet. Tap Start in @STUDYMOCKPLANNER_BOT first, or skip for now.");
      }
    } catch {
      setTgMsg("Could not verify status right now. You can finish now and check Profile later.");
    } finally {
      setTgBusy(false);
    }
  };

  const handleSkipTelegram = async () => {
    const refreshed = await fetchAndCacheProfile(true);
    onCompleted(refreshed);
  };

  const handleSwitchAccount = async () => {
    const sb = getSupabase();
    clearLocalProfile();
    if (sb) await sb.auth.signOut().catch(() => {});
    onCompleted(null);
  };

  return (
    <div className="sp-auth-ov" style={{ zIndex: 140 }}>
      <div
        className="sp-card"
        role="dialog"
        aria-modal="true"
        aria-label="Complete Your StudyPlanner Profile"
        style={{
          width: "100%",
          maxWidth: 460,
          padding: "22px 22px 20px",
          borderRadius: 18,
          maxHeight: "92vh",
          overflowY: "auto",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 12 }}>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontSize: 11,
              fontWeight: 800,
              letterSpacing: "0.04em",
              textTransform: "uppercase",
              color: "var(--primary)",
              background: "var(--primary-soft)",
              padding: "4px 10px",
              borderRadius: 999,
            }}
          >
            <Sparkles size={12} /> Step {step} of 2 · {step === 1 ? "Required Details" : "Telegram Alerts (Optional)"}
          </span>
          <div style={{ display: "flex", gap: 4 }}>
            <span
              style={{
                width: 24,
                height: 4,
                borderRadius: 999,
                background: "var(--primary)",
              }}
            />
            <span
              style={{
                width: 24,
                height: 4,
                borderRadius: 999,
                background: step === 2 ? "var(--primary)" : "var(--border)",
              }}
            />
          </div>
        </div>

        {step === 1 ? (
          <form onSubmit={handleSaveDetails} style={{ display: "grid", gap: 12 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 19, fontWeight: 800, letterSpacing: "-0.02em" }}>
                Complete Your Study Profile
              </h2>
              <p style={{ margin: "4px 0 0", fontSize: 12.5, color: "var(--muted)", lineHeight: 1.45 }}>
                Tell us a few quick details so we can personalize your mocks, planner, and pass alerts.
              </p>
            </div>

            <label style={{ display: "grid", gap: 5 }}>
              <span style={{ fontSize: 12, fontWeight: 700 }}>Full Name *</span>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Rahul Sharma"
                maxLength={80}
                style={{
                  width: "100%",
                  padding: "10px 12px",
                  borderRadius: 10,
                  border: "1px solid var(--border)",
                  background: "var(--surface-2)",
                  color: "var(--text)",
                  fontSize: 13.5,
                }}
              />
            </label>

            <label style={{ display: "grid", gap: 5 }}>
              <span style={{ fontSize: 12, fontWeight: 700 }}>Phone Number *</span>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span
                  style={{
                    padding: "10px 11px",
                    borderRadius: 10,
                    border: "1px solid var(--border)",
                    background: "var(--surface-2)",
                    color: "var(--muted)",
                    fontSize: 13,
                    fontWeight: 700,
                  }}
                >
                  +91
                </span>
                <input
                  type="tel"
                  inputMode="numeric"
                  required
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value.replace(/[^\d+\s-]/g, ""))}
                  placeholder="10-digit mobile number"
                  maxLength={14}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid var(--border)",
                    background: "var(--surface-2)",
                    color: "var(--text)",
                    fontSize: 13.5,
                  }}
                />
              </div>
            </label>

            <label style={{ display: "grid", gap: 5 }}>
              <span style={{ fontSize: 12, fontWeight: 700 }}>State / UT *</span>
              <select
                required
                value={stateVal}
                onChange={(e) => setStateVal(e.target.value)}
                style={{
                  width: "100%",
                  padding: "10px 12px",
                  borderRadius: 10,
                  border: "1px solid var(--border)",
                  background: "var(--surface-2)",
                  color: "var(--text)",
                  fontSize: 13.5,
                }}
              >
                <option value="">Select your State / UT</option>
                {INDIAN_STATES_AND_UTS.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </label>

            <label style={{ display: "grid", gap: 5 }}>
              <span style={{ fontSize: 12, fontWeight: 700 }}>Target Exam *</span>
              <select
                required
                value={targetExam}
                onChange={(e) => setTargetExam(e.target.value)}
                style={{
                  width: "100%",
                  padding: "10px 12px",
                  borderRadius: 10,
                  border: "1px solid var(--border)",
                  background: "var(--surface-2)",
                  color: "var(--text)",
                  fontSize: 13.5,
                }}
              >
                <option value="">Select primary exam</option>
                {TARGET_EXAM_OPTIONS.map((ex) => (
                  <option key={ex} value={ex}>
                    {ex}
                  </option>
                ))}
              </select>
            </label>

            {err && (
              <div
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  color: "var(--rose)",
                  background: "rgba(239,68,68,0.1)",
                  border: "1px solid rgba(239,68,68,0.28)",
                  padding: "8px 11px",
                  borderRadius: 9,
                }}
              >
                {err}
              </div>
            )}

            <button
              type="submit"
              className="sp-btn sp-btn-primary"
              disabled={saving}
              style={{ width: "100%", padding: "11px 16px", fontSize: 14, fontWeight: 800, justifyContent: "center" }}
            >
              {saving ? (
                <>
                  <Loader2 size={15} className="animate-spin" /> Saving…
                </>
              ) : (
                <>
                  <UserCheck size={15} /> Save &amp; Continue →
                </>
              )}
            </button>

            <div style={{ textAlign: "center", marginTop: 2 }}>
              <button
                type="button"
                onClick={() => void handleSwitchAccount()}
                style={{
                  background: "none",
                  border: "none",
                  color: "var(--muted)",
                  fontSize: 11.5,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                }}
              >
                <LogOut size={12} /> Wrong account? Sign out
              </button>
            </div>
          </form>
        ) : (
          <div style={{ display: "grid", gap: 13 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 19, fontWeight: 800, letterSpacing: "-0.02em" }}>
                Activate Telegram Alerts (Optional)
              </h2>
              <p style={{ margin: "4px 0 0", fontSize: 12.5, color: "var(--muted)", lineHeight: 1.5 }}>
                Get free daily 7:30 AM study digests, overdue task alerts, and instant UPI Pro Pass verification messages from{" "}
                <strong>@STUDYMOCKPLANNER_BOT</strong>.
              </p>
            </div>

            <div
              style={{
                padding: 12,
                borderRadius: 12,
                border: "1px solid var(--border)",
                background: "var(--surface-2)",
                fontSize: 12.5,
                display: "grid",
                gap: 6,
              }}
            >
              <div>☀️ Daily morning Planner checklist &amp; streak</div>
              <div>⏰ Overdue mock &amp; lecture alerts</div>
              <div>💳 Instant Pro Pass approval confirmation</div>
            </div>

            {tgLinked ? (
              <div
                style={{
                  padding: 12,
                  borderRadius: 12,
                  background: "var(--emerald-soft)",
                  color: "var(--emerald)",
                  fontWeight: 800,
                  fontSize: 13,
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <CheckCircle2 size={17} /> Telegram connected! Entering StudyPlanner…
              </div>
            ) : (
              <>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="sp-btn sp-btn-primary"
                    disabled={tgBusy}
                    onClick={() => void handleGenerateTelegram()}
                    style={{ flex: 1, minWidth: 190, justifyContent: "center", padding: "10px 14px" }}
                  >
                    <Send size={14} /> {tgBusy ? "Opening…" : "Connect Telegram Bot"}
                  </button>
                </div>

                {tgLink && (
                  <div
                    style={{
                      padding: 11,
                      borderRadius: 11,
                      border: "1px solid var(--border)",
                      background: "var(--surface-2)",
                      display: "grid",
                      gap: 8,
                      fontSize: 12,
                    }}
                  >
                    <div>
                      Send this in Telegram to <strong>@{tgLink.botUsername || "STUDYMOCKPLANNER_BOT"}</strong>:
                    </div>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                      <code
                        style={{
                          padding: "5px 9px",
                          borderRadius: 8,
                          background: "var(--bg)",
                          border: "1px solid var(--border)",
                          fontWeight: 700,
                        }}
                      >
                        /start {tgLink.code}
                      </code>
                      <button
                        type="button"
                        className="sp-btn"
                        style={{ padding: "5px 10px", fontSize: 12 }}
                        onClick={() => {
                          void navigator.clipboard?.writeText(`/start ${tgLink.code}`);
                          setCopied(true);
                          setTimeout(() => setCopied(false), 2000);
                        }}
                      >
                        <Copy size={12} /> {copied ? "Copied!" : "Copy"}
                      </button>
                      {tgLink.deepLink && (
                        <a
                          href={tgLink.deepLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="sp-btn"
                          style={{ padding: "5px 10px", fontSize: 12 }}
                        >
                          <ExternalLink size={12} /> Open Bot
                        </a>
                      )}
                    </div>
                    <button
                      type="button"
                      className="sp-btn"
                      disabled={tgBusy}
                      onClick={() => void handleCheckTelegramAndFinish()}
                      style={{ justifyContent: "center" }}
                    >
                      I tapped Start — Verify &amp; Finish
                    </button>
                  </div>
                )}

                {tgMsg && <div style={{ fontSize: 12, color: "var(--primary)", fontWeight: 600 }}>{tgMsg}</div>}
              </>
            )}

            <button
              type="button"
              className="sp-btn"
              onClick={() => void handleSkipTelegram()}
              style={{ width: "100%", justifyContent: "center", padding: "10px 14px", color: "var(--muted)" }}
            >
              Skip for now — Go to StudyPlanner
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
