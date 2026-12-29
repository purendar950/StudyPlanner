"use client";

import { PageSkeleton } from "@/components/PageSkeleton";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { apiJson } from "@/lib/api";
import { loadHomeBundle } from "@/lib/catalog-bundles";
import type { ServerBoardCatalog } from "@/lib/catalog-server";
import { isExemptFreeExam } from "@/lib/hub-engine";
import { getLocalProfile, hasPassFor } from "@/lib/supabase";
import type { UserProfile } from "@/lib/types";
import { BoardIcon } from "@/components/BoardIcon";
import { resolveTargetExamProfile, scoreTargetExamMatch } from "@/lib/exam-personalization";

export function ExamsClient({
  initialBoard,
  initialCatalog,
  explicitBoard = true,
}: {
  initialBoard: string;
  initialCatalog: ServerBoardCatalog | null;
  explicitBoard?: boolean;
}) {
  const router = useRouter();
  const sp = useSearchParams();
  const urlBoard = sp.get("b");
  const board = (urlBoard || initialBoard || "ssc").toLowerCase();

  // A dynamic route already has this deployment's board. A previous installation
  // may still have an older home bundle and an unversioned localStorage entry.
  const serverBoard = board === initialBoard ? initialCatalog : null;
  const [fallback, setFallback] = useState<ServerBoardCatalog | null>(null);
  const data = serverBoard ?? (fallback?.board === board ? fallback : null);
  const [query, setQuery] = useState("");
  const [err, setErr] = useState("");
  const [toast, setToast] = useState("");
  const [profile, setProfile] = useState<UserProfile | null>(null);

  useEffect(() => {
    setProfile(getLocalProfile());
    const onProf = () => setProfile(getLocalProfile());
    window.addEventListener("spProfileUpdated", onProf);
    return () => window.removeEventListener("spProfileUpdated", onProf);
  }, []);

  useEffect(() => {
    if (explicitBoard || urlBoard) return;
    const match = resolveTargetExamProfile(profile?.target_exam);
    if (!match?.boardId || match.boardId === board) return;
    let active = true;
    loadHomeBundle()
      .then((bundle) =>
        bundle?.boards
          ? { boards: bundle.boards }
          : apiJson<{ boards?: Array<{ id: string; comingSoon?: boolean; hidden?: boolean }> }>("/catalog/v2/boards")
      )
      .then((res) => {
        if (!active || !Array.isArray(res?.boards)) return;
        const ok = res.boards.some((b) => b.id === match.boardId && !b.comingSoon && !b.hidden);
        if (ok) {
          router.replace(`/exams?b=${encodeURIComponent(match.boardId)}`);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [explicitBoard, urlBoard, profile?.target_exam, board, router]);

  useEffect(() => {
    setErr("");
    const key = `sp_v2_board:${board}`;
    function remember(catalog: ServerBoardCatalog) {
      try {
        localStorage.setItem(key, JSON.stringify(catalog));
      } catch {}
    }
    if (serverBoard) {
      remember(serverBoard);
      return;
    }

    let active = true;
    try {
      const cached = JSON.parse(localStorage.getItem(key) || "null");
      if (cached?.board === board && Array.isArray(cached.items)) setFallback(cached);
    } catch {}
    loadHomeBundle()
      .then((bundle) =>
        bundle?.boardCatalogs?.[board] ??
        apiJson<ServerBoardCatalog>(`/catalog/v2/board/${encodeURIComponent(board)}`)
      )
      .then((res) => {
        if (!active) return;
        setFallback(res);
        remember(res);
      })
      .catch((e: unknown) => {
        if (active) setErr(e instanceof Error ? e.message : "Failed to load exams");
      });
    return () => {
      active = false;
    };
  }, [board, serverBoard]);

  const targetExam = profile?.target_exam || "";

  const items = useMemo(() => {
    const list = (data?.items || []).filter((it) => !it.hidden);
    const q = query.trim().toLowerCase();
    const filtered = !q
      ? list
      : list.filter(
          (it) =>
            it.title.toLowerCase().includes(q) ||
            (it.subtitle || "").toLowerCase().includes(q) ||
            it.id.toLowerCase().includes(q)
        );
    if (!targetExam || q) return filtered;
    // Keep the all-exam Railway banks together above personalized exam cards.
    const firstExam = filtered[0]?.id === "rrb-sub" && filtered[1]?.id === "rrb-sub-top" ? 2 : 0;
    const ranked = filtered.slice(firstExam).sort((a, b) => {
      const sa = scoreTargetExamMatch(`${a.title} ${a.id} ${a.subtitle || ""}`, targetExam);
      const sb = scoreTargetExamMatch(`${b.title} ${b.id} ${b.subtitle || ""}`, targetExam);
      return sb - sa;
    });
    return [...filtered.slice(0, firstExam), ...ranked];
  }, [data, query, targetExam]);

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

      {!data && !err && <PageSkeleton inline title="exams" />}
      <div className="mmh-nav-list">
        {items.map((item, idx) => {
          const isSoon = Boolean(item.comingSoon);
          const isExempt = isExemptFreeExam(item.id) || isExemptFreeExam(item.src);
          const pkgKey = board === "railway" ? "rrb" : board;
          const hasBoardPass = hasPassFor([pkgKey, board], profile);
          const showDemoBadge = !item.paidOnly && !isSoon && !isExempt && !hasBoardPass;
          const isTargetHit =
            !isSoon &&
            Boolean(targetExam) &&
            scoreTargetExamMatch(`${item.title} ${item.id} ${item.subtitle || ""}`, targetExam) >= 5;
          const badgeTxt = item.badge || (isSoon ? "COMING SOON" : isTargetHit ? "YOUR TARGET" : "");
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
                  {item.paidOnly && !hasBoardPass && <span className="mmh-nc-badge">PAID</span>}
                  {showDemoBadge && <span className="mmh-nc-badge demo">2 FREE DEMO</span>}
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
