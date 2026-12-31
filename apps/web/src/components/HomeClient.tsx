"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, ChevronUp, Layers, Search, Sparkles, X } from "lucide-react";
import { apiJson } from "@/lib/api";
import { loadHomeBundle, loadBoardNodesBundle } from "@/lib/catalog-bundles";
import type { FeaturedCardItem, ServerBoardExamItem, ServerBoardSummary } from "@/lib/catalog-server";
import {
  formatVisitAgo,
  getMostVisitedExams,
  getRecentExams,
  type RecentVisitEntry,
} from "@/lib/recent-tracker";
import { BoardIcon } from "@/components/BoardIcon";
import { resolveTargetExamProfile, scoreTargetExamMatch } from "@/lib/exam-personalization";
import { prefetchQuiz } from "@/lib/quiz-prefetch";
import { getLocalProfile } from "@/lib/supabase";
import type { UserProfile } from "@/lib/types";

type PublicWhatsNewItem = {
  id: string;
  title: string;
  board: string;
  exam?: string;
  type?: string;
  qs?: number;
  marks?: number;
  time?: string;
  created_at?: string;
};

const DEFAULT_FEATURED: FeaturedCardItem[] = [
  {
    id: "current-affairs-2026-tool",
    title: "CURRENT AFFAIRS 2026 (DAILY · MONTHLY · QUIZ)",
    subtitle: "352 daily & month-wise updates by topic · 14 topics · 5 quiz sets with detailed solutions",
    icon: "globe",
    badge: "NEW",
    href: "/current-affairs",
    tone: "emerald",
  },
  {
    id: "vocab-matrix",
    title: "VOCAB MATRIX (SSC 2025–26)",
    subtitle: "4,991 A–Z Words · Flashcards · High-Freq 4×+ · Word AI Tutor · 2,903 PYQs",
    icon: "book-open",
    badge: "NEW",
    href: "/vocab",
    tone: "violet",
  },
  {
    id: "calculations-practice",
    title: "CALCULATIONS PRACTICE (SPEED MATH)",
    subtitle: "25 Speed Drills · Tables, Squares, Roots, Trig, BODMAS & Charts",
    icon: "calculator",
    badge: "NEW",
    href: "/calculations",
    tone: "blue",
  },
  {
    id: "general-awareness-tool",
    title: "GENERAL AWARENESS",
    subtitle: "Polity · History · Geography · Economy · Science · Static GK",
    icon: "compass",
    badge: "NEW",
    href: "/general-awareness",
    tone: "amber",
  },
  {
    id: "english-pyqs-tool",
    title: "ENGLISH PYQs QUESTION BANK",
    subtitle: "Vocabulary · Grammar · Comprehension · Blackbook PYQs with solutions",
    icon: "book-open",
    badge: "NEW",
    href: "/english-pyqs",
    tone: "violet",
  },
  {
    id: "maths-pyqs-tool",
    title: "MATHS PYQS (SSC · RAILWAY)",
    subtitle: "Exam & Year-wise · Topic & Year-wise · PYQs with solutions",
    icon: "calculator",
    badge: "NEW",
    href: "/maths-pyqs",
    tone: "teal",
  },
  {
    id: "maths-best-tool",
    title: "SSC MATHS BEST QUESTIONS (CM 6.0)",
    subtitle: "Chapter-wise · Quant Best TCS Questions · Answers & Solutions",
    icon: "calculator",
    badge: "NEW",
    href: "/maths-best",
    tone: "amber",
  },
];

function mergeFeaturedCards(apiCards: FeaturedCardItem[]): FeaturedCardItem[] {
  const byId = new Set(apiCards.map((c) => c.id));
  const missingDefaults = DEFAULT_FEATURED.filter((d) => !byId.has(d.id));
  return [...apiCards, ...missingDefaults];
}

