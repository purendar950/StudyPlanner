"use client";

import Link from "next/link";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { apiJson } from "@/lib/api";
import { spStore } from "@/lib/sp-store";
import { BoardIcon } from "@/components/BoardIcon";

interface BoardExamItem {
  id: string;
  title: string;
  subtitle: string;
  icon?: string;
  badge?: string;
  comingSoon?: boolean;
  src?: string;
}

interface BoardCatalog {
  board: string;
  title: string;
  subtitle?: string;
  items: BoardExamItem[];
}

function ExamsBoardContent() {
  const router = useRouter();
  const sp = useSearchParams();
  const board = (sp.get("b") || "ssc").toLowerCase();

  const [data, setData] = useState<BoardCatalog | null>(null);
  const [query, setQuery] = useState("");
  const [err, setErr] = useState("");
  const [toast, setToast] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      setErr("");
      await spStore.ready;
      const cacheKey = `sp_v2_board:${board}`;
      try {
        const cached = spStore.get(cacheKey);
        if (cached && active) setData(JSON.parse(cached));
      } catch {}

      try {
        const res = await apiJson<BoardCatalog>(`/catalog/v2/board/${encodeURIComponent(board)}`);
        if (!active) return;
        setData(res);
        spStore.set(cacheKey, JSON.stringify(res));
      } catch (e: unknown) {
        if (active && !data) {
          setErr(e instanceof Error ? e.message : "Failed to load exams");
        }
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [board]);

  const items = useMemo(() => {
    const list = data?.items || [];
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
            <div className="mmh-hdr-sub">
              {data?.subtitle || "Select a folder or exam"}
            </div>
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

      {!data && !err && (
        <div className="mmh-nav-list">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="mmh-nav-card" style={{ opacity: 0.55 }}>
              <span className="mmh-ico-wrap mmh-ico-blue" />
              <span className="mmh-nc-body">
                <span className="mmh-nc-title">Loading...</span>
                <span className="mmh-nc-meta">Fetching catalog from Backblaze B2</span>
              </span>
            </div>
          ))}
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

export default function ExamsPage() {
  return (
    <Suspense fallback={<div className="mmh-wrap">Loading exams...</div>}>
      <ExamsBoardContent />
    </Suspense>
  );
}
