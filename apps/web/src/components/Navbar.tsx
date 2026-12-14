"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Bookmark, BookOpen, ClipboardCheck, Flag, Home, Layers, LogOut, Moon, Sun, User } from "lucide-react";
import { clearLocalProfile, fetchAndCacheProfile, getLocalProfile, getSupabase } from "@/lib/supabase";
import type { UserProfile } from "@/lib/types";
import { AuthModal } from "./AuthModal";

export function Navbar() {
  const pathname = usePathname();
  const hideHeader = pathname?.startsWith("/test");
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [dark, setDark] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);

  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark-mode"));
    const sb = getSupabase();
    const initial = getLocalProfile();
    setProfile(initial);

    fetchAndCacheProfile().then((p) => {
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
    setDark(next);
    document.documentElement.classList.toggle("dark-mode", next);
    try {
      localStorage.setItem("sp_theme", next ? "dark" : "light");
    } catch {}
  };

  const handleLogout = async () => {
    const sb = getSupabase();
    clearLocalProfile();
    setProfile(null);
    if (sb) await sb.auth.signOut();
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
                    background: "var(--primary)",
                    color: "#fff",
                    display: "grid",
                    placeItems: "center",
                    fontSize: 14,
                  }}
                >
                  SP
                </span>
                <span>StudyPlanner</span>
              </Link>
              <nav style={{ display: "flex", alignItems: "center", gap: 14, fontSize: 14, fontWeight: 600 }}>
                <Link href="/" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <Home size={15} /> Home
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
                <Link href="/reported" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <Flag size={15} /> Reports
                </Link>
              </nav>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <button type="button" className="sp-btn" onClick={toggleTheme} aria-label="Toggle theme" style={{ padding: "8px 10px" }}>
                {dark ? <Sun size={16} /> : <Moon size={16} />}
              </button>

              {profile ? (
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span className={`sp-badge ${profile.is_paid ? "sp-badge-pro" : "sp-badge-free"}`}>
                    <User size={12} style={{ marginRight: 4 }} />
                    {profile.full_name || profile.username || "User"}
                  </span>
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
      <AuthModal open={authOpen} onClose={() => setAuthOpen(false)} />
    </>
  );
}
