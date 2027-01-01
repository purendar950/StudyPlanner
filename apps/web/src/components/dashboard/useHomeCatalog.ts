import { useEffect, useState } from "react";
import { apiJson } from "@/lib/api";
import { loadHomeBundle } from "@/lib/catalog-bundles";
import type { FeaturedCardItem, ServerBoardExamItem, ServerBoardSummary } from "@/lib/catalog-server";
import { getMostVisitedExams, getRecentExams, type RecentVisitEntry } from "@/lib/recent-tracker";

export type PublicWhatsNewItem = {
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
    id: "atoz-v",
    title: "A–Z VOCABULARY",
    subtitle: "Synonyms & One Word Substitutions · 177 free tests",
    href: "/exams/mocks?atoz-v&b=ssc",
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

export function useHomeCatalog({
  initialBoards,
  initialExams,
  initialFeatured,
}: {
  initialBoards: ServerBoardSummary[];
  initialExams: ServerBoardExamItem[];
  initialFeatured?: FeaturedCardItem[] | null;
}) {
  const [boards, setBoards] = useState<ServerBoardSummary[]>(initialBoards);
  const [allExams, setAllExams] = useState<ServerBoardExamItem[]>(initialExams);
  const [featuredCards, setFeaturedCards] = useState<FeaturedCardItem[]>(
    initialFeatured ?? DEFAULT_FEATURED
  );
  const [recentList, setRecentList] = useState<RecentVisitEntry[]>([]);
  const [mostList, setMostList] = useState<RecentVisitEntry[]>([]);
  const [whatsNewList, setWhatsNewList] = useState<PublicWhatsNewItem[] | null>(null);

  useEffect(() => {
    try {
      const cachedB = localStorage.getItem("sp_v2_boards");
      if (!initialBoards.length && cachedB) {
        const parsedB = JSON.parse(cachedB);
        if (Array.isArray(parsedB?.boards) && parsedB.boards.length) setBoards(parsedB.boards);
      }
      const cachedF = localStorage.getItem("sp_v2_featured");
      if (!initialFeatured && cachedF) {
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
  }, [initialBoards, initialFeatured]);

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
    // Prefer the versioned catalog, with the existing API fallback when unavailable.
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
        if (!active) return;
        if (!Array.isArray(res?.items)) { setWhatsNewList(prev => prev ?? []); return; }
        setWhatsNewList(res.items);
        try {
          localStorage.setItem("sp_v2_whats_new", JSON.stringify(res.items));
        } catch {}
      })
      .catch(() => { if (active) setWhatsNewList(prev => prev ?? []); });
    return () => {
      active = false;
    };
  }, []);

  return {
    boards: boards.filter(b => !b.hidden),
    exams: allExams.filter(exam => !exam.hidden && boards.some(b => b.id === exam.boardId && !b.hidden && !b.comingSoon)),
    tools: featuredCards.filter(card => !card.hidden),
    recent: recentList,
    frequent: mostList,
    mocks: whatsNewList,
  };
}

export type HomeCatalog = ReturnType<typeof useHomeCatalog>;
