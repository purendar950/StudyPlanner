"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, BookOpen, CheckCircle2, Sparkles, Trophy } from "lucide-react";
import { apiJson } from "@/lib/api";

interface HomeConfig {
  stats: Array<{ id: string; label: string; value: number; suffix: string }>;
  recommendations: Array<{ id: string; title: string; subtitle: string; url: string }>;
  whatsNew: Array<{ id: string; title: string; date: string; url: string }>;
}

export default function HomePage() {
  const [cfg, setCfg] = useState<HomeConfig | null>(null);

  useEffect(() => {
    apiJson<HomeConfig>("/catalog/home").then(setCfg).catch(() => {});
  }, []);

  return (
    <div className="sp-container" style={{ display: "grid", gap: 20 }}>
      <section
        className="sp-card"
        style={{
          background: "linear-gradient(135deg, var(--primary) 0%, #6366f1 100%)",
          color: "#fff",
          border: 0,
          padding: "28px 24px",
        }}
      >
        <div style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, opacity: 0.9 }}>
          <Sparkles size={14} /> STUDYPLANNER CBT PLATFORM
        </div>
        <h1 style={{ margin: "8px 0 8px", fontSize: 28, lineHeight: 1.2 }}>
          Practice Smart. Track Ranks. Master Every Exam.
        </h1>
        <p style={{ margin: "0 0 18px", maxWidth: 640, opacity: 0.92, fontSize: 15, lineHeight: 1.5 }}>
          Dual-interface CBT engine (EDIQUITY &amp; TCS), Backblaze B2 Question Bank v4 delivery, instant bilingual solutions, and cross-device rank sync.
        </p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          <Link href="/exams?b=ssc" className="sp-btn" style={{ background: "#fff", color: "#0f172a", border: 0 }}>
            <BookOpen size={16} /> Explore Exams <ArrowRight size={15} />
          </Link>
          <Link
            href="/exams/mocks?exam=cgl&b=ssc"
            className="sp-btn"
            style={{ background: "rgba(255,255,255,0.16)", color: "#fff", borderColor: "rgba(255,255,255,0.35)" }}
          >
            <Trophy size={16} /> Try Demo CGL Mock
          </Link>
        </div>
      </section>

      {cfg?.stats && (
        <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
          {cfg.stats.map((s) => (
            <div key={s.id} className="sp-card">
              <div style={{ fontSize: 24, fontWeight: 800, color: "var(--primary)" }}>
                {s.value.toLocaleString()}
                {s.suffix}
              </div>
              <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 4 }}>{s.label}</div>
            </div>
          ))}
        </section>
      )}

      <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 16 }}>
        <div className="sp-card">
          <h2 style={{ margin: "0 0 12px", fontSize: 17 }}>Recommended Exams</h2>
          <div style={{ display: "grid", gap: 10 }}>
            {(cfg?.recommendations || []).map((rec) => (
              <Link
                key={rec.id}
                href={rec.url}
                className="sp-card"
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: 14, background: "var(--surface-2)" }}
              >
                <div>
                  <div style={{ fontWeight: 700 }}>{rec.title}</div>
                  <div style={{ fontSize: 12, color: "var(--muted)" }}>{rec.subtitle}</div>
                </div>
                <ArrowRight size={16} color="var(--primary)" />
              </Link>
            ))}
          </div>
        </div>

        <div className="sp-card">
          <h2 style={{ margin: "0 0 12px", fontSize: 17 }}>What&apos;s New</h2>
          <div style={{ display: "grid", gap: 10 }}>
            {(cfg?.whatsNew || []).map((item) => (
              <Link
                key={item.id}
                href={item.url}
                style={{
                  display: "flex",
                  gap: 10,
                  alignItems: "flex-start",
                  padding: 12,
                  borderRadius: 12,
                  background: "var(--surface-2)",
                  border: "1px solid var(--border)",
                }}
              >
                <CheckCircle2 size={16} color="var(--emerald)" style={{ marginTop: 2, flexShrink: 0 }} />
                <div>
                  <div style={{ fontWeight: 600, fontSize: 14 }}>{item.title}</div>
                  <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>{item.date}</div>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
