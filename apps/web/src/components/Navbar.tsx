"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { Bookmark, BookOpen, CalendarDays, ClipboardCheck, Flag, Flame, Home, Layers, LogOut, Moon, ShieldCheck, Sparkles, Sun, User, Wand2, X } from "lucide-react";
import { clearLocalProfile, fetchAndCacheProfile, getLocalProfile, getSupabase } from "@/lib/supabase";
import type { UserProfile } from "@/lib/types";
import { AuthModal } from "./AuthModal";
import { AiSettingsModal } from "./ai/AiSettingsModal";
import { useAiShortLabel } from "./ai/FreeAiProviderStrip";

interface AppFlags {
  maintenance?: { enabled?: boolean; message?: string };
  announcement?: { enabled?: boolean; title?: string; body?: string; badge?: string; link?: string };
}

export function Navbar() {
  const pathname = usePathname();
  const hideHeader = pathname?.startsWith("/test");
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [dark, setDark] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
  const aiShortLabel = useAiShortLabel();
  const [flags, setFlags] = useState<AppFlags | null>(null);
  const [annDismissed, setAnnDismissed] = useState(false);

  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark-mode"));
    fetch("/api/catalog/flags")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setFlags(d);
      })
      .catch(() => {});
    const sb = getSupabase();
    const initial = getLocalProfile();
    setProfile(initial);

    fetchAndCacheProfile(true).then((p) => {
      if (p) setProfile(p);
      else if (typeof window !== "undefined" && !window.location.pathname.startsWith("/test")) {
        try {
          if (!localStorage.getItem("sp_auth_seen_v1")) {
            setTimeout(() => {
              if (!getLocalProfile()) setAuthOpen(true);
            }, 700);
          }
        } catch {}
      }
    });

    const authSub = sb?.auth.onAuthStateChange((_ev, session) => {
      if (session?.user) {
        fetchAndCacheProfile(true).then((p) => p && setProfile(p));
      } else {
        clearLocalProfile();
        setProfile(null);
      }
    });

    const onUpdate = () => setProfile(getLocalProfile());
    const onOpenAuth = () => setAuthOpen(true);
    window.addEventListener("spProfileUpdated", onUpdate);
    window.addEventListener("spOpenAuth", onOpenAuth);
    return () => {
      authSub?.data.subscription.unsubscribe();
      window.removeEventListener("spProfileUpdated", onUpdate);
      window.removeEventListener("spOpenAuth", onOpenAuth);
    };
  }, []);

  const toggleTheme = () => {
    const next = !dark;
    const apply = () => {
      flushSync(() => setDark(next));
      document.documentElement.classList.toggle("dark-mode", next);
      try {
        localStorage.setItem("sp_theme", next ? "dark" : "light");
      } catch {}
    };
    const doc = document as Document & { startViewTransition?: (cb: () => void) => void };
    try {
      if (doc.startViewTransition) doc.startViewTransition(apply);
      else apply();
    } catch {
      apply();
    }
  };

  const handleLogout = async () => {
    const sb = getSupabase();
    clearLocalProfile();
    setProfile(null);
    window.dispatchEvent(new Event("spProfileUpdated"));
    if (sb) await sb.auth.signOut();
    window.location.href = "/";
  };

  return (
    <>
      {!hideHeader && (
        <header
          className="no-print"
          style={{
            position: "sticky",
            top: 0,
            zIndex: 40,
            background: "var(--surface)",
            borderBottom: "1px solid var(--border)",
          }}
        >
          <div
            style={{
              maxWidth: 1120,
              margin: "0 auto",
              padding: "10px 16px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
              <Link href="/" style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 800, fontSize: 18 }}>
                <span
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: 9,
                    background: "#0f172a",
                    border: "1px solid rgba(34, 197, 94, 0.35)",
                    color: "#fff",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: 13,
                    fontWeight: 900,
                    letterSpacing: "-0.02em",
                  }}
                >
                  <span style={{ color: "#ffffff" }}>S</span>
                  <span style={{ color: "#22c55e" }}>P</span>
                </span>
                <span style={{ letterSpacing: "-0.015em" }}>
                  <span className="sp-brand-study">Study</span>
                  <span className="sp-brand-planner">Planner</span>
                </span>
              </Link>
              <nav style={{ display: "flex", alignItems: "center", gap: 14, fontSize: 14, fontWeight: 600 }}>
                <Link href="/" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <Home size={15} /> Home
                </Link>
                <Link href="/planner" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <CalendarDays size={15} /> Planner
                </Link>
                <Link href="/exams?b=ssc" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <Layers size={15} /> Exams
                </Link>
                <Link href="/vocab" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <BookOpen size={15} /> Vocab
                </Link>
                <Link href="/attempts" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <ClipboardCheck size={15} /> My Attempts
                </Link>
                <Link href="/saved" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <Bookmark size={15} /> Saved
                </Link>
                <Link href="/mistakes" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <Flame size={15} /> Mistakes
                </Link>
                <Link href="/builder" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <Wand2 size={15} /> Builder
                </Link>
                <Link href="/reported" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <Flag size={15} /> Reports
                </Link>
                {(profile?.role === "admin" || profile?.role === "owner") && (
                  <Link href="/admin" style={{ display: "inline-flex", alignItems: "center", gap: 5, color: "var(--primary)" }}>
                    <ShieldCheck size={15} /> Admin
                  </Link>
                )}
              </nav>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <button
                type="button"
                className="sp-btn ai-trigger-btn"
                onClick={() => setAiSettingsOpen(true)}
                title={`AI Provider: ${aiShortLabel}`}
                style={{ padding: "7px 11px", fontSize: 12.5 }}
              >
                <Sparkles size={14} /> AI · {aiShortLabel}
              </button>
              <button type="button" className="sp-btn" onClick={toggleTheme} aria-label="Toggle theme" style={{ padding: "8px 10px" }}>
                {dark ? <Sun size={16} /> : <Moon size={16} />}
              </button>

              {profile ? (
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <Link
                    href="/profile"
                    className={`sp-badge ${profile.is_paid ? "sp-badge-pro" : "sp-badge-free"}`}
                    title="My Profile & Passes"
                    style={{ textDecoration: "none", cursor: "pointer" }}
                  >
                    <User size={12} style={{ marginRight: 4 }} />
                    {profile.full_name || profile.username || "Profile"}
                  </Link>
                  <button type="button" className="sp-btn" onClick={handleLogout} title="Logout" style={{ padding: "8px 10px" }}>
                    <LogOut size={15} />
                  </button>
                </div>
              ) : (
                <button type="button" className="sp-btn sp-btn-primary" onClick={() => setAuthOpen(true)}>
                  Login
                </button>
              )}
            </div>
          </div>
        </header>
      )}
      {!hideHeader && flags?.maintenance?.enabled && !pathname?.startsWith("/admin") && (
        <div className="no-print" style={{ background: "#b45309", color: "#fff", fontSize: 12.5, fontWeight: 700, padding: "8px 16px", textAlign: "center" }}>
          ⚠️ {flags.maintenance.message || "Scheduled maintenance in progress."}
        </div>
      )}
      {!hideHeader && flags?.announcement?.enabled && flags.announcement.title && !annDismissed && (
        <div className="no-print" style={{ background: "color-mix(in srgb, var(--primary) 12%, var(--surface))", borderBottom: "1px solid color-mix(in srgb, var(--primary) 30%, var(--border))", padding: "7px 16px", fontSize: 12.5, display: "flex", alignItems: "center", justifyContent: "center", gap: 10, flexWrap: "wrap" }}>
          {flags.announcement.badge && <span className="sp-badge sp-badge-new">{flags.announcement.badge}</span>}
          <b>{flags.announcement.title}</b>
          {flags.announcement.body && <span style={{ color: "var(--muted)" }}>{flags.announcement.body}</span>}
          {flags.announcement.link && (
            <Link href={flags.announcement.link} style={{ color: "var(--primary)", fontWeight: 700, textDecoration: "underline" }}>
              Open →
            </Link>
          )}
          <button type="button" onClick={() => setAnnDismissed(true)} aria-label="Dismiss announcement" style={{ border: 0, background: "transparent", cursor: "pointer", color: "var(--muted)" }}>
            <X size={14} />
          </button>
        </div>
      )}
      <AuthModal open={authOpen} onClose={() => setAuthOpen(false)} />
      <AiSettingsModal open={aiSettingsOpen} onClose={() => setAiSettingsOpen(false)} />
    </>
  );
}
