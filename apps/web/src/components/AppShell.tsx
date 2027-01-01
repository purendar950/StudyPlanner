"use client";

import { PageSkeleton } from "@/components/PageSkeleton";
import { BrandLogo } from "@/components/BrandLogo";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { subscribeThemeChange, toggleThemePreference } from "@/lib/theme";
import {
  Bookmark,
  BookOpen,
  Calculator,
  CalendarDays,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ChevronsUpDown,
  ClipboardCheck,
  Crown,
  Flag,
  Flame,
  Globe,
  Home,
  Layers,
  LogIn,
  LogOut,
  Menu,
  Moon,
  PanelLeft,
  PlaySquare,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  User,
  Wand2,
  X,
} from "lucide-react";
import { clearLocalProfile, fetchAndCacheProfile, getActivePassSummary, getLocalProfile, getSupabase } from "@/lib/supabase";
import { clearLocalAiConfig, syncAiConfigFromAccount } from "@/lib/ai-client";
import type { UserProfile } from "@/lib/types";
import { AuthModal } from "./AuthModal";
import { AiSettingsModal } from "./ai/AiSettingsModal";
import { FloatingAskAI } from "./ai/FloatingAskAI";
import { AiQuickMenu } from "./ai/AiQuickMenu";
import { NotificationCenter } from "./NotificationCenter";
import { OnboardingModal } from "./OnboardingModal";
import { useAiShortLabel } from "./ai/FreeAiProviderStrip";
import "./dashboard-shell.css";

interface AppFlags {
  maintenance?: { enabled?: boolean; message?: string };
  announcement?: { enabled?: boolean; title?: string; body?: string; badge?: string; link?: string };
}

interface SidebarNavItem {
  id: string;
  label: string;
  href?: string;
  matchPrefix?: string[];
  icon: typeof Home;
  group: "STUDY" | "WORKSPACE" | "ADMIN";
  color: string;
  bg: string;
  isAi?: boolean;
}

