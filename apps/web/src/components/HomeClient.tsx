"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ChevronRight, Clock, Search, TrendingUp, X } from "lucide-react";
import { apiJson } from "@/lib/api";
import type { FeaturedCardItem, ServerBoardExamItem, ServerBoardSummary } from "@/lib/catalog-server";
import {
  clearRecentVisits,
  formatVisitAgo,
  readRecentVisits,
  type RecentVisitEntry,
} from "@/lib/recent-tracker";
import { BoardIcon } from "@/components/BoardIcon";

const DEFAULT_FEATURED: FeaturedCardItem[] = [
  {
    id: "vocab-matrix",
    title: "VOCAB MATRIX (SSC 2025–26)",
    subtitle: "5,445 A–Z Words · Flashcards · High-Freq 4×+ · Word AI Tutor · 2,903 PYQs",
    icon: "book-open",
    badge: "NEW",
    href: "/vocab",
    tone: "violet",
  },
];

export function HomeClient({
  initialBoards,
  initialExams,
}: {
  initialBoards: ServerBoardSummary[];
  initialExams: ServerBoardExamItem[];
}) {
  const router = useRouter();
  const [boards, setBoards] = useState<ServerBoardSummary[]>(() => {
    if (typeof window !== "undefined") {
      try {
        const cached = localStorage.getItem("sp_v2_boards");
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed?.boards) && parsed.boards.length) return parsed.boards;
        }
      } catch {}
    }
    return initialBoards;
  });
  const [allExams, setAllExams] = useState<ServerBoardExamItem[]>(initialExams);
  const [featuredCards, setFeaturedCards] = useState<FeaturedCardItem[]>(() => {
    if (typeof window !== "undefined") {
      try {
        const cached = localStorage.getItem("sp_v2_featured");
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed?.cards) && parsed.cards.length) return parsed.cards;
        }
      } catch {}
    }
    return DEFAULT_FEATURED;
  });
  const [query, setQuery] = useState("");
  const [toast, setToast] = useState("");
  const [recentVisits, setRecentVisits] = useState<RecentVisitEntry[]>([]);
  const [recentMode, setRecentMode] = useState<"recent" | "most">("recent");
  const [recentExpanded, setRecentExpanded] = useState(false);

  useEffect(() => {
    setRecentVisits(readRecentVisits());
  }, []);

  useEffect(() => {
    let active = true;
    // Background refresh against Backblaze B2 without ever blanking already-rendered SSR cards
    apiJson<{ cards?: FeaturedCardItem[] }>("/catalog/v2/featured")
      .then((res) => {
        if (!active || !Array.isArray(res?.cards)) return;
        setFeaturedCards(res.cards);
        try {
          localStorage.setItem("sp_v2_featured", JSON.stringify(res));
        } catch {}
      })
      .catch(() => {});

    apiJson<{ boards: ServerBoardSummary[] }>("/catalog/v2/boards")
      .then(async (res) => {
        if (!active || !res?.boards?.length) return;
        setBoards(res.boards);
        try {
          localStorage.setItem("sp_v2_boards", JSON.stringify(res));
        } catch {}

        const examLists = await Promise.all(
          res.boards
            .filter((b) => !b.comingSoon && !b.hidden)
            .map((b) =>
              apiJson<{ items?: ServerBoardExamItem[] }>(`/catalog/v2/board/${encodeURIComponent(b.id)}`)
                .then((d) => (d.items || []).map((it) => ({ ...it, boardId: b.id })))
                .catch(() => [] as ServerBoardExamItem[])
            )
        );
        if (active && examLists.some((l) => l.length > 0)) {
          setAllExams(examLists.flat());
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const visibleBoards = useMemo(() => boards.filter((b) => !b.hidden), [boards]);
  const visibleFeatured = useMemo(() => featuredCards.filter((c) => !c.hidden), [featuredCards]);

  const totalExams = useMemo(
    () => visibleBoards.reduce((sum, b) => sum + Number(b.examCount || 0), 0) || 36,
    [visibleBoards]
  );

  const displayedRecent = useMemo(() => {
    const base =
      recentMode === "most"
        ? [...recentVisits].sort((a, b) => b.n - a.n || b.at - a.at)
        : recentVisits;
    return recentExpanded ? base.slice(0, 8) : base.slice(0, 2);
  }, [recentVisits, recentMode, recentExpanded]);

  const q = query.trim().toLowerCase();
  const filteredBoards = useMemo(() => {
    if (!q) return visibleBoards;
    return visibleBoards.filter(
      (b) =>
        b.title.toLowerCase().includes(q) ||
        b.subtitle.toLowerCase().includes(q) ||
        b.id.toLowerCase().includes(q)
    );
  }, [visibleBoards, q]);

  const matchingExams = useMemo(() => {
    if (q.length < 2) return [];
    return allExams
      .filter(
        (it) =>
          !it.hidden &&
          (it.title.toLowerCase().includes(q) ||
            (it.subtitle || "").toLowerCase().includes(q) ||
            it.id.toLowerCase().includes(q))
      )
      .slice(0, 12);
  }, [allExams, q]);

  const notifySoon = (title: string) => {
    setToast(`${title} — coming soon!`);
    setTimeout(() => setToast(""), 2400);
  };

  return (
    <div className="mmh-wrap">
      <div className="mmh-intro">
        <div className="mmh-intro-title">Choose Your Exam</div>
        <div className="mmh-intro-sub">
          {visibleBoards.length} boards · {totalExams} exams
        </div>
      </div>

      <div className="mmh-search-box">
        <Search size={16} className="mmh-search-ico" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search boards or exams..."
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

      {!q && recentVisits.length > 0 && (
        <div style={{ marginBottom: 18 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              flexWrap: "wrap",
              marginBottom: 8,
            }}
          >
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <button
                type="button"
                className={`mmh-pill ${recentMode === "recent" ? "active" : ""}`}
                style={{ padding: "5px 11px", fontSize: 12 }}
                onClick={() => setRecentMode("recent")}
              >
                <Clock size={12} /> Recent Exams
              </button>
              <button
                type="button"
                className={`mmh-pill ${recentMode === "most" ? "active" : ""}`}
                style={{ padding: "5px 11px", fontSize: 12 }}
                onClick={() => setRecentMode("most")}
              >
                <TrendingUp size={12} /> Most Visited
              </button>
            </div>
            <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
              {recentVisits.length > 2 && (
                <button
                  type="button"
                  onClick={() => setRecentExpanded((v) => !v)}
                  style={{
                    border: 0,
                    background: "transparent",
                    color: "var(--primary)",
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  {recentExpanded ? "Show less" : `Show more (${recentVisits.length - 2})`}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  clearRecentVisits();
                  setRecentVisits([]);
                }}
                style={{
                  border: 0,
                  background: "transparent",
                  color: "var(--muted)",
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Clear
              </button>
            </div>
          </div>

          <div className="mmh-nav-list">
            {displayedRecent.map((item, idx) => (
              <Link key={item.href} href={item.href} className="mmh-nav-card">
                <BoardIcon id={item.id} icon={item.icon} idx={idx} />
                <span className="mmh-nc-body">
                  <span className="mmh-nc-title">
                    <span>{item.title}</span>
                    {recentMode === "most" && item.n > 1 && (
                      <span className="mmh-nc-badge new">{item.n}× VISITS</span>
                    )}
                  </span>
                  <span className="mmh-nc-meta">
                    {item.subtitle ? `${item.subtitle} · ` : ""}
                    {formatVisitAgo(item.at)}
                  </span>
                </span>
                <span className="mmh-nc-chev">
                  <ChevronRight size={18} />
                </span>
              </Link>
            ))}
          </div>
        </div>
      )}

      <div className="mmh-nav-list">
        {filteredBoards.map((board, idx) => {
          const isSoon = Boolean(board.comingSoon);
          const badgeTxt = board.badge || (isSoon ? "COMING SOON" : "");
          const isSoonBadge = /soon/i.test(badgeTxt) || isSoon;

          if (isSoon) {
            return (
              <button
                key={board.id}
                type="button"
                className="mmh-nav-card is-soon"
                onClick={() => notifySoon(board.title)}
              >
                <BoardIcon id={board.id} icon={board.icon} idx={idx} logo={board.logo} />
                <span className="mmh-nc-body">
                  <span className="mmh-nc-title">
                    <span>{board.title}</span>
                    {badgeTxt && <span className="mmh-nc-badge soon">{badgeTxt}</span>}
                  </span>
                  <span className="mmh-nc-meta">{board.subtitle}</span>
                </span>
              </button>
            );
          }

          return (
            <Link key={board.id} href={`/exams?b=${encodeURIComponent(board.id)}`} className="mmh-nav-card">
              <BoardIcon id={board.id} icon={board.icon} idx={idx} logo={board.logo} />
              <span className="mmh-nc-body">
                <span className="mmh-nc-title">
                  <span>{board.title}</span>
                  {badgeTxt && (
                    <span className={`mmh-nc-badge ${isSoonBadge ? "soon" : "new"}`}>{badgeTxt}</span>
                  )}
                </span>
                <span className="mmh-nc-meta">{board.subtitle}</span>
              </span>
              <span className="mmh-nc-chev">
                <ChevronRight size={18} />
              </span>
            </Link>
          );
        })}
      </div>

      {!q && visibleFeatured.length > 0 && (
        <div style={{ marginTop: 18 }}>
          <div className="mmh-divider">Special Study Tools</div>
          <div className="mmh-nav-list">
            {visibleFeatured.map((fc, idx) => {
              const badgeTxt = fc.badge || (fc.comingSoon ? "COMING SOON" : "");
              const isSoonBadge = /soon/i.test(badgeTxt) || Boolean(fc.comingSoon);
              if (fc.comingSoon) {
                return (
                  <button
                    key={fc.id}
                    type="button"
                    className="mmh-nav-card is-soon"
                    onClick={() => notifySoon(fc.title)}
                  >
                    <BoardIcon id={fc.id} icon={fc.icon} idx={idx} toneOverride={fc.tone} />
                    <span className="mmh-nc-body">
                      <span className="mmh-nc-title">
                        <span>{fc.title}</span>
                        {badgeTxt && <span className="mmh-nc-badge soon">{badgeTxt}</span>}
                      </span>
                      <span className="mmh-nc-meta">{fc.subtitle}</span>
                    </span>
                  </button>
                );
              }
              return (
                <Link key={fc.id} href={fc.href || "/vocab"} className="mmh-nav-card">
                  <BoardIcon id={fc.id} icon={fc.icon} idx={idx} toneOverride={fc.tone} />
                  <span className="mmh-nc-body">
                    <span className="mmh-nc-title">
                      <span>{fc.title}</span>
                      {badgeTxt && (
                        <span className={`mmh-nc-badge ${isSoonBadge ? "soon" : "new"}`}>{badgeTxt}</span>
                      )}
                    </span>
                    <span className="mmh-nc-meta">{fc.subtitle}</span>
                  </span>
                  <span className="mmh-nc-chev">
                    <ChevronRight size={18} />
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      )}

      {matchingExams.length > 0 && (
        <div style={{ marginTop: 22 }}>
          <div className="mmh-divider">Matching Exams ({matchingExams.length})</div>
          <div className="mmh-nav-list">
            {matchingExams.map((item, idx) => (
              <button
                key={`${item.boardId}-${item.id}`}
                type="button"
                className={`mmh-nav-card ${item.comingSoon ? "is-soon" : ""}`}
                onClick={() => {
                  if (item.comingSoon) notifySoon(item.title);
                  else router.push(`/exams/mocks?${encodeURIComponent(item.id)}&b=${encodeURIComponent(item.boardId || "ssc")}`);
                }}
              >
                <BoardIcon id={item.id} icon={item.icon} idx={idx} />
                <span className="mmh-nc-body">
                  <span className="mmh-nc-title">
                    <span>{item.title}</span>
                    {item.badge && (
                      <span className={`mmh-nc-badge ${/soon/i.test(item.badge) ? "soon" : "new"}`}>
                        {item.badge}
                      </span>
                    )}
                  </span>
                  <span className="mmh-nc-meta">{item.subtitle || (item.boardId || "").toUpperCase()}</span>
                </span>
                {!item.comingSoon && (
                  <span className="mmh-nc-chev">
                    <ChevronRight size={18} />
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {q && filteredBoards.length === 0 && matchingExams.length === 0 && (
        <div className="sp-card" style={{ textAlign: "center", color: "var(--muted)", marginTop: 14 }}>
          No boards or exams matched &ldquo;{query}&rdquo;.
        </div>
      )}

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
