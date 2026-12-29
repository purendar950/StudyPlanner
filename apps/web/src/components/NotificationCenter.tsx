"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, CheckCheck } from "lucide-react";
import { apiJson } from "@/lib/api";

type NotifItem = {
  id: string;
  kind: string;
  title: string;
  body: string;
  href: string;
  read: boolean;
  created_at: string;
};

function fmtAgo(raw: string): string {
  const t = new Date(raw).getTime();
  if (!Number.isFinite(t)) return "";
  const mins = Math.max(0, Math.floor((Date.now() - t) / 60000));
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export function NotificationCenter() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotifItem[]>([]);
  const [unread, setUnread] = useState(0);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const firstLoadRef = useRef(true);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const showBrowserAlert = (n: NotifItem) => {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    if (Notification.permission !== "granted") return;
    try {
      if (navigator.serviceWorker?.controller) {
        void navigator.serviceWorker.ready.then((reg) => {
          void reg.showNotification(n.title, {
            body: n.body,
            icon: "/icon-192.png?v=3",
            badge: "/notification-badge.png?v=3",
            data: { href: n.href || "/" },
          });
        });
      } else {
        new Notification(n.title, { body: n.body, icon: "/icon-192.png?v=3" });
      }
    } catch {}
  };

  const loadFeed = useCallback(async () => {
    try {
      const res = await apiJson<{ items?: NotifItem[]; unread?: number }>("/notifications/feed?limit=20");
      const list = Array.isArray(res.items) ? res.items : [];
      if (!firstLoadRef.current) {
        for (const n of list) {
          if (!n.read && !seenIdsRef.current.has(n.id)) {
            showBrowserAlert(n);
            break; // Avoid spamming multiple OS popups at once
          }
        }
      }
      for (const n of list) seenIdsRef.current.add(n.id);
      firstLoadRef.current = false;
      setItems(list);
      setUnread(Number(res.unread || 0));
    } catch {}
  }, []);

  useEffect(() => {
    void loadFeed();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadFeed();
    }, 60000);
    const onFocus = () => void loadFeed();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [loadFeed]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const markAllRead = async () => {
    setItems((cur) => cur.map((n) => ({ ...n, read: true })));
    setUnread(0);
    try {
      await apiJson("/notifications/feed/read", { method: "POST", body: JSON.stringify({ all: true }) });
    } catch {}
  };

  const markOneRead = async (id: string) => {
    setItems((cur) => cur.map((n) => (n.id === id ? { ...n, read: true } : n)));
    setUnread((c) => Math.max(0, c - 1));
    try {
      await apiJson("/notifications/feed/read", { method: "POST", body: JSON.stringify({ ids: [id] }) });
    } catch {}
  };

  return (
    <div ref={wrapRef} style={{ position: "relative" }}>
      <button
        type="button"
        className="sp-btn sp-topbar-icon-btn"
        aria-label="Notifications"
        title="Notifications"
        onClick={() => {
          setOpen((v) => !v);
          if (!open) void loadFeed();
        }}
        style={{ position: "relative" }}
      >
        <Bell size={16} />
        {unread > 0 && (
          <span
            style={{
              position: "absolute",
              top: 3,
              right: 3,
              minWidth: 14,
              height: 14,
              padding: "0 3px",
              borderRadius: 999,
              background: "#ef4444",
              color: "#fff",
              fontSize: 9,
              fontWeight: 800,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              lineHeight: 1,
            }}
          >
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          className="sp-card"
          style={{
            position: "absolute",
            right: 0,
            top: "calc(100% + 8px)",
            width: "min(340px, calc(100vw - 24px))",
            maxHeight: 420,
            display: "flex",
            flexDirection: "column",
            padding: 0,
            overflow: "hidden",
            zIndex: 80,
            boxShadow: "0 18px 48px rgba(0,0,0,0.35)",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "10px 12px",
              borderBottom: "1px solid var(--border)",
            }}
          >
            <strong style={{ fontSize: 13 }}>Notifications</strong>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {unread > 0 && (
                <button
                  type="button"
                  onClick={() => void markAllRead()}
                  style={{
                    background: "none",
                    border: "none",
                    color: "var(--primary)",
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  <CheckCheck size={12} /> Mark read
                </button>
              )}
              <Link
                href="/profile"
                onClick={() => setOpen(false)}
                style={{ fontSize: 11, fontWeight: 600, color: "var(--muted)", textDecoration: "none" }}
              >
                Settings
              </Link>
            </div>
          </div>

          <div style={{ overflowY: "auto", maxHeight: 360 }}>
            {items.length === 0 ? (
              <div style={{ padding: "28px 16px", textAlign: "center", fontSize: 12, color: "var(--muted)" }}>
                No notifications yet. Connect Telegram in Profile for daily digests and UPI updates.
              </div>
            ) : (
              items.map((n) => (
                <Link
                  key={n.id}
                  href={n.href || "/"}
                  onClick={() => {
                    if (!n.read) void markOneRead(n.id);
                    setOpen(false);
                  }}
                  style={{
                    display: "block",
                    padding: "10px 12px",
                    borderBottom: "1px solid var(--border)",
                    textDecoration: "none",
                    color: "var(--text)",
                    background: n.read ? "transparent" : "var(--primary-soft)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginBottom: 2 }}>
                    <strong style={{ fontSize: 12.2, lineHeight: 1.3 }}>{n.title}</strong>
                    <span style={{ fontSize: 10, color: "var(--muted)", whiteSpace: "nowrap" }}>{fmtAgo(n.created_at)}</span>
                  </div>
                  <div style={{ fontSize: 11.5, color: "var(--muted)", lineHeight: 1.4 }}>{n.body}</div>
                </Link>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
