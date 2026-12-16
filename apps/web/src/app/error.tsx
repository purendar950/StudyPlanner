"use client";

import Link from "next/link";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="sp-container" style={{ maxWidth: 540, paddingTop: 48, paddingBottom: 48 }}>
      <div className="sp-card" style={{ display: "grid", gap: 12 }}>
        <h2 style={{ margin: 0 }}>Something went wrong</h2>
        <p style={{ margin: 0, fontSize: 13.5, color: "var(--muted)", lineHeight: 1.5 }}>
          {error?.message || "A rendering error occurred on this page. Your saved progress and account data remain safe."}
        </p>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button type="button" className="sp-btn sp-btn-primary" onClick={() => reset()}>
            Try Again
          </button>
          <Link href="/" className="sp-btn">
            Go to Home
          </Link>
        </div>
      </div>
    </div>
  );
}
