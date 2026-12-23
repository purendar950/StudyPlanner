"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Brain,
  CalendarCheck,
  Check,
  ChevronDown,
  Languages,
  LineChart,
  Monitor,
  Moon,
  PlaySquare,
  Repeat,
  Sparkles,
  Sun,
  Target,
  Timer,
  Zap,
} from "lucide-react";
import { subscribeThemeChange, toggleThemePreference } from "@/lib/theme";
import { FALLBACK_EXAM_GROUPS, type LandingExamGroup } from "@/lib/landing";
import "./landing.css";

const FAQS: Array<{ q: string; a: string }> = [
  {
    q: "Can I use StudyPlanner for free?",
    a: "Yes. Create a free account to get 2 demo mocks on every paid series, the full Study Planner and Mock Browser, the YouTube course player, Vocab and SpeedMath drills, and your saved questions and mistakes.",
  },
  {
    q: "What does the AI Test Diagnosis show me?",
    a: "After a mock it breaks down where your marks went (right, wrong, negative, not attempted), ranks weak topics by marks at stake, tells you whether you skipped a topic or got it wrong, groups mistakes by the concept behind them, and builds a 7-day recovery plan plus an attempt strategy for your next mock.",
  },
  {
    q: "Do I need my own AI API key?",
    a: "No. Built-in free AI works without a key. If you prefer, you can add your own provider key (for example a free Gemini key) in AI settings.",
  },
  {
    q: "Are the mocks like the real exam?",
    a: "Yes. You can switch between EDIQUITY and TCS CBT interfaces with English/Hindi, real exam timers, a question palette with filters and server-verified scoring.",
  },
  {
    q: "How does the ₹99 offer work?",
    a: "Sign in, open My Passes and apply coupon SP2026. The 1-Year Complete Pass drops from ₹149 to ₹99. Pay via UPI and, once verified, all paid exams and AI tools unlock for 365 days.",
  },
];

function openAuth(mode: "signin" | "signup") {
  window.dispatchEvent(new CustomEvent("spOpenAuth", { detail: { stage: "welcome", mode } }));
}

/** Adds `.lp-in` to `.lp-reveal` elements as they enter the viewport. */
function useReveal(root: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const items = Array.from(el.querySelectorAll<HTMLElement>(".lp-reveal"));
    if (typeof IntersectionObserver === "undefined") {
      items.forEach((i) => i.classList.add("lp-in"));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add("lp-in");
            io.unobserve(e.target);
          }
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 }
    );
    items.forEach((i) => io.observe(i));
    return () => io.disconnect();
  }, [root]);
}

/* ---------- Hero product preview (sample data, mirrors the real AI diagnosis) ---------- */

