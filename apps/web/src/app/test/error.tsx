"use client";

import Link from "next/link";

export default function TestEngineError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="sp-container" style={{ maxWidth: 560, paddingTop: 48, paddingBottom: 48 }}>
      <div className="sp-card" style={{ display: "grid", gap: 12 }}>
        <h2 style={{ margin: 0, color: "var(--rose)" }}>CBT Engine Interrupted</h2>
        <p style={{ margin: 0, fontSize: 13.5, color: "var(--muted)", lineHeight: 1.55 }}>
          An unexpected error occurred in the test view. Your answered options and question timers are preserved locally in your browser.
        </p>
        {error?.message ? (
          <div
            style={{
              padding: "8px 10px",
              borderRadius: 8,
              background: "var(--surface-2)",
              fontSize: 12,
              color: "var(--muted)",
              wordBreak: "break-word",
            }}
          >
            {error.message}
          </div>
        ) : null}
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button type="button" className="sp-btn sp-btn-primary" onClick={() => reset()}>
            Resume Test View
          </button>
          <Link href="/attempts" className="sp-btn">
            Go to My Attempts
          </Link>
          <Link href="/" className="sp-btn">
            Home
          </Link>
        </div>
      </div>
    </div>
  );
}
