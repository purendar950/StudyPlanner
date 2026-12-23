import { ImageResponse } from "next/og";

export const alt = "StudyPlanner — every mock tells you exactly what to fix";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpengraphImage() {
  const pill = (t: string) => (
    <div
      style={{
        display: "flex",
        padding: "10px 22px",
        borderRadius: 999,
        border: "2px solid rgba(255,255,255,0.22)",
        background: "rgba(255,255,255,0.08)",
        fontSize: 26,
        color: "#e0e7ff",
      }}
    >
      {t}
    </div>
  );
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "64px 72px",
          color: "#fff",
          backgroundColor: "#0a0f1e",
          backgroundImage: "linear-gradient(135deg, #1e2a78 0%, #0a0f1e 50%, #4a1259 100%)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          <div
            style={{
              display: "flex",
              width: 64,
              height: 64,
              borderRadius: 16,
              alignItems: "center",
              justifyContent: "center",
              background: "#3b5bfd",
              fontSize: 32,
              fontWeight: 800,
            }}
          >
            <span>S</span>
            <span style={{ color: "#22c55e" }}>P</span>
          </div>
          <div style={{ display: "flex", fontSize: 36, fontWeight: 800 }}>StudyPlanner</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div style={{ display: "flex", flexDirection: "column", fontSize: 74, fontWeight: 900, lineHeight: 1.05, letterSpacing: -2 }}>
            <span>Every mock tells you</span>
            <span style={{ color: "#c4b5fd" }}>exactly what to fix.</span>
          </div>
          <div style={{ display: "flex", fontSize: 30, color: "#c7d2fe" }}>
            Real CBT mocks · AI Test Diagnosis · 7-day recovery plan
          </div>
        </div>
        <div style={{ display: "flex", gap: 14 }}>
          {pill("SSC")}
          {pill("Railway")}
          {pill("UP Police Computer Operator")}
          {pill("English / Hindi")}
        </div>
      </div>
    ),
    size
  );
}
