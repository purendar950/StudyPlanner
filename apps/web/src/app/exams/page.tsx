"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { apiJson } from "@/lib/api";

interface BoardItem {
  id: string;
  title: string;
  subtitle: string;
  badge?: string;
  comingSoon?: boolean;
}

interface BoardResponse {
  board: string;
  title: string;
  items: BoardItem[];
}

function ExamsContent() {
  const sp = useSearchParams();
  const board = sp.get("b") || "ssc";
  const [data, setData] = useState<BoardResponse | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    setErr("");
    apiJson<BoardResponse>(`/catalog/board/${encodeURIComponent(board)}`)
      .then(setData)
      .catch((e) => setErr(e.message || "Failed to load board"));
  }, [board]);

  return (
    <div className="sp-container">
      <h1 style={{ margin: "0 0 6px", fontSize: 24 }}>{data?.title || "Exams"}</h1>
      <p style={{ margin: "0 0 18px", fontSize: 14, color: "var(--muted)" }}>
        Catalog loaded from Backblaze B2 via FastAPI TTL cache.
      </p>

      {err && <div className="sp-card" style={{ color: "var(--rose)" }}>{err}</div>}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 14 }}>
        {(data?.items || []).map((item) => (
          <Link
            key={item.id}
            href={item.comingSoon ? "#" : `/exams/mocks?exam=${encodeURIComponent(item.id)}&b=${encodeURIComponent(board)}`}
            className="sp-card"
            style={{
              opacity: item.comingSoon ? 0.65 : 1,
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontWeight: 800, fontSize: 16 }}>{item.title}</span>
                {item.badge && <span className="sp-badge sp-badge-new">{item.badge}</span>}
              </div>
              <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 4 }}>{item.subtitle}</div>
            </div>
            {!item.comingSoon && <ArrowRight size={17} color="var(--primary)" />}
          </Link>
        ))}
      </div>
    </div>
  );
}

export default function ExamsPage() {
  return (
    <Suspense fallback={<div className="sp-container">Loading exams...</div>}>
      <ExamsContent />
    </Suspense>
  );
}
