import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export function LegalPageShell({
  title,
  updated,
  children,
}: {
  title: string;
  updated?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="sp-container" style={{ maxWidth: 820 }}>
      <div style={{ marginBottom: 14 }}>
        <Link href="/" className="sp-btn" style={{ padding: "6px 12px", fontSize: 13 }}>
          <ArrowLeft size={14} /> Back to Home
        </Link>
      </div>
      <article className="sp-card" style={{ display: "grid", gap: 14, lineHeight: 1.68, fontSize: 14.5 }}>
        <header style={{ borderBottom: "1px solid var(--border)", paddingBottom: 12 }}>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>{title}</h1>
          {updated && (
            <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 4 }}>
              Last updated: {updated}
            </div>
          )}
        </header>
        {children}
      </article>
    </div>
  );
}
