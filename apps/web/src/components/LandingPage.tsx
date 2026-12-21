"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import {
  BookOpen,
  CalendarDays,
  ChevronDown,
  LineChart,
  Monitor,
  Moon,
  PlaySquare,
  Puzzle,
  Sun,
} from "lucide-react";

type HeroTab = "mock" | "planner" | "course";

const EXAMS = [
  "SSC CGL",
  "SSC CHSL",
  "SSC MTS",
  "SSC CPO",
  "SSC Steno",
  "RRB NTPC",
  "RRB Group D",
  "RRB ALP",
  "RRB JE",
  "Delhi Police",
  "UP Police COP",
];

const FAQS = [
  {
    q: "Can I try StudyPlanner without paying?",
    a: "Yes. Every paid mock series includes 2 free demo tests, plus full access to the Study Planner, Vocab drills, SpeedMath, and YouTube playlist playback after creating a free account.",
  },
  {
    q: "Are the mock interfaces like real SSC / Railway exams?",
    a: "Yes — switch between EDIQUITY and TCS CBT modes with bilingual English/Hindi support, real exam timers, question palette filtering, and server-verified scoring.",
  },
  {
    q: "How does the SP2026 ₹99 offer work?",
    a: "Sign in, open My Passes, apply coupon SP2026 to drop the 1-Year Complete Pass from ₹149 to ₹99, pay via UPI, and once verified all paid exams and AI tools unlock for 365 days.",
  },
  {
    q: "What happens when I log out?",
    a: "Logging out clears your session and returns you directly to this landing page. Signing back in opens your full StudyPlanner dashboard automatically.",
  },
];

function openAuth(mode: "signin" | "signup") {
  window.dispatchEvent(
    new CustomEvent("spOpenAuth", { detail: { stage: "welcome", mode } })
  );
}

