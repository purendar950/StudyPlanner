"use client";

import { useCallback, useEffect, useState } from "react";
import { Bell, Copy, ExternalLink, Loader2, Send, ShieldCheck, Unlink } from "lucide-react";
import { apiJson } from "@/lib/api";

type TgLink = {
  username: string;
  firstName: string;
  isAdmin: boolean;
  morningDigest: boolean;
  overdueAlerts: boolean;
  paymentAlerts: boolean;
  mockReminders: boolean;
  digestHourIst: number;
};

type TgStatus = {
  configured: boolean;
  botUsername: string;
  linked: boolean;
  link: TgLink | null;
};

export function TelegramSettingsCard({
  isAdmin = false,
  onToast,
}: {
  isAdmin?: boolean;
  onToast?: (msg: string) => void;
}) {
  const [status, setStatus] = useState<TgStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [linkCode, setLinkCode] = useState<{ code: string; deepLink: string } | null>(null);
  const [browserPerm, setBrowserPerm] = useState<string>("default");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [localMsg, setLocalMsg] = useState("");

  const toast = (m: string) => {
    setLocalMsg(m);
    if (onToast) onToast(m);
    window.setTimeout(() => setLocalMsg((c) => (c === m ? "" : c)), 3500);
  };

  const loadStatus = useCallback(async () => {
    try {
      const res = await apiJson<TgStatus>("/notifications/telegram/status");
      setStatus(res);
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    if (typeof window !== "undefined" && "Notification" in window) {
      setBrowserPerm(Notification.permission);
    }
  }, [loadStatus]);

  const handleConnect = async () => {
    setBusy(true);
    try {
      const res = await apiJson<{ code: string; deepLink: string }>("/notifications/telegram/link-code", {
        method: "POST",
      });
      setLinkCode({ code: res.code, deepLink: res.deepLink });
      if (res.deepLink) {
        window.open(res.deepLink, "_blank", "noopener,noreferrer");
      }
      toast("Code created! Tap Start in Telegram, then refresh status.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not generate Telegram link code.");
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePref = async (key: keyof TgLink, value: boolean) => {
    if (!status?.link) return;
    const snakeMap: Record<string, string> = {
      morningDigest: "morning_digest",
      overdueAlerts: "overdue_alerts",
      paymentAlerts: "payment_alerts",
      mockReminders: "mock_reminders",
    };
    const apiKey = snakeMap[key];
    if (!apiKey) return;
    setStatus({ ...status, link: { ...status.link, [key]: value } });
    try {
      await apiJson("/notifications/telegram/prefs", {
        method: "PATCH",
        body: JSON.stringify({ [apiKey]: value }),
      });
    } catch {
      void loadStatus();
    }
  };

  const handleTest = async () => {
    setBusy(true);
    try {
      await apiJson("/notifications/telegram/test", { method: "POST" });
      toast("Test digest sent to your Telegram!");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Test message failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleUnlink = async () => {
    setBusy(true);
    try {
      await apiJson("/notifications/telegram/unlink", { method: "DELETE" });
      setLinkCode(null);
      await loadStatus();
      toast("Telegram unlinked.");
    } catch {
      toast("Failed to unlink Telegram.");
    } finally {
      setBusy(false);
    }
  };

  const requestBrowserPush = async () => {
    if (typeof window === "undefined" || !("Notification" in window)) {
      toast("This browser does not support notifications.");
      return;
    }
    if (Notification.permission === "denied") {
      setBrowserPerm("denied");
      toast("Notifications are blocked by your browser. Allow them via the URL bar icon → Permissions.");
      return;
    }
    const perm = await Notification.requestPermission();
    setBrowserPerm(perm);
    if (perm === "granted") {
      toast("Browser notifications enabled!");
    } else if (perm === "denied") {
      toast("Blocked by browser. Allow notifications in site Permissions (URL bar icon).");
    } else {
      toast("Permission prompt dismissed. Tap Enable Browser Alerts again and choose Allow.");
    }
  };

  const registerWebhook = async () => {
    const clean = webhookUrl.trim();
    if (!clean.startsWith("https://")) {
      toast("Enter an HTTPS URL ending in /api/notifications/telegram/webhook");
      return;
    }
    setBusy(true);
    try {
      const res = await apiJson<{ ok: boolean; telegram?: { description?: string } }>("/admin/telegram/setup-webhook", {
        method: "POST",
        body: JSON.stringify({ webhookUrl: clean }),
      });
      toast(res.ok ? "Telegram webhook registered!" : res.telegram?.description || "Webhook setup failed.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Webhook setup failed.");
    } finally {
      setBusy(false);
    }
  };

  const prefs: Array<[keyof TgLink, string, string]> = [
    ["morningDigest", "Morning Planner Digest", "Today's mocks + lectures + daily streak"],
    ["overdueAlerts", "Overdue Task Alerts", "Reminder when pending tasks slip past today"],
    ["paymentAlerts", "UPI Payment Updates", "Instant pass activation or rejection alerts"],
    ["mockReminders", "Live Mock Reminders", "Ping before scheduled/live mocks start"],
  ];

  return (
    <div className="sp-card" style={{ marginTop: 18, padding: 18 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
          <span
            style={{
              width: 34,
              height: 34,
              borderRadius: 10,
              background: "rgba(14,165,233,0.16)",
              color: "#0ea5e9",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Bell size={17} />
          </span>
          <div>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 800 }}>Telegram Bot &amp; Browser Reminders</h3>
            <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--muted)" }}>
              Daily Planner digests, overdue alerts, mock reminders &amp; instant UPI pass notifications
            </p>
          </div>
        </div>
        {status?.linked && (
          <span
            style={{
              fontSize: 11,
              fontWeight: 800,
              padding: "4px 10px",
              borderRadius: 999,
              background: "var(--emerald-soft)",
              color: "var(--emerald)",
            }}
          >
            Connected {status.link?.username ? `@${status.link.username}` : ""}
          </span>
        )}
      </div>

      {loading ? (
        <div style={{ fontSize: 12, color: "var(--muted)", display: "flex", alignItems: "center", gap: 6 }}>
          <Loader2 size={14} className="animate-spin" /> Loading notification settings…
        </div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
            {!status?.linked ? (
              <button type="button" className="sp-btn sp-btn-primary" disabled={busy} onClick={() => void handleConnect()}>
                <Send size={14} /> {busy ? "Preparing…" : "Connect Telegram Bot"}
              </button>
            ) : (
              <>
                <button type="button" className="sp-btn" disabled={busy} onClick={() => void handleTest()}>
                  <Send size={13} /> Send Test Digest
                </button>
                <button
                  type="button"
                  className="sp-btn"
                  disabled={busy}
                  style={{ color: "var(--rose)" }}
                  onClick={() => void handleUnlink()}
                >
                  <Unlink size={13} /> Unlink
                </button>
              </>
            )}

            <button
              type="button"
              className="sp-btn"
              disabled={browserPerm === "granted"}
              onClick={() => void requestBrowserPush()}
            >
              <Bell size={13} />
              {browserPerm === "granted"
                ? "Browser Alerts On"
                : browserPerm === "denied"
                ? "Browser Alerts Blocked"
                : "Enable Browser Alerts"}
            </button>

            {linkCode && !status?.linked && (
              <button type="button" className="sp-btn" onClick={() => void loadStatus()}>
                I tapped Start — Refresh
              </button>
            )}
          </div>

          {browserPerm === "denied" && (
            <div
              style={{
                fontSize: 12,
                color: "var(--amber)",
                background: "var(--amber-soft)",
                padding: "9px 12px",
                borderRadius: 10,
                lineHeight: 1.45,
              }}
            >
              <strong>Browser notifications are blocked for this site.</strong> Tap the{" "}
              <strong>lock / settings icon</strong> on the left side of your browser address bar →{" "}
              <strong>Permissions / Site settings</strong> → <strong>Notifications → Allow</strong>, then reload this page.
              (Also ensure Android Settings → Apps → Browser → Notifications is On.)
            </div>
          )}

          {!status?.configured && (
            <div style={{ fontSize: 11.5, color: "var(--amber)", background: "var(--amber-soft)", padding: "8px 11px", borderRadius: 9 }}>
              Admin setup needed: add <code>TELEGRAM_BOT_TOKEN</code>, <code>TELEGRAM_BOT_USERNAME</code>, and{" "}
              <code>TELEGRAM_WEBHOOK_SECRET</code> to backend environment variables.
            </div>
          )}

          {linkCode && !status?.linked && (
            <div
              style={{
                padding: 12,
                borderRadius: 12,
                background: "var(--surface-2)",
                border: "1px solid var(--border)",
                fontSize: 12.5,
                display: "grid",
                gap: 6,
              }}
            >
              <div>
                Send this command to{" "}
                <strong>{status?.botUsername ? `@${status.botUsername}` : "the StudyPlanner Bot"}</strong> (expires in 15 min):
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <code style={{ padding: "5px 10px", borderRadius: 8, background: "var(--bg)", border: "1px solid var(--border)", fontWeight: 700 }}>
                  /start {linkCode.code}
                </code>
                <button
                  type="button"
                  className="sp-btn"
                  onClick={() => {
                    void navigator.clipboard?.writeText(`/start ${linkCode.code}`);
                    toast("Copied command!");
                  }}
                >
                  <Copy size={12} /> Copy
                </button>
                {linkCode.deepLink && (
                  <a href={linkCode.deepLink} target="_blank" rel="noopener noreferrer" className="sp-btn sp-btn-primary">
                    <ExternalLink size={12} /> Open Telegram
                  </a>
                )}
              </div>
            </div>
          )}

          {status?.linked && status.link && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 8 }}>
              {prefs.map(([key, label, sub]) => (
                <label
                  key={key}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    padding: "9px 11px",
                    borderRadius: 10,
                    border: "1px solid var(--border)",
                    background: "var(--surface-2)",
                    cursor: "pointer",
                  }}
                >
                  <span>
                    <div style={{ fontSize: 12.5, fontWeight: 700 }}>{label}</div>
                    <div style={{ fontSize: 11, color: "var(--muted)" }}>{sub}</div>
                  </span>
                  <input
                    type="checkbox"
                    checked={Boolean(status.link?.[key])}
                    onChange={(e) => void handleTogglePref(key, e.target.checked)}
                  />
                </label>
              ))}
            </div>
          )}

          {isAdmin && (
            <div
              style={{
                marginTop: 4,
                padding: 12,
                borderRadius: 12,
                border: "1px solid var(--border)",
                background: "var(--primary-soft)",
                display: "grid",
                gap: 8,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 800, color: "var(--primary)" }}>
                <ShieldCheck size={15} /> Admin UPI Verification via Telegram
              </div>
              <p style={{ margin: 0, fontSize: 11.5, color: "var(--muted)", lineHeight: 1.45 }}>
                When linked as Admin (or added in <code>TELEGRAM_ADMIN_CHAT_IDS</code>), every new UPI payment arrives with screenshot +{" "}
                <b>Approve / Reject</b> buttons right in Telegram. Run <code>/pending</code> anytime.
              </p>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <input
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="https://your-api-domain/api/notifications/telegram/webhook"
                  style={{
                    flex: 1,
                    minWidth: 220,
                    padding: "7px 10px",
                    borderRadius: 8,
                    border: "1px solid var(--border)",
                    background: "var(--surface)",
                    color: "var(--text)",
                    fontSize: 12,
                  }}
                />
                <button type="button" className="sp-btn sp-btn-primary" disabled={busy} onClick={() => void registerWebhook()}>
                  Register Webhook
                </button>
              </div>
            </div>
          )}

          {localMsg && <div style={{ fontSize: 12, fontWeight: 700, color: "var(--emerald)" }}>{localMsg}</div>}
        </div>
      )}
    </div>
  );
}