export function HomeClient({
  initialBoards,
  initialExams,
  initialFeatured,
}: {
  initialBoards: ServerBoardSummary[];
  initialExams: ServerBoardExamItem[];
  initialFeatured?: FeaturedCardItem[] | null;
}) {
  const router = useRouter();
  const [boards, setBoards] = useState<ServerBoardSummary[]>(initialBoards);
  const [allExams, setAllExams] = useState<ServerBoardExamItem[]>(initialExams);
  const [featuredCards, setFeaturedCards] = useState<FeaturedCardItem[]>(
    initialFeatured && initialFeatured.length ? initialFeatured : DEFAULT_FEATURED
  );
  const [query, setQuery] = useState("");
  const [toast, setToast] = useState("");
  const [recentList, setRecentList] = useState<RecentVisitEntry[]>([]);
  const [mostList, setMostList] = useState<RecentVisitEntry[]>([]);
  const [recentExpanded, setRecentExpanded] = useState(false);
  const [mostExpanded, setMostExpanded] = useState(false);
  const [whatsNewList, setWhatsNewList] = useState<PublicWhatsNewItem[]>([]);
  const [wnExpanded, setWnExpanded] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);

  useEffect(() => {
    setProfile(getLocalProfile());
    const onProf = () => setProfile(getLocalProfile());
    window.addEventListener("spProfileUpdated", onProf);
    return () => window.removeEventListener("spProfileUpdated", onProf);
  }, []);

  useEffect(() => {
    try {
      const cachedB = localStorage.getItem("sp_v2_boards");
      if (cachedB) {
        const parsedB = JSON.parse(cachedB);
        if (Array.isArray(parsedB?.boards) && parsedB.boards.length) setBoards(parsedB.boards);
      }
      const cachedF = localStorage.getItem("sp_v2_featured");
      if (cachedF) {
        const parsedF = JSON.parse(cachedF);
        if (Array.isArray(parsedF?.cards) && parsedF.cards.length) {
          setFeaturedCards(mergeFeaturedCards(parsedF.cards));
        }
      }
      const cachedWn = localStorage.getItem("sp_v2_whats_new");
      if (cachedWn) {
        const parsedWn = JSON.parse(cachedWn);
        if (Array.isArray(parsedWn)) setWhatsNewList(parsedWn);
      }
    } catch {}
  }, []);

  useEffect(() => {
    const syncVisits = () => {
      setRecentList(getRecentExams(6));
      setMostList(getMostVisitedExams(6));
    };
    syncVisits();
    const onVis = () => {
      if (!document.hidden) syncVisits();
    };
    window.addEventListener("pageshow", syncVisits);
    window.addEventListener("storage", syncVisits);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("pageshow", syncVisits);
      window.removeEventListener("storage", syncVisits);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  useEffect(() => {
    let active = true;
    // Load static immutable catalog bundle (0 B2 transactions, Service Worker cached);
    // fall back to /catalog/v2/* only if static bundle is unavailable.
    loadHomeBundle().then(async (bundle) => {
      if (!active) return;
      if (bundle?.boards?.length) {
        if (Array.isArray(bundle.featured) && bundle.featured.length) {
          const mergedF = mergeFeaturedCards(bundle.featured);
          setFeaturedCards(mergedF);
          try {
            localStorage.setItem("sp_v2_featured", JSON.stringify({ cards: mergedF }));
          } catch {}
        }
        setBoards(bundle.boards);
        try {
          localStorage.setItem("sp_v2_boards", JSON.stringify({ boards: bundle.boards }));
        } catch {}
        if (Array.isArray(bundle.allExams) && bundle.allExams.length) {
          setAllExams(bundle.allExams);
        }
        return;
      }

      apiJson<{ cards?: FeaturedCardItem[] }>("/catalog/v2/featured")
        .then((res) => {
          if (!active || !Array.isArray(res?.cards)) return;
          const merged = mergeFeaturedCards(res.cards);
          setFeaturedCards(merged);
          try {
            localStorage.setItem("sp_v2_featured", JSON.stringify({ cards: merged }));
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
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    apiJson<{ items?: PublicWhatsNewItem[] }>("/catalog/whats-new?limit=12")
      .then((res) => {
        if (!active || !Array.isArray(res?.items)) return;
        setWhatsNewList(res.items);
        try {
          localStorage.setItem("sp_v2_whats_new", JSON.stringify(res.items));
        } catch {}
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

  const boardLogoMap = useMemo(() => {
    const m: Record<string, string> = {};
    for (const b of visibleBoards) {
      if (b.logo) m[b.id] = b.logo;
    }
    return m;
  }, [visibleBoards]);

  const displayedRecent = recentExpanded ? recentList : recentList.slice(0, 2);
  const displayedMost = mostExpanded ? mostList : mostList.slice(0, 2);

  const renderVisitCard = (item: RecentVisitEntry, idx: number, prefix: string) => {
    const logo = item.board ? boardLogoMap[item.board] : undefined;
    const kindText = item.subtitle && !item.subtitle.includes("·") ? item.subtitle : "Mocks";
    return (
      <Link key={`${prefix}-${item.href}`} href={item.href} className="mmh-nav-card">
        <BoardIcon id={item.board || item.id} icon={item.icon} idx={idx} logo={logo} />
        <span className="mmh-nc-body">
          <span className="mmh-nc-title">
            <span>{item.title}</span>
          </span>
          <span className="mmh-nc-meta">
            <span className="mmh-rc-kind">{kindText}</span> · {formatVisitAgo(item.at)}
          </span>
        </span>
        <span className="mmh-nc-chev">
          <ChevronRight size={18} />
        </span>
      </Link>
    );
  };

  const targetExam = profile?.target_exam || "";
  const targetMatch = useMemo(() => resolveTargetExamProfile(targetExam), [targetExam]);

  const q = query.trim().toLowerCase();
  const filteredBoards = useMemo(() => {
    const base = !q
      ? visibleBoards
      : visibleBoards.filter(
          (b) =>
            b.title.toLowerCase().includes(q) ||
            b.subtitle.toLowerCase().includes(q) ||
            b.id.toLowerCase().includes(q)
        );
    if (!targetMatch?.boardId) return base;
    return [...base].sort((a, b) => {
      const aHit = a.id === targetMatch.boardId ? 1 : 0;
      const bHit = b.id === targetMatch.boardId ? 1 : 0;
      return bHit - aHit;
    });
  }, [visibleBoards, q, targetMatch]);

  const recommendedExams = useMemo(() => {
    if (!targetExam) return [];
    const scored = allExams
      .filter((it) => !it.hidden && !it.comingSoon)
      .map((it) => {
        const textScore = scoreTargetExamMatch(`${it.title} ${it.id} ${it.subtitle || ""}`, targetExam);
        const boardBonus = targetMatch?.boardId && it.boardId === targetMatch.boardId ? 1 : 0;
        return { it, score: textScore + boardBonus };
      })
      .filter((x) => x.score >= 5)
      .sort((a, b) => b.score - a.score);
    return scored.slice(0, 3).map((x) => x.it);
  }, [allExams, targetExam, targetMatch]);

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

      {!q && whatsNewList.length > 0 && (
        <section className="mmh-rc-sec" style={{ marginTop: 6, marginBottom: 16 }}>
          <div className="mmh-rc-hdr" style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Sparkles size={13} />
            <span>WHAT&apos;S NEW? · RECENTLY ADDED MOCKS</span>
          </div>
          <div className={whatsNewList.length === 1 ? "mmh-nav-list is-single" : "mmh-nav-list"}>
            {(wnExpanded ? whatsNewList : whatsNewList.slice(0, 4)).map((wn, idx) => {
              const href = wn.exam
                ? `/exams/mocks?${encodeURIComponent(wn.exam)}&b=${encodeURIComponent(wn.board || "ssc")}`
                : `/test?id=${encodeURIComponent(wn.id)}&run=cbt`;
              let dateTxt = "";
              if (wn.created_at) {
                try {
                  dateTxt = new Date(wn.created_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
                } catch {}
              }
              const metaParts = [
                (wn.exam || wn.board || "SSC").toUpperCase(),
                wn.qs ? `${wn.qs} Qs` : "",
                wn.time || "",
                dateTxt,
              ].filter(Boolean);
              return (
                <Link
                  key={`wn-${wn.id}`}
                  href={href}
                  className="mmh-nav-card"
                  onClick={() => {
                    if (!wn.exam) {
                      prefetchQuiz(wn.id, "");
                      try {
                        sessionStorage.setItem(
                          "sp_test_preview",
                          JSON.stringify({
                            id: wn.id,
                            section: "",
                            title: wn.title,
                            qs: wn.qs || 0,
                            marks: wn.marks || 0,
                            mins: parseInt(String(wn.time || ""), 10) || 0,
                          })
                        );
                      } catch {}
                    }
                  }}
                >
                  <BoardIcon id={wn.exam || wn.board || "ssc"} icon="sparkles" idx={idx} logo={wn.board ? boardLogoMap[wn.board] : undefined} />
                  <span className="mmh-nc-body">
                    <span className="mmh-nc-title">
                      <span>{wn.title}</span>
                      <span className="mmh-nc-badge new">{wn.type === "paid" ? "PRO" : "NEW"}</span>
                    </span>
                    <span className="mmh-nc-meta">{metaParts.join(" · ")}</span>
                  </span>
                  <span className="mmh-nc-chev">
                    <ChevronRight size={18} />
                  </span>
                </Link>
              );
            })}
          </div>
          {whatsNewList.length > 4 && (
            <button
              type="button"
              className="mmh-rc-more"
              onClick={() => setWnExpanded((v) => !v)}
            >
              {wnExpanded ? (
                <>SHOW LESS <ChevronUp size={13} /></>
              ) : (
                <>SHOW MORE ({whatsNewList.length - 4}) <ChevronDown size={13} /></>
              )}
            </button>
          )}
        </section>
      )}

      {!q && recommendedExams.length > 0 && (
        <section className="mmh-rc-sec" style={{ marginTop: 6, marginBottom: 16 }}>
          <div className="mmh-rc-hdr">
            RECOMMENDED FOR YOU · {targetExam.toUpperCase()}
            {profile?.state ? ` (${profile.state.toUpperCase()})` : ""}
          </div>
          <div className={recommendedExams.length === 1 ? "mmh-nav-list is-single" : "mmh-nav-list"}>
            {recommendedExams.map((item, idx) => (
              <Link
                key={`rec-${item.boardId}-${item.id}`}
                onPointerEnter={() => void loadBoardNodesBundle(item.boardId || "ssc")}
                onFocus={() => void loadBoardNodesBundle(item.boardId || "ssc")}
                href={`/exams/mocks?${encodeURIComponent(item.id)}&b=${encodeURIComponent(item.boardId || "ssc")}`}
                className="mmh-nav-card"
              >
                <BoardIcon id={item.id} icon={item.icon} idx={idx} logo={item.boardId ? boardLogoMap[item.boardId] : undefined} />
                <span className="mmh-nc-body">
                  <span className="mmh-nc-title">
                    <span>{item.title}</span>
                    <span className="mmh-nc-badge new">YOUR TARGET</span>
                  </span>
                  <span className="mmh-nc-meta">{item.subtitle || (item.boardId || "").toUpperCase()}</span>
                </span>
                <span className="mmh-nc-chev">
                  <ChevronRight size={18} />
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {!q && <div className="mmh-rc-hdr" style={{ marginTop: 6 }}>EXAM BOARDS</div>}
      <div className="mmh-nav-list">
        {filteredBoards.map((board, idx) => {
          const isSoon = Boolean(board.comingSoon);
          const isTargetBoard = Boolean(targetMatch?.boardId && board.id === targetMatch.boardId);
          const badgeTxt = board.badge || (isSoon ? "COMING SOON" : isTargetBoard ? "YOUR TARGET" : "");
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

      {!q && (
        <section className="mmh-rc-sec" style={{ marginTop: 22, marginBottom: 18 }}>
          <div className="mmh-rc-hdr">YOUR RECENT EXAMS &amp; SERIES</div>
          {recentList.length === 0 ? (
            <Link href="/exams?b=ssc" className="mmh-rc-empty">
              <span className="mmh-rc-empty-ico">
                <Layers size={18} />
              </span>
              <span>
                <b>Nothing here yet</b>
                <small>Open any exam or series — it will show up here for quick access.</small>
              </span>
            </Link>
          ) : (
            <>
              <div className="mmh-nav-list">
                {displayedRecent.map((item, idx) => renderVisitCard(item, idx, "recent"))}
              </div>
              {recentList.length > 2 && (
                <button
                  type="button"
                  className="mmh-rc-more"
                  aria-expanded={recentExpanded}
                  onClick={() => setRecentExpanded((v) => !v)}
                >
                  {recentExpanded ? (
                    <>
                      SHOW LESS <ChevronUp size={14} />
                    </>
                  ) : (
                    <>
                      SHOW MORE <ChevronDown size={14} />
                    </>
                  )}
                </button>
              )}
            </>
          )}
        </section>
      )}

      {!q && mostList.length > 0 && (
        <section className="mmh-rc-sec" style={{ marginTop: 0, marginBottom: 20 }}>
          <div className="mmh-rc-hdr">MOST VISITED</div>
          <div className="mmh-nav-list">
            {displayedMost.map((item, idx) => renderVisitCard(item, idx, "most"))}
          </div>
          {mostList.length > 2 && (
            <button
              type="button"
              className="mmh-rc-more"
              aria-expanded={mostExpanded}
              onClick={() => setMostExpanded((v) => !v)}
            >
              {mostExpanded ? (
                <>
                  SHOW LESS <ChevronUp size={14} />
                </>
              ) : (
                <>
                  SHOW MORE <ChevronDown size={14} />
                </>
              )}
            </button>
          )}
        </section>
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