function HeroPreview() {
  const score = 74.5;
  const total = 200;
  const r = 52;
  const c = 2 * Math.PI * r;
  return (
    <div className="lp-preview" aria-label="Sample AI Test Diagnosis report">
      <div className="lp-preview-card">
        <div className="lp-preview-head">
          <span className="lp-preview-icon"><Sparkles size={15} /></span>
          <div>
            <b>AI Test Diagnosis</b>
            <small>UP Police Computer Operator · Mock 3</small>
          </div>
          <span className="lp-sample">Sample</span>
        </div>

        <div className="lp-verdict">
          <svg viewBox="0 0 120 120" className="lp-ring" aria-hidden="true">
            <circle cx="60" cy="60" r={r} className="lp-ring-bg" />
            <circle
              cx="60"
              cy="60"
              r={r}
              className="lp-ring-val"
              style={{ strokeDasharray: c, ["--off" as string]: c * (1 - score / total), ["--c-full" as string]: c }}
            />
          </svg>
          <div className="lp-ring-num">
            <b>{score}</b>
            <small>of {total}</small>
          </div>
          <div className="lp-verdict-side">
            <div className="lp-target">
              Target <b>120</b> · need <b className="lp-bad">+45.5</b>
            </div>
            <div className="lp-split" aria-hidden="true">
              <i style={{ flex: 37, background: "var(--lp-good)" }} />
              <i style={{ flex: 11, background: "var(--lp-bad)" }} />
              <i style={{ flex: 3, background: "var(--lp-violet)" }} />
              <i style={{ flex: 49, background: "var(--lp-warn)" }} />
            </div>
            <div className="lp-split-legend">
              <span><i style={{ background: "var(--lp-good)" }} />Scored</span>
              <span><i style={{ background: "var(--lp-bad)" }} />Wrong</span>
              <span><i style={{ background: "var(--lp-warn)" }} />Skipped</span>
            </div>
          </div>
        </div>

        <div className="lp-weak">
          <div className="lp-mini-title">Fix these first</div>
          {[
            ["Blood Relations", "Not attempted", "warn", "+16.5"],
            ["Coding-Decoding", "Attempted-wrong", "bad", "+16.5"],
            ["Networking", "Slow", "info", "+8"],
          ].map(([t, tag, tone, m], i) => (
            <div className="lp-weak-row" key={t} style={{ ["--i" as string]: i }}>
              <span className="lp-rank">{i + 1}</span>
              <span className="lp-weak-name">{t}</span>
              <span className={`lp-tag lp-tag-${tone}`}>{tag}</span>
              <span className="lp-gain">{m}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="lp-float lp-float-plan" aria-hidden="true">
        <span className="lp-day">DAY<b>1</b></span>
        <div>
          <b>Fix the biggest leak</b>
          <small>Blood Relations · 1h 25m</small>
        </div>
      </div>
      <div className="lp-float lp-float-cbt" aria-hidden="true">
        <Timer size={14} />
        <span>TCS CBT · <b>54:18</b></span>
        <span className="lp-lang">EN | हिं</span>
      </div>
    </div>
  );
}

/* ---------- Page ---------- */

export function LandingPage({ examGroups }: { examGroups?: LandingExamGroup[] }) {
  const [dark, setDark] = useState(true);
  const rootRef = useRef<HTMLDivElement>(null);
  useReveal(rootRef);

  useEffect(() => subscribeThemeChange(setDark), []);
  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark-mode"));
  }, []);

  const groups = examGroups && examGroups.length ? examGroups : FALLBACK_EXAM_GROUPS;
  const allExams = groups.flatMap((g) => g.exams);
  const toggleTheme = () => toggleThemePreference({ syncReact: (next) => setDark(next) });

  return (
    <div className="lp" ref={rootRef}>
      <a href="#main" className="lp-skip">Skip to content</a>

      {/* NAV */}
      <header className="lp-nav">
        <div className="lp-wrap lp-nav-in">
          <Link href="/" className="sp-brand-link lp-brand" aria-label="StudyPlanner home">
            <span className="sp-brand-badge">
              <span style={{ color: "#ffffff" }}>S</span>
              <span style={{ color: "#22c55e" }}>P</span>
            </span>
            <span className="sp-brand-word">
              <span className="sp-brand-study">Study</span>
              <span className="sp-brand-planner">Planner</span>
            </span>
          </Link>
          <nav className="lp-links" aria-label="Sections">
            <a href="#how">How it works</a>
            <a href="#features">Features</a>
            <a href="#exams">Exams</a>
            <a href="#pricing">Pricing</a>
            <a href="#faq">FAQ</a>
          </nav>
          <div className="lp-actions">
            <button type="button" className="lp-icon-btn" onClick={toggleTheme} aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}>
              {dark ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <button type="button" className="lp-btn lp-btn-ghost lp-btn-sm" onClick={() => openAuth("signin")}>
              Login
            </button>
            <button type="button" className="lp-btn lp-btn-primary lp-btn-sm" onClick={() => openAuth("signup")}>
              Start free
            </button>
          </div>
        </div>
      </header>

      <main id="main">
        {/* HERO */}
        <section className="lp-hero">
          <div className="lp-hero-glow" aria-hidden="true" />
          <div className="lp-wrap lp-hero-grid">
            <div className="lp-hero-copy">
              <button type="button" className="lp-offer" onClick={() => openAuth("signup")}>
                <span className="lp-offer-dot" />
                <span>
                  Coupon <b>SP2026</b> · 1-year all-exam pass for <b>₹99</b>
                </span>
                <ArrowRight size={13} />
              </button>
              <h1 className="lp-h1">
                Every mock tells you <span className="lp-grad">exactly what to fix.</span>
              </h1>
              <p className="lp-sub">
                Attempt real CBT mocks for SSC, Railway &amp; Police exams. AI Test Diagnosis finds your weak topics and missing
                concepts, then turns them into a 7-day plan, so each mock moves you closer to selection.
              </p>
              <div className="lp-ctas">
                <button type="button" className="lp-btn lp-btn-primary lp-btn-lg" onClick={() => openAuth("signup")}>
                  Start free <ArrowRight size={17} />
                </button>
                <a className="lp-btn lp-btn-ghost lp-btn-lg" href="#how">
                  See how it works
                </a>
              </div>
              <ul className="lp-trust" aria-label="Highlights">
                <li><Monitor size={14} /> EDIQUITY &amp; TCS interface</li>
                <li><Languages size={14} /> English / हिंदी</li>
                <li><Sparkles size={14} /> Free built-in AI</li>
              </ul>
            </div>
            <HeroPreview />
          </div>
        </section>

        {/* EXAM MARQUEE */}
        <div className="lp-marquee" aria-label="Exams covered">
          <div className="lp-marquee-track">
            {[0, 1].map((dup) => (
              <div className="lp-marquee-row" key={dup} aria-hidden={dup === 1}>
                {allExams.map((ex) => (
                  <span key={`${dup}-${ex}`} className="lp-chip">{ex}</span>
                ))}
              </div>
            ))}
          </div>
        </div>

        {/* HOW IT WORKS: the improvement loop */}
        <section className="lp-sec" id="how">
          <div className="lp-wrap">
            <div className="lp-head lp-reveal">
              <div className="lp-eye">The improvement loop</div>
              <h2>Mock → Diagnose → Fix → Repeat</h2>
              <p>Most aspirants just take mock after mock. StudyPlanner closes the loop so every attempt shows you what to study next.</p>
            </div>
            <ol className="lp-steps">
              {[
                [Monitor, "Attempt a real CBT mock", "Full, sectional or chapter-wise tests in the EDIQUITY or TCS interface, with timer, palette and English/Hindi switch."],
                [Brain, "Get your AI diagnosis", "See where your marks went, your weak topics ranked by marks at stake, and the concepts you keep missing."],
                [CalendarCheck, "Follow a 7-day plan", "A day-by-day recovery plan and next-mock attempt strategy, scheduled straight into your Study Planner."],
                [Repeat, "Re-test & track progress", "Your next diagnosis compares scores and flags topics that are weak mock after mock."],
              ].map(([Icon, t, d], i) => {
                const I = Icon as typeof Monitor;
                return (
                  <li className="lp-step lp-reveal" key={String(t)} style={{ ["--d" as string]: `${i * 90}ms` }}>
                    <span className="lp-step-n">{i + 1}</span>
                    <span className="lp-step-ic"><I size={20} /></span>
                    <h3>{String(t)}</h3>
                    <p>{String(d)}</p>
                  </li>
                );
              })}
            </ol>
          </div>
        </section>

        {/* FEATURES BENTO */}
        <section className="lp-sec lp-sec-alt" id="features">
          <div className="lp-wrap">
            <div className="lp-head lp-reveal">
              <div className="lp-eye">Everything in one place</div>
              <h2>Built for serious government-exam aspirants</h2>
              <p>Practice, analysis, planning and revision, connected so nothing falls through the cracks.</p>
            </div>

            <div className="lp-bento">
              <article className="lp-card lp-card-xl lp-reveal">
                <div className="lp-card-ic" style={{ ["--c" as string]: "var(--lp-violet)" }}><Brain size={20} /></div>
                <h3>AI Test Diagnosis</h3>
                <p>Turns a 100-question mock into a short to-do list: what to learn, what to fix and where you need speed.</p>
                <ul className="lp-checks">
                  <li><Check size={15} /> Marks lost to wrong answers, negatives and skips</li>
                  <li><Check size={15} /> Weak topics tagged <em>Not attempted</em>, <em>Attempted-wrong</em> or <em>Slow</em></li>
                  <li><Check size={15} /> Mistakes grouped by concept with a one-line rule to remember</li>
                  <li><Check size={15} /> 7-day plan, next-mock strategy and an AI coach (Hindi too)</li>
                </ul>
                <div className="lp-mini-topics" aria-hidden="true">
                  {[
                    ["General Awareness", 0, "Not attempted"],
                    ["Reasoning", 12, "50% acc"],
                    ["Computer", 72, "81% acc"],
                  ].map(([t, w, s]) => (
                    <div key={String(t)} className="lp-mt">
                      <div><b>{String(t)}</b><span>{String(s)}</span></div>
                      <div className="lp-mt-bar"><i style={{ ["--w" as string]: `${w}%` }} /></div>
                    </div>
                  ))}
                </div>
              </article>

              <article className="lp-card lp-card-tall lp-reveal">
                <div className="lp-card-ic" style={{ ["--c" as string]: "var(--primary)" }}><Monitor size={20} /></div>
                <h3>Real CBT exam engine</h3>
                <p>The exam-hall layout you will actually face: EDIQUITY or TCS mode, bilingual questions, font zoom, palette filters, server-verified scoring and fair first-attempt ranks.</p>
                <div className="lp-palette" aria-hidden="true">
                  {["a", "a", "w", "m", "a", "a", "n", "a", "w", "a", "n", "m", "a", "a", "n"].map((s, i) => (
                    <span key={i} className={`lp-pq lp-pq-${s}`}>{i + 1}</span>
                  ))}
                </div>
              </article>

              <article className="lp-card lp-reveal">
                <div className="lp-card-ic" style={{ ["--c" as string]: "var(--lp-good)" }}><CalendarCheck size={20} /></div>
                <h3>Smart Study Planner</h3>
                <p>Schedule full, sectional or chapter mocks. Overdue tasks move forward automatically, and your streak and consistency heatmap keep you honest.</p>
                <div className="lp-heat" aria-hidden="true">
                  {[0, 1, 2, 3, 2, 1, 0, 2, 3, 3, 2, 1, 3, 2, 1, 0, 2, 2, 3, 1, 3].map((l, i) => (
                    <i key={i} data-l={l} />
                  ))}
                </div>
              </article>

              <article className="lp-card lp-reveal">
                <div className="lp-card-ic" style={{ ["--c" as string]: "#0ea5e9" }}><PlaySquare size={20} /></div>
                <h3>YouTube course workbench</h3>
                <p>Turn any playlist into a structured course with chapters, AI lecture notes, a streaming AI Tutor and quizzes on solved questions.</p>
              </article>

              <article className="lp-card lp-reveal">
                <div className="lp-card-ic" style={{ ["--c" as string]: "var(--lp-warn)" }}><Target size={20} /></div>
                <h3>Mistakes, saved &amp; custom tests</h3>
                <p>Mistakes are collected automatically, tough questions go into your Saved library, and you can build custom timed practice sets.</p>
              </article>

              <article className="lp-card lp-reveal">
                <div className="lp-card-ic" style={{ ["--c" as string]: "var(--lp-bad)" }}><Zap size={20} /></div>
                <h3>Vocab &amp; SpeedMath drills</h3>
                <p>Synonyms, idioms, one-word substitutions and homonyms, plus rapid mental-calculation practice built for exam speed.</p>
              </article>

              <article className="lp-card lp-reveal">
                <div className="lp-card-ic" style={{ ["--c" as string]: "#14b8a6" }}><LineChart size={20} /></div>
                <h3>Rank &amp; score analysis</h3>
                <p>Every attempt links to full analysis: accuracy, section timing, solutions and comparison with toppers.</p>
              </article>
            </div>
          </div>
        </section>

        {/* EXAMS */}
        <section className="lp-sec" id="exams">
          <div className="lp-wrap">
            <div className="lp-head lp-reveal">
              <div className="lp-eye">Exam coverage</div>
              <h2>Mock series for {allExams.length} exams</h2>
              <p>Each series includes free demo mocks, so you can try the interface before you unlock anything.</p>
            </div>
            <div className="lp-exam-groups">
              {groups.map((g, i) => (
                <div className="lp-exam-group lp-reveal" key={g.boardId} style={{ ["--d" as string]: `${i * 80}ms` }}>
                  <h3>{g.board}</h3>
                  <div className="lp-exam-chips">
                    {g.exams.map((e) => (
                      <span key={e} className="lp-chip">{e}</span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* PRICING */}
        <section className="lp-sec lp-sec-alt" id="pricing">
          <div className="lp-wrap">
            <div className="lp-head lp-reveal">
              <div className="lp-eye">Student-friendly pricing</div>
              <h2>One pass. Every exam. Full year.</h2>
              <p>Start free, no card needed. Upgrade any time via UPI.</p>
            </div>
            <div className="lp-pricing">
              <div className="lp-plan lp-reveal">
                <h3>Free</h3>
                <div className="lp-price"><b>₹0</b><span>forever</span></div>
                <ul className="lp-checks">
                  <li><Check size={15} /> 2 free demo mocks on every paid series</li>
                  <li><Check size={15} /> Full Study Planner &amp; Mock Browser</li>
                  <li><Check size={15} /> YouTube course player &amp; manual notes</li>
                  <li><Check size={15} /> Vocab &amp; SpeedMath drills</li>
                  <li><Check size={15} /> Saved questions &amp; mistakes review</li>
                </ul>
                <button type="button" className="lp-btn lp-btn-ghost lp-btn-block" onClick={() => openAuth("signup")}>
                  Create free account
                </button>
              </div>
              <div className="lp-plan lp-plan-pro lp-reveal" style={{ ["--d" as string]: "90ms" }}>
                <div className="lp-plan-top">
                  <h3>1-Year Complete Pass</h3>
                  <span className="lp-best">Best value</span>
                </div>
                <div className="lp-price">
                  <b>₹99</b>
                  <s>₹149</s>
                  <span>/ year · all exams</span>
                </div>
                <div className="lp-coupon"><Sparkles size={13} /> With coupon <b>SP2026</b> · regular price ₹149</div>
                <ul className="lp-checks">
                  <li><Check size={15} /> All paid SSC, Railway &amp; Police mocks</li>
                  <li><Check size={15} /> AI Tutor with streaming answers &amp; screenshot doubts</li>
                  <li><Check size={15} /> Complete sequential AI lecture notes</li>
                  <li><Check size={15} /> Uncapped teacher-solved video quiz extractor</li>
                  <li><Check size={15} /> Direct UPI checkout + verified receipt</li>
                </ul>
                <button type="button" className="lp-btn lp-btn-primary lp-btn-block" onClick={() => openAuth("signup")}>
                  Unlock for ₹99 <ArrowRight size={16} />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section className="lp-sec" id="faq">
          <div className="lp-wrap lp-faq-wrap">
            <div className="lp-head lp-reveal">
              <div className="lp-eye">FAQ</div>
              <h2>Quick answers</h2>
            </div>
            <div className="lp-faq">
              {FAQS.map((f, i) => (
                <details key={f.q} className="lp-faq-item" open={i === 0}>
                  <summary>
                    <span>{f.q}</span>
                    <ChevronDown size={17} aria-hidden="true" />
                  </summary>
                  <p>{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* FINAL CTA */}
        <section className="lp-sec lp-sec-cta">
          <div className="lp-wrap">
            <div className="lp-cta lp-reveal">
              <BookOpen size={26} aria-hidden="true" className="lp-cta-ic" />
              <h2>Your next mock could be your most useful one.</h2>
              <p>Create a free account, attempt a demo mock and get your first AI diagnosis today.</p>
              <div className="lp-ctas lp-ctas-center">
                <button type="button" className="lp-btn lp-btn-light lp-btn-lg" onClick={() => openAuth("signup")}>
                  Start free <ArrowRight size={17} />
                </button>
                <button type="button" className="lp-btn lp-btn-outline-light lp-btn-lg" onClick={() => openAuth("signin")}>
                  I already have an account
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-foot">
        <div className="lp-wrap lp-foot-in">
          <div>
            <b>StudyPlanner</b>
            <span>Mock tests, AI diagnosis &amp; study plans for SSC, Railway &amp; Police exams.</span>
          </div>
          <nav className="lp-foot-links" aria-label="Legal and company">
            <Link href="/about-us">About</Link>
            <Link href="/contact-us">Contact</Link>
            <Link href="/privacy-policy">Privacy</Link>
            <Link href="/refund-policy">Refund</Link>
            <Link href="/terms-conditions">Terms</Link>
          </nav>
          <small>© {new Date().getFullYear()} StudyPlanner</small>
        </div>
      </footer>
    </div>
  );
}