export function LandingPage() {
  const [dark, setDark] = useState(true);
  const [heroTab, setHeroTab] = useState<HeroTab>("mock");
  const [coupon, setCoupon] = useState("SP2026");
  const [applied, setApplied] = useState(false);
  const [couponMsg, setCouponMsg] = useState("Tap Apply to test coupon SP2026 live.");
  const [couponErr, setCouponErr] = useState(false);
  const [openFaq, setOpenFaq] = useState<number>(0);

  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark-mode"));
    const obs = new MutationObserver(() => {
      setDark(document.documentElement.classList.contains("dark-mode"));
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => obs.disconnect();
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

  const applyCoupon = () => {
    const code = coupon.trim().toUpperCase();
    if (code === "SP2026") {
      setApplied(true);
      setCouponErr(false);
      setCouponMsg("✓ SP2026 applied! You save ₹50 on the ₹149 pass.");
    } else {
      setApplied(false);
      setCouponErr(true);
      setCouponMsg("Invalid coupon — try SP2026 for the ₹99 offer.");
    }
  };

  return (
    <div className="sp-lp">
      <style>{`
        .sp-lp {
          min-height: 100vh;
          background: var(--bg);
          color: var(--text);
          overflow-x: hidden;
        }
        .sp-lp-wrap {
          max-width: 1140px;
          margin: 0 auto;
          padding: 0 20px;
        }
        .sp-lp-nav {
          position: sticky;
          top: 0;
          z-index: 40;
          background: color-mix(in srgb, var(--bg) 82%, transparent);
          backdrop-filter: blur(14px);
          border-bottom: 1px solid var(--border);
        }
        .sp-lp-nav-in {
          display: flex;
          align-items: center;
          justify-content: space-between;
          height: 64px;
          gap: 12px;
        }
        .sp-lp-brand {
          display: inline-flex;
          align-items: center;
          gap: 10px;
          font-weight: 800;
          font-size: 17px;
          text-decoration: none;
          color: var(--text);
        }
        .sp-lp-badge {
          width: 32px;
          height: 32px;
          border-radius: 10px;
          background: linear-gradient(135deg, #10b981, #059669);
          color: #fff;
          font-size: 12px;
          font-weight: 900;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          box-shadow: 0 4px 14px rgba(16, 185, 129, 0.35);
        }
        .sp-lp-links {
          display: flex;
          gap: 22px;
          font-size: 13px;
          font-weight: 600;
          color: var(--muted);
        }
        .sp-lp-links a { text-decoration: none; color: inherit; }
        .sp-lp-links a:hover { color: var(--text); }
        .sp-lp-actions { display: flex; align-items: center; gap: 8px; }
        .sp-lp-icon-btn {
          width: 36px;
          height: 36px;
          border-radius: 10px;
          border: 1px solid var(--border);
          background: var(--surface);
          color: var(--text);
          display: inline-flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
        }
        .sp-lp-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 7px;
          padding: 9px 16px;
          border-radius: 10px;
          font-size: 13px;
          font-weight: 700;
          border: 1px solid transparent;
          cursor: pointer;
          text-decoration: none;
          transition: transform 0.15s ease, opacity 0.15s ease;
        }
        .sp-lp-btn:hover { transform: translateY(-1px); }
        .sp-lp-btn-ghost {
          background: var(--surface);
          border-color: var(--border);
          color: var(--text);
        }
        .sp-lp-btn-em {
          background: linear-gradient(135deg, var(--primary), var(--primary-2, #4356e8));
          color: #fff;
          box-shadow: 0 6px 20px color-mix(in srgb, var(--primary) 34%, transparent);
        }
        .sp-lp-btn-blue {
          background: var(--surface);
          border-color: var(--border);
          color: var(--text);
        }
        .sp-lp-hero {
          padding: 54px 0 42px;
          background:
            radial-gradient(620px 300px at 15% 10%, color-mix(in srgb, var(--primary) 16%, transparent), transparent 70%),
            radial-gradient(600px 320px at 85% 20%, color-mix(in srgb, var(--purple) 14%, transparent), transparent 70%);
        }
        .sp-lp-hero-grid {
          display: grid;
          grid-template-columns: 1.05fr 0.95fr;
          gap: 34px;
          align-items: center;
        }
        .sp-lp-offer {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 6px 12px;
          border-radius: 999px;
          background: var(--primary-soft);
          border: 1px solid color-mix(in srgb, var(--primary) 35%, transparent);
          color: var(--primary);
          font-size: 12px;
          font-weight: 700;
          margin-bottom: 16px;
        }
        .sp-lp-dot {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          background: var(--emerald);
          animation: spLpPulse 1.6s infinite;
        }
        @keyframes spLpPulse {
          0%, 100% { opacity: 1; transform: scale(1); }
          50% { opacity: 0.45; transform: scale(1.3); }
        }
        .sp-lp-h1 {
          font-size: clamp(30px, 4.4vw, 48px);
          font-weight: 900;
          line-height: 1.08;
          letter-spacing: -0.03em;
          margin: 0 0 14px;
        }
        .sp-lp-grad {
          background: linear-gradient(90deg, var(--primary), #8b5cf6, var(--emerald));
          -webkit-background-clip: text;
          background-clip: text;
          color: transparent;
        }
        .sp-lp-sub {
          font-size: 15px;
          color: var(--muted);
          max-width: 520px;
          margin: 0 0 22px;
          line-height: 1.55;
        }
        .sp-lp-ctas { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 20px; }
        .sp-lp-trust {
          display: flex;
          flex-wrap: wrap;
          gap: 12px;
          font-size: 12px;
          color: var(--muted);
          font-weight: 600;
        }
        .sp-lp-trust b { color: var(--text); }
        .sp-lp-preview {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: 18px;
          box-shadow: 0 20px 50px rgba(15, 23, 42, 0.16);
          overflow: hidden;
        }
        html.dark-mode .sp-lp-preview {
          box-shadow: 0 24px 60px rgba(0, 0, 0, 0.42);
        }
        .sp-lp-preview-top {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 10px 14px;
          border-bottom: 1px solid var(--border);
          background: var(--surface-2);
          gap: 8px;
          flex-wrap: wrap;
        }
        .sp-lp-dots { display: flex; gap: 6px; }
        .sp-lp-dots i { width: 10px; height: 10px; border-radius: 50%; background: var(--border); display: block; }
        .sp-lp-ptabs { display: flex; gap: 4px; }
        .sp-lp-ptab {
          padding: 5px 10px;
          border-radius: 8px;
          font-size: 11px;
          font-weight: 700;
          border: 1px solid transparent;
          background: transparent;
          color: var(--muted);
          cursor: pointer;
        }
        .sp-lp-ptab.active {
          background: var(--primary-soft);
          color: var(--primary);
          border-color: color-mix(in srgb, var(--primary) 32%, transparent);
        }
        .sp-lp-preview-body { padding: 16px; min-height: 248px; }
        .sp-lp-mock-head {
          display: flex;
          justify-content: space-between;
          align-items: center;
          font-size: 11px;
          font-weight: 700;
          color: var(--muted);
          margin-bottom: 8px;
        }
        .sp-lp-timer {
          color: var(--amber);
          background: var(--amber-soft);
          padding: 2px 8px;
          border-radius: 6px;
          font-family: ui-monospace, monospace;
        }
        .sp-lp-opt {
          padding: 8px 11px;
          margin-bottom: 7px;
          border-radius: 10px;
          border: 1px solid var(--border);
          background: var(--surface-2);
          font-size: 12px;
          font-weight: 600;
        }
        .sp-lp-opt.sel {
          border-color: var(--emerald);
          background: var(--emerald-soft);
          color: var(--emerald);
        }
        .sp-lp-pal { display: flex; gap: 6px; margin-top: 12px; flex-wrap: wrap; align-items: center; }
        .sp-lp-pal span.sq {
          width: 24px;
          height: 24px;
          border-radius: 6px;
          font-size: 10px;
          font-weight: 800;
          display: inline-flex;
          align-items: center;
          justify-content: center;
        }
        .sp-lp-task {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          padding: 10px 12px;
          border-radius: 11px;
          border: 1px solid var(--border);
          background: var(--surface-2);
          margin-bottom: 8px;
          font-size: 12px;
        }
        .sp-lp-pill {
          font-size: 10px;
          font-weight: 800;
          padding: 2px 7px;
          border-radius: 999px;
          white-space: nowrap;
        }
        .sp-lp-heat { display: grid; grid-template-columns: repeat(14, 1fr); gap: 4px; margin-top: 8px; }
        .sp-lp-heat i { aspect-ratio: 1; border-radius: 3px; background: var(--surface-2); display: block; }
        .sp-lp-strip {
          padding: 20px 0 18px;
          border-top: 1px solid var(--border);
          border-bottom: 1px solid var(--border);
          background: var(--surface);
        }
        .sp-lp-strip-label {
          font-size: 11px;
          font-weight: 800;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          color: var(--muted);
          text-align: center;
          margin-bottom: 12px;
        }
        .sp-lp-exams { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
        .sp-lp-exam {
          padding: 6px 13px;
          border-radius: 999px;
          font-size: 12px;
          font-weight: 700;
          background: var(--surface-2);
          border: 1px solid var(--border);
        }
        .sp-lp-sec { padding: 54px 0; }
        .sp-lp-head { text-align: center; max-width: 640px; margin: 0 auto 30px; }
        .sp-lp-eye {
          font-size: 11.5px;
          font-weight: 800;
          text-transform: uppercase;
          letter-spacing: 0.08em;
          color: var(--primary);
          margin-bottom: 8px;
        }
        .sp-lp-head h2 { font-size: clamp(24px, 3vw, 34px); font-weight: 900; letter-spacing: -0.025em; margin: 0 0 10px; }
        .sp-lp-head p { font-size: 14px; color: var(--muted); margin: 0; }
        .sp-lp-grid3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }
        .sp-lp-card {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: 16px;
          padding: 20px;
          transition: border-color 0.2s, transform 0.2s;
        }
        .sp-lp-card:hover { border-color: color-mix(in srgb, var(--primary) 48%, transparent); transform: translateY(-2px); }
        .sp-lp-ficon {
          width: 40px;
          height: 40px;
          border-radius: 11px;
          display: flex;
          align-items: center;
          justify-content: center;
          margin-bottom: 12px;
        }
        .sp-lp-card h3 { font-size: 15px; font-weight: 800; margin: 0 0 6px; }
        .sp-lp-card p { font-size: 12.8px; color: var(--muted); margin: 0; line-height: 1.5; }
        .sp-lp-stepnum {
          width: 28px;
          height: 28px;
          border-radius: 8px;
          background: var(--primary-soft);
          color: var(--primary);
          font-weight: 900;
          font-size: 13px;
          display: flex;
          align-items: center;
          justify-content: center;
          margin-bottom: 10px;
        }
        .sp-lp-pgrid { display: grid; grid-template-columns: 1fr 1.12fr; gap: 18px; max-width: 820px; margin: 0 auto; }
        .sp-lp-pcard {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: 18px;
          padding: 24px;
          display: flex;
          flex-direction: column;
        }
        .sp-lp-pcard.pro {
          border-color: color-mix(in srgb, var(--primary) 55%, transparent);
          background: linear-gradient(180deg, var(--primary-soft), var(--surface) 48%);
          box-shadow: 0 18px 42px rgba(15, 23, 42, 0.14);
        }
        html.dark-mode .sp-lp-pcard.pro {
          box-shadow: 0 20px 50px rgba(0, 0, 0, 0.36);
        }
        .sp-lp-plist { list-style: none; padding: 0; margin: 14px 0 18px; display: grid; gap: 9px; font-size: 13px; flex: 1; }
        .sp-lp-plist li::before { content: "✓ "; color: var(--emerald); font-weight: 900; }
        .sp-lp-coupon { display: flex; gap: 6px; margin-bottom: 6px; }
        .sp-lp-coupon input {
          flex: 1;
          min-width: 0;
          padding: 8px 11px;
          border-radius: 9px;
          border: 1px solid var(--border);
          background: var(--surface-2);
          color: var(--text);
          font-size: 12px;
          font-weight: 700;
          text-transform: uppercase;
        }
        .sp-lp-faq { max-width: 720px; margin: 0 auto; display: grid; gap: 10px; }
        .sp-lp-faq-item {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: 14px;
          overflow: hidden;
        }
        .sp-lp-faq-q {
          width: 100%;
          text-align: left;
          padding: 15px 18px;
          background: transparent;
          border: none;
          color: var(--text);
          display: flex;
          justify-content: space-between;
          align-items: center;
          font-size: 13.8px;
          font-weight: 700;
          cursor: pointer;
        }
        .sp-lp-faq-a { padding: 0 18px 15px; font-size: 13px; color: var(--muted); line-height: 1.55; }
        .sp-lp-cta {
          background: linear-gradient(135deg, var(--primary-soft), color-mix(in srgb, var(--purple) 14%, var(--surface)));
          border: 1px solid var(--border);
          border-radius: 22px;
          padding: 36px 24px;
          text-align: center;
        }
        .sp-lp-foot {
          border-top: 1px solid var(--border);
          padding: 24px 0;
          font-size: 12px;
          color: var(--muted);
          margin-top: 24px;
        }
        .sp-lp-foot-in {
          display: flex;
          flex-wrap: wrap;
          justify-content: space-between;
          gap: 12px;
          align-items: center;
        }
        .sp-lp-flinks { display: flex; flex-wrap: wrap; gap: 14px; }
        .sp-lp-flinks a { color: inherit; text-decoration: none; }
        .sp-lp-flinks a:hover { color: var(--text); }
        @media (max-width: 860px) {
          .sp-lp-hero-grid, .sp-lp-grid3, .sp-lp-pgrid { grid-template-columns: 1fr; }
          .sp-lp-links { display: none; }
          .sp-lp-hero { padding: 34px 0 28px; }
        }
      `}</style>

      {/* NAVBAR */}
      <header className="sp-lp-nav">
        <div className="sp-lp-wrap sp-lp-nav-in">
          <Link href="/" className="sp-brand-link">
            <span className="sp-brand-badge">
              <span style={{ color: "#ffffff" }}>S</span>
              <span style={{ color: "#22c55e" }}>P</span>
            </span>
            <span className="sp-brand-word">
              <span className="sp-brand-study">Study</span>
              <span className="sp-brand-planner">Planner</span>
            </span>
          </Link>
          <nav className="sp-lp-links">
            <a href="#features">Features</a>
            <a href="#how">How It Works</a>
            <a href="#pricing">Pricing</a>
            <a href="#faq">FAQ</a>
          </nav>
          <div className="sp-lp-actions">
            <button type="button" className="sp-lp-icon-btn" onClick={toggleTheme} aria-label="Toggle theme" title="Toggle theme">
              {dark ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <button type="button" className="sp-lp-btn sp-lp-btn-ghost" onClick={() => openAuth("signin")}>
              Login
            </button>
            <button type="button" className="sp-lp-btn sp-lp-btn-em" onClick={() => openAuth("signup")}>
              Start Free
            </button>
          </div>
        </div>
      </header>

      {/* HERO */}
      <div className="sp-lp-hero">
        <div className="sp-lp-wrap sp-lp-hero-grid">
          <div>
            <div className="sp-lp-offer">
              <span className="sp-lp-dot" />
              <span>
                Launch Offer: Coupon <b>SP2026</b> — 1 Year All Exams for ₹99
              </span>
            </div>
            <h1 className="sp-lp-h1">
              Practice Real <span className="sp-lp-grad">CBT Mocks</span>, Plan Daily &amp; Master YouTube Courses
            </h1>
            <p className="sp-lp-sub">
              All-in-one SSC &amp; Railway exam workspace with EDIQUITY/TCS CBT interfaces, auto-rescheduling Study Planner, AI-powered YouTube lecture notes &amp; quizzes, and verified rank analytics.
            </p>
            <div className="sp-lp-ctas">
              <button
                type="button"
                className="sp-lp-btn sp-lp-btn-em"
                style={{ padding: "12px 22px", fontSize: 14 }}
                onClick={() => openAuth("signup")}
              >
                Start Free — 2 Demo Mocks / Series →
              </button>
              <a className="sp-lp-btn sp-lp-btn-ghost" style={{ padding: "12px 18px", fontSize: 14 }} href="#features">
                Explore Features
              </a>
            </div>
            <div className="sp-lp-trust">
              <span><b>EDIQUITY &amp; TCS</b> Interfaces</span>
              <span>•</span>
              <span><b>Bilingual</b> English / Hindi</span>
              <span>•</span>
              <span><b>First-Attempt</b> Fair Ranks</span>
            </div>
          </div>

          <div className="sp-lp-preview">
            <div className="sp-lp-preview-top">
              <div className="sp-lp-dots"><i /><i /><i /></div>
              <div className="sp-lp-ptabs">
                {(
                  [
                    ["mock", "CBT Mock"],
                    ["planner", "Planner"],
                    ["course", "YT Course"],
                  ] as Array<[HeroTab, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`sp-lp-ptab ${heroTab === key ? "active" : ""}`}
                    onClick={() => setHeroTab(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="sp-lp-preview-body">
              {heroTab === "mock" && (
                <div>
                  <div className="sp-lp-mock-head">
                    <span>SSC CGL Tier-1 · General Science</span>
                    <span className="sp-lp-timer">54:18</span>
                  </div>
                  <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 12 }}>
                    Q.6 The foundational understanding of the law of inertia was established by which physicist?
                  </div>
                  <div className="sp-lp-opt">A. Albert Einstein</div>
                  <div className="sp-lp-opt">B. Michael Faraday</div>
                  <div className="sp-lp-opt sel">C. Galileo Galilei ✓</div>
                  <div className="sp-lp-opt">D. Archimedes</div>
                  <div className="sp-lp-pal">
                    <span className="sq" style={{ background: "#10b981", color: "#fff" }}>1</span>
                    <span className="sq" style={{ background: "#10b981", color: "#fff" }}>2</span>
                    <span className="sq" style={{ background: "#ef4444", color: "#fff" }}>3</span>
                    <span className="sq" style={{ background: "#a855f7", color: "#fff" }}>4</span>
                    <span className="sq" style={{ background: "#10b981", color: "#fff" }}>5</span>
                    <span className="sq" style={{ background: "#10b981", color: "#fff" }}>6</span>
                    <span className="sq" style={{ background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--muted)" }}>7</span>
                    <span style={{ marginLeft: "auto", fontSize: 10.5, color: "var(--muted)", fontWeight: 700 }}>EDIQUITY / TCS</span>
                  </div>
                </div>
              )}
              {heroTab === "planner" && (
                <div>
                  <div className="sp-lp-mock-head">
                    <span>Mon, Dec 21 · Daily Study Plan</span>
                    <span className="sp-lp-pill" style={{ background: "var(--amber-soft)", color: "var(--amber)" }}>
                      🔥 12 Day Streak
                    </span>
                  </div>
                  <div className="sp-lp-task">
                    <div>
                      <b>CGL 2026 Full Mock #04</b>
                      <div style={{ fontSize: 10.5, color: "var(--muted)" }}>Score: 156.5 · Analysis ↗</div>
                    </div>
                    <span className="sp-lp-pill" style={{ background: "var(--emerald-soft)", color: "var(--emerald)" }}>Done</span>
                  </div>
                  <div className="sp-lp-task">
                    <div>
                      <b>Chemistry One-Shot (Parmar Sir)</b>
                      <div style={{ fontSize: 10.5, color: "var(--muted)" }}>Course Lecture · 1h 53m</div>
                    </div>
                    <span className="sp-lp-pill" style={{ background: "var(--primary-soft)", color: "var(--primary)" }}>Course</span>
                  </div>
                  <div className="sp-lp-task">
                    <div>
                      <b>Maths Sectional — Trigonometry</b>
                      <div style={{ fontSize: 10.5, color: "var(--muted)" }}>Picked via Mock Browser</div>
                    </div>
                    <span className="sp-lp-pill" style={{ background: "color-mix(in srgb, var(--purple) 14%, transparent)", color: "var(--purple)" }}>To Do</span>
                  </div>
                  <div style={{ fontSize: 10.5, color: "var(--muted)", fontWeight: 700, marginTop: 8 }}>Annual Consistency Heatmap</div>
                  <div className="sp-lp-heat">
                    {[0, 1, 2, 3, 2, 1, 0, 2, 3, 3, 2, 1, 3, 2, 1, 0, 2, 2, 3, 1, 3, 3, 2, 1, 0, 2, 3, 2].map((lvl, idx) => (
                      <i
                        key={idx}
                        style={{
                          background:
                            lvl === 0
                              ? "var(--surface-2)"
                              : lvl === 1
                                ? "rgba(16,185,129,0.28)"
                                : lvl === 2
                                  ? "rgba(16,185,129,0.58)"
                                  : "#10b981",
                        }}
                      />
                    ))}
                  </div>
                </div>
              )}
              {heroTab === "course" && (
                <div>
                  <div
                    style={{
                      display: "flex",
                      gap: 10,
                      alignItems: "center",
                      padding: 10,
                      borderRadius: 12,
                      background: "var(--surface-2)",
                      border: "1px solid var(--border)",
                      marginBottom: 8,
                    }}
                  >
                    <div
                      style={{
                        width: 48,
                        height: 32,
                        borderRadius: 8,
                        background: "linear-gradient(135deg,#2563eb,#10b981)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        color: "#fff",
                        fontWeight: 900,
                        fontSize: 12,
                        flexShrink: 0,
                      }}
                    >
                      ▶
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 12, fontWeight: 800, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        RRB NTPC Science — Chemistry One-Shot
                      </div>
                      <div style={{ fontSize: 10.5, color: "var(--muted)" }}>Notes · AI Tutor · Uncapped Quiz</div>
                    </div>
                  </div>
                  {[
                    ["01. Introduction & Syllabus", "00:00", false],
                    ["02. Atomic Structure", "12:45", true],
                    ["03. Periodic Table Trends", "34:10", false],
                    ["04. Acids, Bases & Salts PYQs", "58:22", false],
                  ].map(([title, ts, active]) => (
                    <div
                      key={String(title)}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        fontSize: 11.5,
                        padding: "7px 10px",
                        borderRadius: 8,
                        border: `1px solid ${active ? "var(--primary)" : "var(--border)"}`,
                        background: active ? "var(--primary-soft)" : "transparent",
                        marginBottom: 6,
                      }}
                    >
                      <span style={{ fontWeight: active ? 800 : 500 }}>
                        {title}
                        {active && (
                          <span className="sp-lp-pill" style={{ marginLeft: 6, background: "var(--emerald-soft)", color: "var(--emerald)" }}>
                            PLAYING
                          </span>
                        )}
                      </span>
                      <span style={{ fontFamily: "ui-monospace, monospace", fontSize: 10.5, fontWeight: 700, color: "var(--emerald)" }}>{ts}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* EXAMS STRIP */}
      <div className="sp-lp-strip">
        <div className="sp-lp-wrap">
          <div className="sp-lp-strip-label">Dedicated Preparation For</div>
          <div className="sp-lp-exams">
            {EXAMS.map((ex) => (
              <span key={ex} className="sp-lp-exam">{ex}</span>
            ))}
          </div>
        </div>
      </div>

      {/* FEATURES */}
      <section className="sp-lp-sec" id="features">
        <div className="sp-lp-wrap">
          <div className="sp-lp-head">
            <div className="sp-lp-eye">Everything You Need</div>
            <h2>Built Specifically For Serious Aspirants</h2>
            <p>Every tool connects together — schedule mocks &amp; playlists, attempt real CBT papers, save mistakes, and track real progress.</p>
          </div>
          <div className="sp-lp-grid3">
            <div className="sp-lp-card">
              <div className="sp-lp-ficon" style={{ background: "var(--primary-soft)", color: "var(--primary)" }}>
                <Monitor size={19} />
              </div>
              <h3>EDIQUITY &amp; TCS CBT Engine</h3>
              <p>Exact exam-hall layout with bilingual switch, font zoom, swipeable question palette, server-scored attempts, and fair first-attempt leaderboards.</p>
            </div>
            <div className="sp-lp-card">
              <div className="sp-lp-ficon" style={{ background: "var(--emerald-soft)", color: "var(--emerald)" }}>
                <CalendarDays size={19} />
              </div>
              <h3>Smart Study Planner</h3>
              <p>Auto-schedule full/sectional/chapter mocks or browse &amp; pick exact tests manually. Overdue tasks shift forward automatically with real daily streaks.</p>
            </div>
            <div className="sp-lp-card">
              <div className="sp-lp-ficon" style={{ background: "color-mix(in srgb, #0284c7 15%, transparent)", color: "#0ea5e9" }}>
                <PlaySquare size={19} />
              </div>
              <h3>YouTube Courses Workbench</h3>
              <p>Turn any playlist into a structured course with clickable subchapters, sequential AI lecture notes, streaming AI Tutor, and solved-question quizzes.</p>
            </div>
            <div className="sp-lp-card">
              <div className="sp-lp-ficon" style={{ background: "color-mix(in srgb, var(--purple) 14%, transparent)", color: "var(--purple)" }}>
                <BookOpen size={19} />
              </div>
              <h3>Vocab &amp; SpeedMath Drills</h3>
              <p>Master synonyms, idioms, OWS, and homonyms with cached offline-ready decks, plus rapid mental calculation practice built for exam speed.</p>
            </div>
            <div className="sp-lp-card">
              <div className="sp-lp-ficon" style={{ background: "var(--amber-soft)", color: "var(--amber)" }}>
                <Puzzle size={19} />
              </div>
              <h3>Custom Builder &amp; Mistakes</h3>
              <p>Bookmark tough questions into Saved Library, review auto-collected mistakes, and build custom timed practice sets anytime.</p>
            </div>
            <div className="sp-lp-card">
              <div className="sp-lp-ficon" style={{ background: "var(--rose-soft)", color: "var(--rose)" }}>
                <LineChart size={19} />
              </div>
              <h3>Live Rank &amp; Score Analysis</h3>
              <p>Every scheduled mock links directly to your real score and full analysis — accuracy, section timing, solutions, and topper comparison.</p>
            </div>
          </div>
        </div>
      </section>

      {/* HOW IT WORKS */}
      <section className="sp-lp-sec" id="how" style={{ paddingTop: 10 }}>
        <div className="sp-lp-wrap">
          <div className="sp-lp-head">
            <div className="sp-lp-eye">Simple Workflow</div>
            <h2>From Playlist To Exam-Ready In 3 Steps</h2>
          </div>
          <div className="sp-lp-grid3">
            <div className="sp-lp-card">
              <div className="sp-lp-stepnum">1</div>
              <h3>Choose Your Exam</h3>
              <p>Pick SSC CGL, CHSL, NTPC, Group D, ALP, or any supported exam and start with 2 free demo mocks per series.</p>
            </div>
            <div className="sp-lp-card">
              <div className="sp-lp-stepnum">2</div>
              <h3>Schedule Mocks &amp; Courses</h3>
              <p>Pick exact tests from the Mock Browser or paste a YouTube playlist URL with your target date to balance daily study load.</p>
            </div>
            <div className="sp-lp-card">
              <div className="sp-lp-stepnum">3</div>
              <h3>Track, Revise &amp; Improve</h3>
              <p>Scores sync straight into your Planner, mistakes are saved automatically, and AI generates sequential notes &amp; quizzes from lectures.</p>
            </div>
          </div>
        </div>
      </section>

      {/* PRICING */}
      <section className="sp-lp-sec" id="pricing">
        <div className="sp-lp-wrap">
          <div className="sp-lp-head">
            <div className="sp-lp-eye">Student-Friendly Pricing</div>
            <h2>One Pass. Every Exam. Full Year.</h2>
            <p>Start free with no card required. Upgrade via instant UPI with coupon <b>SP2026</b>.</p>
          </div>
          <div className="sp-lp-pgrid">
            <div className="sp-lp-pcard">
              <h3 style={{ fontSize: 17, fontWeight: 800, margin: 0 }}>Free Plan</h3>
              <div style={{ display: "flex", alignItems: "baseline", gap: 8, margin: "12px 0" }}>
                <span style={{ fontSize: 38, fontWeight: 900 }}>₹0</span>
                <span style={{ fontSize: 12.5, color: "var(--muted)", fontWeight: 600 }}>/ forever</span>
              </div>
              <ul className="sp-lp-plist">
                <li>2 free demo mocks on every paid series</li>
                <li>Full Study Planner &amp; Mock Browser</li>
                <li>YouTube Course player &amp; manual notes</li>
                <li>Vocab practice &amp; SpeedMath drills</li>
                <li>Saved questions &amp; Mistakes review</li>
              </ul>
              <button type="button" className="sp-lp-btn sp-lp-btn-ghost" onClick={() => openAuth("signup")}>
                Create Free Account
              </button>
            </div>

            <div className="sp-lp-pcard pro">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <h3 style={{ fontSize: 17, fontWeight: 800, margin: 0 }}>1-Year Complete Pass</h3>
                <span className="sp-lp-pill" style={{ background: "var(--primary-soft)", color: "var(--primary)" }}>
                  BEST VALUE
                </span>
              </div>
              <div style={{ display: "flex", alignItems: "baseline", gap: 8, margin: "12px 0" }}>
                <span style={{ fontSize: 38, fontWeight: 900 }}>{applied ? "₹99" : "₹149"}</span>
                <span style={{ fontSize: 16, color: "var(--muted)", textDecoration: "line-through" }}>₹299</span>
                <span style={{ fontSize: 12.5, color: "var(--muted)", fontWeight: 600 }}>/ 1 year · all exams</span>
              </div>
              <div className="sp-lp-coupon">
                <input
                  value={coupon}
                  onChange={(e) => setCoupon(e.target.value)}
                  placeholder="Enter coupon (SP2026)"
                />
                <button type="button" className="sp-lp-btn sp-lp-btn-ghost" style={{ padding: "8px 12px" }} onClick={applyCoupon}>
                  Apply
                </button>
              </div>
              <div style={{ fontSize: 11.5, fontWeight: 700, minHeight: 16, marginBottom: 10, color: couponErr ? "var(--amber)" : "var(--emerald)" }}>
                {couponMsg}
              </div>
              <ul className="sp-lp-plist">
                <li>Unlock all paid SSC, Railway &amp; Police mocks</li>
                <li>AI Tutor with live streaming &amp; screenshot doubts</li>
                <li>Complete sequential AI Lecture Notes</li>
                <li>Uncapped Teacher-Solved Video Quiz extractor</li>
                <li>Direct UPI checkout + verified receipt</li>
              </ul>
              <button type="button" className="sp-lp-btn sp-lp-btn-em" onClick={() => openAuth("signup")}>
                Unlock 1-Year Pass →
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className="sp-lp-sec" id="faq" style={{ paddingTop: 10 }}>
        <div className="sp-lp-wrap">
          <div className="sp-lp-head">
            <div className="sp-lp-eye">FAQ</div>
            <h2>Quick Answers</h2>
          </div>
          <div className="sp-lp-faq">
            {FAQS.map((item, i) => (
              <div key={item.q} className="sp-lp-faq-item">
                <button
                  type="button"
                  className="sp-lp-faq-q"
                  onClick={() => setOpenFaq(openFaq === i ? -1 : i)}
                >
                  <span>{item.q}</span>
                  <ChevronDown
                    size={16}
                    style={{
                      transform: openFaq === i ? "rotate(180deg)" : "none",
                      transition: "transform 0.2s",
                      color: "var(--muted)",
                    }}
                  />
                </button>
                {openFaq === i && <div className="sp-lp-faq-a">{item.a}</div>}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* FINAL CTA */}
      <section className="sp-lp-sec" style={{ paddingTop: 10 }}>
        <div className="sp-lp-wrap">
          <div className="sp-lp-cta">
            <h2 style={{ fontSize: "clamp(22px, 3vw, 30px)", fontWeight: 900, margin: "0 0 10px" }}>
              Ready To Study Smarter For Your Next Exam?
            </h2>
            <p style={{ fontSize: 14, color: "var(--muted)", margin: "0 0 18px" }}>
              Join free today — start your first mock test and build your personalized study plan in under a minute.
            </p>
            <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
              <button
                type="button"
                className="sp-lp-btn sp-lp-btn-em"
                style={{ padding: "12px 24px", fontSize: 14 }}
                onClick={() => openAuth("signup")}
              >
                Start Free Now →
              </button>
              <button
                type="button"
                className="sp-lp-btn sp-lp-btn-blue"
                style={{ padding: "12px 20px", fontSize: 14 }}
                onClick={() => openAuth("signin")}
              >
                Sign In
              </button>
            </div>
          </div>
        </div>
      </section>

      <footer className="sp-lp-foot">
        <div className="sp-lp-wrap sp-lp-foot-in">
          <span>© 2026 StudyPlanner · Built for SSC &amp; Railway Aspirants</span>
          <nav className="sp-lp-flinks">
            <Link href="/about-us">About</Link>
            <Link href="/contact-us">Contact</Link>
            <Link href="/privacy-policy">Privacy</Link>
            <Link href="/refund-policy">Refund</Link>
            <Link href="/terms-conditions">Terms</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
