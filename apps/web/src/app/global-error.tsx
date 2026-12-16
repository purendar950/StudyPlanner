"use client";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en" className="dark-mode">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          padding: 20,
          background: "#0a0f1e",
          color: "#f8fafc",
          fontFamily: "system-ui, -apple-system, sans-serif",
        }}
      >
        <div
          style={{
            maxWidth: 460,
            width: "100%",
            background: "#111827",
            border: "1px solid rgba(148,163,184,0.22)",
            borderRadius: 16,
            padding: 24,
            display: "grid",
            gap: 12,
          }}
        >
          <h2 style={{ margin: 0, fontSize: 20 }}>Something went wrong</h2>
          <p style={{ margin: 0, fontSize: 13.5, color: "#94a3b8", lineHeight: 1.5 }}>
            {error?.message || "An unexpected error occurred while rendering StudyPlanner."}
          </p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 4 }}>
            <button
              type="button"
              onClick={() => reset()}
              style={{
                padding: "9px 16px",
                borderRadius: 10,
                border: 0,
                background: "#2563eb",
                color: "#fff",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Try Again
            </button>
            <button
              type="button"
              onClick={() => {
                window.location.href = "/";
              }}
              style={{
                padding: "9px 16px",
                borderRadius: 10,
                border: "1px solid rgba(148,163,184,0.3)",
                background: "transparent",
                color: "#e2e8f0",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Back to Home
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