function getInitials(profile: UserProfile | null): string {
  if (!profile) return "GU";
  const raw = (profile.full_name || profile.username || profile.email || "SP").trim();
  const parts = raw.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] || ""}${parts[1][0] || ""}`.toUpperCase();
  }
  return raw.slice(0, 2).toUpperCase();
}

const PUBLIC_PATHS = new Set([
  "/",
  "/about-us",
  "/contact-us",
  "/privacy-policy",
  "/refund-policy",
  "/terms-conditions",
  "/delete-account",
  "/reset-password",
]);

// Fast, prefetched navigations should never flash a replacement page.
function SidebarWait({ title }: { title: string }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), 120);
    return () => window.clearTimeout(timer);
  }, []);
  if (!visible) return null;
  return (
    <div className="sp-route-wait">
      <PageSkeleton title={title} search={title === "Exams"} />
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const hideShell = pathname?.startsWith("/test");
  const isPublicPath = Boolean(pathname && PUBLIC_PATHS.has(pathname));

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [dark, setDark] = useState(true);
  const [authOpen, setAuthOpen] = useState(false);
  const [authStage, setAuthStage] = useState<"welcome" | "form">("welcome");
  const [authMode, setAuthMode] = useState<"signin" | "signup">("signin");
  const [onboardingActive, setOnboardingActive] = useState(false);
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
  const aiShortLabel = useAiShortLabel();
  const [flags, setFlags] = useState<AppFlags | null>(null);
  const [annDismissed, setAnnDismissed] = useState(false);

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [navSearch, setNavSearch] = useState("");
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [pending, startNavigation] = useTransition();
  const [destination, setDestination] = useState("");

  // onNavigate only handles same-tab app navigation. Keep modified clicks native.
  function navigateTo(href: string, title: string) {
    return (event: { preventDefault: () => void }) => {
      event.preventDefault();
      setMobileOpen(false);
      setUserMenuOpen(false);
      setDestination(title);
      startNavigation(() => router.push(href));
    };
  }

  const userCardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const unsubTheme = subscribeThemeChange(setDark);
    try {
      setCollapsed(localStorage.getItem("sp_sidebar_collapsed") === "1");
    } catch {}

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
      if (p) {
        setProfile(p);
      } else {
        setProfile(null);
      }
      setAuthChecked(true);
    });

    const authSub = sb?.auth.onAuthStateChange((_ev, session) => {
      if (session?.user) {
        fetchAndCacheProfile(true).then((p) => {
          if (p) setProfile(p);
          setAuthChecked(true);
        });
      } else {
        clearLocalProfile();
        setProfile(null);
        setAuthChecked(true);
      }
    });

    const onUpdate = () => setProfile(getLocalProfile());
    const onOpenAuth = (ev: Event) => {
      const detail = (ev as CustomEvent<{ stage?: "welcome" | "form"; mode?: "signin" | "signup" }>).detail;
      setAuthStage(detail?.stage || "welcome");
      setAuthMode(detail?.mode || "signin");
      setAuthOpen(true);
    };
    window.addEventListener("spProfileUpdated", onUpdate);
    window.addEventListener("spOpenAuth", onOpenAuth);
    return () => {
      unsubTheme();
      authSub?.data.subscription.unsubscribe();
      window.removeEventListener("spProfileUpdated", onUpdate);
      window.removeEventListener("spOpenAuth", onOpenAuth);
    };
  }, []);

  useEffect(() => {
    if (!authChecked || hideShell) return;
    if (profile && profile.onboarding_completed === false) {
      setOnboardingActive(true);
      setAuthOpen(false);
    } else if (!profile) {
      setOnboardingActive(false);
    }
  }, [authChecked, hideShell, profile]);

  useEffect(() => {
    if (!authChecked || !profile?.id) return;
    void syncAiConfigFromAccount();
  }, [authChecked, profile?.id]);

  // Close mobile drawer and user popover on route change
  useEffect(() => {
    setMobileOpen(false);
    setUserMenuOpen(false);
  }, [pathname]);

  // Close user menu popover on click outside or Escape key
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setUserMenuOpen(false);
        setMobileOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!userMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (userCardRef.current && !userCardRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [userMenuOpen]);

  // Lock background page scroll while mobile drawer is open
  useEffect(() => {
    if (!mobileOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [mobileOpen]);

  const toggleTheme = () => {
    toggleThemePreference({ syncReact: (next) => setDark(next) });
  };

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("sp_sidebar_collapsed", next ? "1" : "0");
      } catch {}
      return next;
    });
  };

  const isLandingMode = pathname === "/" && !profile;
  const isDashboard = pathname === "/" && Boolean(profile);
  const needsLoginRedirect = authChecked && !profile && !isPublicPath;

  useEffect(() => {
    if (typeof document === "undefined") return;
    if (isLandingMode) {
      document.documentElement.setAttribute("data-sp-landing", "1");
    } else {
      document.documentElement.removeAttribute("data-sp-landing");
    }
    return () => {
      document.documentElement.removeAttribute("data-sp-landing");
    };
  }, [isLandingMode]);

  useEffect(() => {
    if (needsLoginRedirect) {
      router.replace("/");
    }
  }, [needsLoginRedirect, router]);

  const handleLogout = async () => {
    setUserMenuOpen(false);
    const sb = getSupabase();
    clearLocalProfile();
    clearLocalAiConfig();
    setProfile(null);
    window.dispatchEvent(new Event("spProfileUpdated"));
    if (sb) await sb.auth.signOut();
    router.replace("/");
  };

  const isAdmin = profile?.role === "admin" || profile?.role === "owner";

  const navItems: SidebarNavItem[] = useMemo(() => {
    const base: SidebarNavItem[] = [
      { id: "home", label: "Home", href: "/", matchPrefix: ["/"], icon: Home, group: "STUDY", color: "#3b82f6", bg: "rgba(59, 130, 246, 0.15)" },
      { id: "planner", label: "Planner", href: "/planner", matchPrefix: ["/planner"], icon: CalendarDays, group: "STUDY", color: "#10b981", bg: "rgba(16, 185, 129, 0.15)" },
      { id: "exams", label: "Exams", href: "/exams?b=ssc", matchPrefix: ["/exams"], icon: Layers, group: "STUDY", color: "#6366f1", bg: "rgba(99, 102, 241, 0.15)" },
      { id: "courses", label: "Courses", href: "/courses", matchPrefix: ["/courses"], icon: PlaySquare, group: "STUDY", color: "#ec4899", bg: "rgba(236, 72, 153, 0.15)" },
      { id: "vocab", label: "Vocab", href: "/vocab", matchPrefix: ["/vocab"], icon: BookOpen, group: "STUDY", color: "#10b981", bg: "rgba(16, 185, 129, 0.15)" },
      { id: "calculations", label: "Calculations", href: "/calculations", matchPrefix: ["/calculations"], icon: Calculator, group: "STUDY", color: "#0ea5e9", bg: "rgba(14, 165, 233, 0.15)" },
      { id: "current-affairs", label: "Current Affairs", href: "/current-affairs", matchPrefix: ["/current-affairs"], icon: Globe, group: "STUDY", color: "#14b8a6", bg: "rgba(20, 184, 166, 0.15)" },
      { id: "attempts", label: "My Attempts", href: "/attempts", matchPrefix: ["/attempts"], icon: ClipboardCheck, group: "WORKSPACE", color: "#06b6d4", bg: "rgba(6, 182, 212, 0.15)" },
      { id: "saved", label: "Saved", href: "/saved", matchPrefix: ["/saved"], icon: Bookmark, group: "WORKSPACE", color: "#f59e0b", bg: "rgba(245, 158, 11, 0.16)" },
      { id: "mistakes", label: "Mistakes", href: "/mistakes", matchPrefix: ["/mistakes"], icon: Flame, group: "WORKSPACE", color: "#f97316", bg: "rgba(249, 115, 22, 0.16)" },
      { id: "builder", label: "Builder", href: "/builder", matchPrefix: ["/builder"], icon: Wand2, group: "WORKSPACE", color: "#8b5cf6", bg: "rgba(139, 92, 246, 0.16)" },
      { id: "reports", label: "Reports", href: "/reported", matchPrefix: ["/reported"], icon: Flag, group: "WORKSPACE", color: "#f43f5e", bg: "rgba(244, 63, 94, 0.15)" },
      { id: "ai", label: `AI · ${aiShortLabel}`, icon: Sparkles, group: "WORKSPACE", color: "#d946ef", bg: "rgba(217, 70, 239, 0.16)", isAi: true },
    ];
    if (isAdmin) {
      base.push({ id: "admin", label: "Admin Panel", href: "/admin", matchPrefix: ["/admin"], icon: ShieldCheck, group: "ADMIN", color: "#14b8a6", bg: "rgba(20, 184, 166, 0.16)" });
    }
    return base;
  }, [aiShortLabel, isAdmin]);

  const filteredItems = useMemo(() => {
    if (isDashboard) return navItems;
    const q = navSearch.trim().toLowerCase();
    if (!q) return navItems;
    return navItems.filter((it) => it.label.toLowerCase().includes(q) || it.group.toLowerCase().includes(q));
  }, [navItems, navSearch, isDashboard]);

  const groups: Array<"STUDY" | "WORKSPACE" | "ADMIN"> = isAdmin ? ["STUDY", "WORKSPACE", "ADMIN"] : ["STUDY", "WORKSPACE"];

  const isRouteActive = (item: SidebarNavItem) => {
    if (!item.matchPrefix || !pathname) return false;
    return item.matchPrefix.some((p) => (p === "/" ? pathname === "/" : pathname === p || pathname.startsWith(`${p}/`)));
  };

  if (needsLoginRedirect) {
    return (
      <div
        style={{
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 14,
          background: "var(--bg)",
          color: "var(--text)",
          padding: 24,
          textAlign: "center",
        }}
      >
        <div style={{ fontSize: 16, fontWeight: 800 }}>Sign in required</div>
        <div style={{ fontSize: 13, color: "var(--muted)" }}>Redirecting to StudyPlanner home…</div>
        <button
          type="button"
          className="sp-btn sp-btn-primary"
          onClick={() => {
            setAuthStage("form");
            setAuthMode("signin");
            setAuthOpen(true);
          }}
        >
          Login Now
        </button>
        <AuthModal open={authOpen} initialStage={authStage} initialMode={authMode} onClose={() => setAuthOpen(false)} />
      </div>
    );
  }

  if (isLandingMode) {
    return (
      <>
        <div style={{ minHeight: "100vh", width: "100%" }}>{children}</div>
        <AuthModal open={authOpen} initialStage={authStage} initialMode={authMode} onClose={() => setAuthOpen(false)} />
        <AiSettingsModal open={aiSettingsOpen} onClose={() => setAiSettingsOpen(false)} />
      </>
    );
  }

  if (hideShell) {
    return (
      <>
        <main style={{ flex: 1 }}>{children}</main>
        <AuthModal open={authOpen} initialStage={authStage} initialMode={authMode} onClose={() => setAuthOpen(false)} />
        <AiSettingsModal open={aiSettingsOpen} onClose={() => setAiSettingsOpen(false)} />
      </>
    );
  }

  const passSummary = getActivePassSummary(profile);
  const isPaid = passSummary.isPaid;
  const hasAllExamsPass = passSummary.hasAllExams;
  const passScopeLabel = passSummary.scopeLabel;
  const initials = getInitials(profile);
  const displayName = profile ? profile.full_name || profile.username || profile.email.split("@")[0] : "Guest Student";
  const displaySub = profile ? profile.email : "Sign in to sync & unlock ₹99 pass";

  const accountMenu = userMenuOpen && (
    <div className="sp-user-popover sp-card" role="menu">
      <div className="sp-user-pop-head">
        <strong>{displayName}</strong>
        <span>{profile?.email || ""}</span>
      </div>
      <Link href="/profile" className="sp-user-pop-item" onNavigate={navigateTo("/profile", "My Profile")}>
        <User size={15} /> My Profile
      </Link>
      <Link href="/my-passes" className="sp-user-pop-item" onNavigate={navigateTo("/my-passes", "My Passes")}>
        <Crown size={15} /> My Passes &amp; UPI
      </Link>
      {isAdmin && (
        <Link href="/admin" className="sp-user-pop-item" onNavigate={navigateTo("/admin", "Admin Panel")}>
          <ShieldCheck size={15} /> Admin Panel
        </Link>
      )}
      <button
        type="button"
        className="sp-user-pop-item"
        onClick={() => {
          setUserMenuOpen(false);
          setAiSettingsOpen(true);
        }}
      >
        <Sparkles size={15} /> AI · {aiShortLabel}
      </button>
      <button type="button" className="sp-user-pop-item is-danger" onClick={handleLogout}>
        <LogOut size={15} /> Logout
      </button>
    </div>
  );

  return (
    <div className={isDashboard ? `sp-app-frame sp-dashboard-shell${collapsed ? " sp-dashboard-mini" : ""}` : "sp-app-frame"}>
      <div className="sp-loading-line" aria-hidden="true" />
      {/* TOP BAR matching router.bynara.id/dashboard */}
      <header className="no-print sp-topbar">
        <div className="sp-topbar-left">
          <button
            type="button"
            className="sp-btn sp-mobile-menu-btn"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation menu"
          >
            <Menu size={18} />
          </button>

          <Link href="/" aria-label="StudyPlanner home" className="sp-brand-link">
            <BrandLogo className="sp-brand-badge" />
            <span className="sp-brand-word">
              <span className="sp-brand-study">Study</span>
              <span className="sp-brand-planner">Planner</span>
            </span>
          </Link>
          {isDashboard && (
            <>
              <button
                className="sp-dashboard-toggle"
                type="button"
                onClick={toggleCollapsed}
                aria-expanded={!collapsed}
                aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              >
                <PanelLeft size={19} />
              </button>
              <button
                className="sp-dashboard-find"
                type="button"
                aria-haspopup="dialog"
                aria-label="Search exams, topics, study tools"
                onClick={() => window.dispatchEvent(new Event("spDashboardSearch"))}
              >
                <Search size={18} />
                <span>Search exams, topics, study tools…</span>
                <kbd>/</kbd>
              </button>
            </>
          )}
        </div>

        <div className="sp-topbar-right">
          <AiQuickMenu onManage={() => setAiSettingsOpen(true)} />

          <button
            type="button"
            className="sp-btn sp-topbar-icon-btn"
            onClick={toggleTheme}
            aria-label="Toggle theme"
            title={dark ? "Switch to Light Mode" : "Switch to Dark Mode"}
          >
            {dark ? <Sun size={16} /> : <Moon size={16} />}
          </button>
          {profile && <NotificationCenter />}

          {!isDashboard && <Link
            href="/my-passes"
            className={`sp-btn sp-topbar-pass-btn ${isPaid ? "is-paid" : "sp-btn-primary"}`}
            title={isPaid ? "Manage your active pass" : "Unlock 1-Year Pass ₹99 (SP2026)"}
          >
            <Crown size={14} />
            <span>{isPaid ? "Pro Pass" : "Unlock ₹99"}</span>
          </Link>}

          {!profile ? (
            <button type="button" className="sp-btn sp-topbar-login-btn" onClick={() => setAuthOpen(true)}>
              <LogIn size={14} />
              <span className="sp-hide-xs">Login</span>
            </button>
          ) : isDashboard ? (
            <div className="sp-dashboard-profile" ref={userCardRef}>
              <button
                type="button"
                className="sp-topbar-avatar"
                aria-label={`${displayName} · Account menu`}
                aria-expanded={userMenuOpen}
                onClick={() => setUserMenuOpen(open => !open)}
              >
                {initials}
              </button>
              {accountMenu}
            </div>
          ) : (
            <Link href="/profile" className="sp-topbar-avatar" title={`${displayName} · View Profile`}>
              {initials}
            </Link>
          )}
        </div>
      </header>

      {/* Maintenance / Announcement Banners */}
      {flags?.maintenance?.enabled && !pathname?.startsWith("/admin") && (
        <div
          className="no-print"
          style={{ background: "#b45309", color: "#fff", fontSize: 12.5, fontWeight: 700, padding: "8px 16px", textAlign: "center" }}
        >
          ⚠️ {flags.maintenance.message || "Scheduled maintenance in progress."}
        </div>
      )}
      {flags?.announcement?.enabled && flags.announcement.title && !annDismissed && (
        <div
          className="no-print"
          style={{
            background: "color-mix(in srgb, var(--primary) 12%, var(--surface))",
            borderBottom: "1px solid color-mix(in srgb, var(--primary) 30%, var(--border))",
            padding: "7px 16px",
            fontSize: 12.5,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          {flags.announcement.badge && <span className="sp-badge sp-badge-new">{flags.announcement.badge}</span>}
          <b>{flags.announcement.title}</b>
          {flags.announcement.body && <span style={{ color: "var(--muted)" }}>{flags.announcement.body}</span>}
          {flags.announcement.link && (
            <Link href={flags.announcement.link} style={{ color: "var(--primary)", fontWeight: 700, textDecoration: "underline" }}>
              Open →
            </Link>
          )}
          <button
            type="button"
            onClick={() => setAnnDismissed(true)}
            aria-label="Dismiss announcement"
            style={{ border: 0, background: "transparent", cursor: "pointer", color: "var(--muted)" }}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* BODY LAYOUT: Sticky Left Sidebar + Main Content */}
      <div className="sp-shell-layout">
        {mobileOpen && (
          <div className="sp-sidebar-backdrop no-print" onClick={() => setMobileOpen(false)} aria-hidden="true" />
        )}

        <aside
          className={`no-print sp-sidebar ${collapsed && !(isDashboard && mobileOpen) ? "is-collapsed" : ""} ${mobileOpen ? "is-mobile-open" : ""}`}
          aria-label="Primary Sidebar Navigation"
        >
          {/* Mobile Drawer Brand Header */}
          <div className="sp-mobile-drawer-head sp-mobile-only">
            <Link href="/" aria-label="StudyPlanner home" className="sp-brand-link" onNavigate={navigateTo("/", "Home")}>
              <BrandLogo className="sp-brand-badge" />
              <span className="sp-brand-word">
                <span className="sp-brand-study">Study</span>
                <span className="sp-brand-planner">Planner</span>
              </span>
            </Link>
            <button
              type="button"
              className="sp-sidebar-toggle-btn"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation menu"
            >
              <X size={16} />
            </button>
          </div>

          {/* Sidebar Header: Search + Collapse/Expand button */}
          {!isDashboard && <div className="sp-sidebar-top">
            {(!collapsed || mobileOpen) && (
              <div className="sp-sidebar-search">
                <Search size={14} className="sp-sidebar-search-ico" />
                <input
                  type="text"
                  value={navSearch}
                  onChange={(e) => setNavSearch(e.target.value)}
                  placeholder="Search menu..."
                  aria-label="Search sidebar menu"
                />
                {navSearch ? (
                  <button
                    type="button"
                    onClick={() => setNavSearch("")}
                    aria-label="Clear search"
                    className="sp-sidebar-clear-btn"
                  >
                    <X size={12} />
                  </button>
                ) : null}
              </div>
            )}

            <button
              type="button"
              className="sp-sidebar-toggle-btn sp-desktop-only"
              onClick={toggleCollapsed}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              {collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
            </button>
          </div>}

          {/* Navigation Groups */}
          <nav className="sp-sidebar-scroll">
            {groups.map((grp, grpIdx) => {
              const items = filteredItems.filter((it) => it.group === grp);
              if (items.length === 0) return null;
              return (
                <div key={grp} className="sp-nav-group">
                  {(!collapsed || mobileOpen) ? (
                    <div className="sp-nav-group-label">{grp}</div>
                  ) : grpIdx > 0 ? (
                    <div className="sp-nav-rail-divider" />
                  ) : null}

                  <div className="sp-nav-group-list">
                    {items.map((item) => {
                      const Icon = item.icon;
                      const active = item.isAi ? aiSettingsOpen : isRouteActive(item);
                      const isMini = collapsed && !mobileOpen;

                      if (item.isAi) {
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              setMobileOpen(false);
                              setAiSettingsOpen(true);
                            }}
                            className={`sp-nav-item sp-nav-ai ${active ? "is-active" : ""}`}
                            title={item.label}
                          >
                            <span
                              className="sp-nav-ico-wrap"
                              style={{
                                background: active ? item.color : item.bg,
                                color: active ? "#ffffff" : item.color,
                              }}
                            >
                              <Icon size={16} className="sp-nav-ico" />
                            </span>
                            {!isMini && (
                              <span className="sp-nav-label">
                                {item.label}
                              </span>
                            )}
                            {!isMini && <span className="sp-ai-dot" title="Active AI Provider" />}
                          </button>
                        );
                      }

                      return (
                        <Link
                          key={item.id}
                          href={item.href || "/"}
                          onNavigate={navigateTo(item.href || "/", item.label)}
                          className={`sp-nav-item ${active ? "is-active" : ""}`}
                          title={item.label}
                        >
                          <span
                            className="sp-nav-ico-wrap"
                            style={{
                              background: active ? item.color : item.bg,
                              color: active ? "#ffffff" : item.color,
                            }}
                          >
                            <Icon size={16} className="sp-nav-ico" />
                          </span>
                          {!isMini && <span className="sp-nav-label">{isDashboard && item.id === "builder" ? "Mock Builder" : item.label}</span>}
                        </Link>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            {filteredItems.length === 0 && (!collapsed || mobileOpen) && (
              <div style={{ fontSize: 12.5, color: "var(--muted)", padding: "12px 10px", textAlign: "center" }}>
                No menu item matches “{navSearch}”
              </div>
            )}
          </nav>

          {/* Bottom Pinned Footer: Pass Status Card + User Login/Account Card (like router.bynara.id/dashboard) */}
          <div className="sp-sidebar-footer" ref={isDashboard ? undefined : userCardRef}>
            {!isDashboard && accountMenu}

            {isDashboard ? (
              <Link
                href="/my-passes"
                onNavigate={navigateTo("/my-passes", "My Passes")}
                className="sp-dashboard-pass"
                title={isPaid ? "Manage Pro Pass" : "Explore passes"}
              >
                <Crown size={19} />
                {(!collapsed || mobileOpen) && (
                  <>
                    <span>
                      {isPaid ? "Pro Pass" : "Free Plan"}
                      <small>{isPaid ? (hasAllExamsPass ? "All exams unlocked" : passScopeLabel) : "Unlock for ₹99"}</small>
                    </span>
                    <ChevronRight size={15} />
                  </>
                )}
              </Link>
            ) : collapsed && !mobileOpen ? (
              <Link
                href="/my-passes"
                onNavigate={navigateTo("/my-passes", "My Passes")}
                className={`sp-rail-footer-btn ${isPaid ? "is-paid" : ""}`}
                title={isPaid ? "Pro Pass Active — View Validity" : "Free Plan — Upgrade to 1-Year Pass for ₹99 (SP2026)"}
              >
                <Crown size={17} />
              </Link>
            ) : (
              <Link href="/my-passes" onNavigate={navigateTo("/my-passes", "My Passes")} className={`sp-tier-card ${isPaid ? "is-paid" : ""}`}>
                <div className="sp-tier-row">
                  <span className="sp-tier-badge">
                    <Crown size={14} />
                    <span>{isPaid ? "Pro Pass Active" : "Free Plan"}</span>
                  </span>
                  <span className="sp-tier-right">{isPaid ? passScopeLabel : "₹99 Offer"}</span>
                </div>
                <div className="sp-tier-sub">
                  {isPaid ? (
                    <>
                      <span>{hasAllExamsPass ? "All Mocks Unlocked" : "Scoped Pass Active"}</span>
                      <span style={{ color: "var(--emerald)", fontWeight: 700 }}>Active</span>
                    </>
                  ) : (
                    <>
                      <span>Use SP2026 · 1 Year</span>
                      <span style={{ color: "var(--primary)", fontWeight: 700 }}>Unlock →</span>
                    </>
                  )}
                </div>
                <div className="sp-tier-bar">
                  <div className="sp-tier-bar-fill" style={{ width: isPaid ? "100%" : "28%" }} />
                </div>
              </Link>
            )}

            {!isDashboard && (collapsed && !mobileOpen ? (
              profile ? (
                <button
                  type="button"
                  className="sp-rail-avatar-btn"
                  onClick={() => setUserMenuOpen((s) => !s)}
                  title={`${displayName} (${profile.email})`}
                >
                  {initials}
                </button>
              ) : (
                <button
                  type="button"
                  className="sp-rail-footer-btn is-login"
                  onClick={() => setAuthOpen(true)}
                  title="Login / Sign Up"
                >
                  <LogIn size={17} />
                </button>
              )
            ) : profile ? (
              <button
                type="button"
                className="sp-user-card"
                onClick={() => setUserMenuOpen((s) => !s)}
                aria-expanded={userMenuOpen}
              >
                <span className="sp-user-avatar">{initials}</span>
                <span className="sp-user-meta">
                  <strong>{displayName}</strong>
                  <small>{displaySub}</small>
                </span>
                <ChevronsUpDown size={15} className="sp-user-chev" />
              </button>
            ) : (
              <button
                type="button"
                className="sp-user-card is-guest"
                onClick={() => setAuthOpen(true)}
              >
                <span className="sp-user-avatar is-guest">
                  <LogIn size={16} />
                </span>
                <span className="sp-user-meta">
                  <strong>Login / Sign Up</strong>
                  <small>{displaySub}</small>
                </span>
                <ChevronsUpDown size={15} className="sp-user-chev" />
              </button>
            ))}
          </div>
        </aside>

        {/* Main Content Column */}
        <div className="sp-page-stack">
          <div className="sp-main-area" inert={pending} aria-busy={pending}>{children}</div>
          {pending && <SidebarWait title={destination} />}
        </div>
      </div>

      <AuthModal open={authOpen} initialStage={authStage} initialMode={authMode} onClose={() => setAuthOpen(false)} />
      {authChecked && profile?.id && !onboardingActive && !pathname?.startsWith("/admin") &&
        <FloatingAskAI key={profile.id} pathname={pathname || "/"} aiLabel={aiShortLabel}
          settingsOpen={aiSettingsOpen} onSettings={()=>setAiSettingsOpen(true)}/>}
      <OnboardingModal
        open={onboardingActive && Boolean(profile) && !hideShell}
        profile={profile}
        onCompleted={(updated) => {
          setOnboardingActive(false);
          if (updated) setProfile(updated);
          else if (updated === null) setProfile(getLocalProfile());
        }}
      />
      <AiSettingsModal open={aiSettingsOpen} onClose={() => setAiSettingsOpen(false)} />
    </div>
  );
}
