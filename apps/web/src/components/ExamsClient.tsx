"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { apiJson } from "@/lib/api";
import type { ServerBoardCatalog } from "@/lib/catalog-server";
import { BoardIcon } from "@/components/BoardIcon";

export function ExamsClient({
  initialBoard,
  initialCatalog,
}: {
  initialBoard: string;
  initialCatalog: ServerBoardCatalog | null;
}) {
  const router = useRouter();
  const sp = useSearchParams();
  const board = (sp.get("b") || initialBoard || "ssc").toLowerCase();

  const [data, setData] = useState<ServerBoardCatalog | null>(() => {
    if (board === initialBoard && initialCatalog) return initialCatalog;
    if (typeof window !== "undefined") {
      try {
        const cached = localStorage.getItem(`sp_v2_board:${board}`);
        if (cached) return JSON.parse(cached);
      } catch {}
    }
    return initialCatalog;
  });
  const [query, setQuery] = useState("");
  const [err, setErr] = useState("");
  const [toast, setToast] = useState("");

  useEffect(() => {
    let active = true;
    setErr("");
    if (typeof window !== "undefined") {
      try {
        const cached = localStorage.getItem(`sp_v2_board:${board}`);
        if (cached) setData(JSON.parse(cached));
      } catch {}
    }
    apiJson<ServerBoardCatalog>(`/catalog/v2/board/${encodeURIComponent(board)}`)
      .then((res) => {
        if (!active) return;
        setData(res);
        try {
          localStorage.setItem(`sp_v2_board:${board}`, JSON.stringify(res));
        } catch {}
      })
      .catch((e: unknown) => {
        if (active && !data) {
          setErr(e instanceof Error ? e.message : "Failed to load exams");
        }
      });
    return () => {
      active = false;
    };
  }, [board]);

  const items = useMemo(() => {
    const list = (data?.items || []).filter((it) => !it.hidden);
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (it) =>
        it.title.toLowerCase().includes(q) ||
        (it.subtitle || "").toLowerCase().includes(q) ||
        it.id.toLowerCase().includes(q)
    );
  }, [data, query]);

  const notifySoon = (title: string) => {
    setToast(`${title} — tests not uploaded yet`);
    setTimeout(() => setToast(""), 2400);
  };

  return (
    <div className="mmh-wrap">
      <header className="mmh-screen-hdr">
        <div className="mmh-hdr-left">
          <button
            type="button"
            className="mmh-back-btn"
            onClick={() => router.push("/")}
            aria-label="Back to boards"
          >
            <ChevronLeft size={20} />
          </button>
          <div style={{ minWidth: 0 }}>
            <div className="mmh-hdr-title">{data?.title || `${board.toUpperCase()} EXAMS`}</div>
            <div className="mmh-hdr-sub">{data?.subtitle || "Select a folder or exam"}</div>
          </div>
        </div>
      </header>

      <div className="mmh-search-box">
        <Search size={16} className="mmh-search-ico" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search exams..."
          className="mmh-search-input"
          autoComplete="off"
        />
        {query && (
          <button
            type="button"
            className="mmh-search-clear"
            onClick={() => setQuery("")}
            aria-label="Clear search"
          >
            <X size={13} />
          </button>
        )}
      </div>

      {err && !data && (
        <div className="sp-card" style={{ color: "var(--rose)", marginBottom: 14 }}>
          {err}
        </div>
      )}

      <div className="mmh-nav-list">
        {items.map((item, idx) => {
          const isSoon = Boolean(item.comingSoon);
          const badgeTxt = item.badge || (isSoon ? "COMING SOON" : "");
          const isSoonBadge = /soon/i.test(badgeTxt) || isSoon;

          if (isSoon) {
            return (
              <button
                key={item.id}
                type="button"
                className="mmh-nav-card is-soon"
                onClick={() => notifySoon(item.title)}
              >
                <BoardIcon id={item.id} icon={item.icon} idx={idx} />
                <span className="mmh-nc-body">
                  <span className="mmh-nc-title">
                    <span>{item.title}</span>
                    {badgeTxt && <span className="mmh-nc-badge soon">{badgeTxt}</span>}
                  </span>
                  <span className="mmh-nc-meta">{item.subtitle}</span>
                </span>
              </button>
            );
          }

          return (
            <Link
              key={item.id}
              href={`/exams/mocks?${encodeURIComponent(item.id)}&b=${encodeURIComponent(board)}`}
              className="mmh-nav-card"
            >
              <BoardIcon id={item.id} icon={item.icon} idx={idx} />
              <span className="mmh-nc-body">
                <span className="mmh-nc-title">
                  <span>{item.title}</span>
                  {badgeTxt && (
                    <span className={`mmh-nc-badge ${isSoonBadge ? "soon" : "new"}`}>{badgeTxt}</span>
                  )}
                </span>
                <span className="mmh-nc-meta">{item.subtitle}</span>
              </span>
              <span className="mmh-nc-chev">
                <ChevronRight size={18} />
              </span>
            </Link>
          );
        })}
      </div>

      {toast && (
        <div
          style={{
            position: "fixed",
            bottom: 24,
            left: "50%",
            transform: "translateX(-50%)",
            background: "var(--surface-2)",
            color: "var(--text)",
            border: "1px solid var(--border-strong, var(--border))",
            padding: "10px 18px",
            borderRadius: 999,
            fontSize: 13,
            fontWeight: 700,
            zIndex: 200,
            boxShadow: "0 12px 28px rgba(0,0,0,0.45)",
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}
