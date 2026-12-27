"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  BookOpen,
  Check,
  Eye,
  EyeOff,
  Grid,
  Layers,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  X,
} from "lucide-react";
import {
  buildVocabMasterIndex,
  buildVocabQuizObject,
  detectWordLetter,
  getVocabEntryState,
  getVocabItemState,
  loadVocabDatasetCached,
  loadVocabProg,
  normVocabKey,
  toggleVocabEntryState,
  toggleVocabItemState,
  VOCAB_TOPICS_META,
  vocabItemMatchesQuery,
  vocabPracticeChunks,
  type VocabMasterRecord,
  type VocabProg,
  type VocabQuizPayload,
  type VocabWordItem,
  type VocabWordsPayload,
} from "@/lib/vocab-engine";
import { VocabWordModal, WordTitle } from "@/components/vocab/VocabWordModal";
import { VocabFlashcardPane } from "@/components/vocab/VocabFlashcardPane";
import { recordRecentVisit } from "@/lib/recent-tracker";

type HubView = "hub" | "az" | "star" | "flash" | "quiz";
type TopicTab = "list" | "flash" | "quiz";

let memWords: VocabWordsPayload | null = null;
let memQuiz: VocabQuizPayload | null = null;

function VocabMatrixInner() {
  const router = useRouter();
  const sp = useSearchParams();

  const paramTopic = sp.get("topic") || "";
  const paramView = (sp.get("view") || "hub") as HubView;
  const paramTab = (sp.get("tab") || "list") as TopicTab;

  const activeTopicMeta = useMemo(
    () => (paramTopic ? VOCAB_TOPICS_META.find((m) => m.id === paramTopic) || null : null),
    [paramTopic]
  );

  const hubView: HubView = ["az", "star", "flash", "quiz"].includes(paramView) ? paramView : "hub";
  const topicTab: TopicTab = ["list", "flash", "quiz"].includes(paramTab) ? paramTab : "list";

  const [words, setWords] = useState<VocabWordsPayload | null>(memWords);
  const [quiz, setQuiz] = useState<VocabQuizPayload | null>(memQuiz);
  const [loading, setLoading] = useState(!memWords);
  const [quizLoading, setQuizLoading] = useState(false);
  const [error, setError] = useState("");
  const [prog, setProg] = useState<VocabProg>({ known: {}, revise: {} });

  // Filters & search
  const [hubSearch, setHubSearch] = useState(() => (sp.get("q") || "").slice(0, 250));
  const [azSearch, setAzSearch] = useState("");
  const [azFilter, setAzFilter] = useState<"all" | "star" | "known" | "revise" | "unseen">("all");
  const [azLetter, setAzLetter] = useState("");
  const [azLimit, setAzLimit] = useState(160);
  const [starTopic, setStarTopic] = useState("all");
  const [flashTopic, setFlashTopic] = useState("all");

  // Topic Study List filters
  const [topicSearch, setTopicSearch] = useState("");
  const [topicFilter, setTopicFilter] = useState<"all" | "star" | "known" | "revise" | "unseen">("all");
  const [topicLetter, setTopicLetter] = useState("");
  const [topicCompact, setTopicCompact] = useState(false);
  const [topicHideMeaning, setTopicHideMeaning] = useState(false);
  const [unblurredIds, setUnblurredIds] = useState<Set<string>>(new Set());
  const [topicLimit, setTopicLimit] = useState(80);

  // Dossier popup modal
  const [popupState, setPopupState] = useState<{
    entry: VocabMasterRecord;
    navList?: VocabMasterRecord[];
    navIdx?: number;
    stack: string[];
  } | null>(null);

  useEffect(() => {
    setProg(loadVocabProg());
    recordRecentVisit({
      id: "vocab",
      title: "VOCAB MATRIX (SSC 2025–26)",
      subtitle: "Vocab",
      href: "/vocab",
      board: "ssc",
      kind: "tool",
      icon: "book-open",
    });
  }, []);

  // Load 1.1 MB vocab-words from versioned IndexedDB cache (or fetch once)
  useEffect(() => {
    if (memWords) {
      setWords(memWords);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    loadVocabDatasetCached<VocabWordsPayload>("words", "/vocab/vocab-words.json")
      .then((w) => {
        if (!active) return;
        memWords = w;
        setWords(w);
      })
      .catch((e: unknown) => {
        if (active) setError(e instanceof Error ? e.message : "Failed to load Vocab Matrix");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Lazy-load 1.6 MB vocab-quiz only when user opens PYQ Quiz tabs or Word Dossier modal, cached in IndexedDB
  const ensureQuizLoaded = useCallback(async (): Promise<VocabQuizPayload | null> => {
    if (memQuiz) {
      if (!quiz) setQuiz(memQuiz);
      return memQuiz;
    }
    setQuizLoading(true);
    try {
      const q = await loadVocabDatasetCached<VocabQuizPayload>("quiz", "/vocab/vocab-quiz.json");
      memQuiz = q;
      setQuiz(q);
      return q;
    } catch {
      return null;
    } finally {
      setQuizLoading(false);
    }
  }, [quiz]);

  useEffect(() => {
    if (hubView === "quiz" || (activeTopicMeta && topicTab === "quiz")) {
      void ensureQuizLoaded();
    }
  }, [hubView, activeTopicMeta, topicTab, ensureQuizLoaded]);

  const masterIdx = useMemo(() => {
    if (!words) return { byKey: new Map<string, VocabMasterRecord>(), list: [] as VocabMasterRecord[] };
    return buildVocabMasterIndex(words, quiz);
  }, [words, quiz]);

  const allTaggedWords = useMemo(() => {
    if (!words?.topics) return [] as VocabWordItem[];
    return VOCAB_TOPICS_META.flatMap((m) =>
      (words.topics[m.id] || []).map((x) => ({ ...x, _tId: m.id, _tName: m.name }))
    );
  }, [words]);

  const totalStar = useMemo(() => allTaggedWords.filter((x) => x.st).length, [allTaggedWords]);
  const totalQuizQ = useMemo(() => {
    const sum = Object.values(quiz?.topics || {}).reduce((s, q) => s + (q.total || 0), 0);
    return sum || 2903;
  }, [quiz]);

  const navigateHub = useCallback(
    (view: HubView) => {
      const p = new URLSearchParams();
      if (view !== "hub") p.set("view", view);
      const qs = p.toString();
      router.push(qs ? `/vocab?${qs}` : "/vocab");
    },
    [router]
  );

  const navigateTopic = useCallback(
    (topicId: string, tab: TopicTab = "list") => {
      setTopicSearch("");
      setTopicLetter("");
      setTopicFilter("all");
      setTopicLimit(80);
      router.push(`/vocab?topic=${encodeURIComponent(topicId)}&tab=${encodeURIComponent(tab)}`);
    },
    [router]
  );

  const launchVocabQuiz = useCallback(
    (title: string, qids: string[], subjectLabel: string) => {
      if (!quiz?.qbank || !qids.length) return;
      const obj = buildVocabQuizObject(title, qids, quiz.qbank, subjectLabel);
      if (!obj) return;
      try {
        sessionStorage.setItem("sp_saved_custom_quiz", JSON.stringify(obj));
      } catch {}
      router.push("/test?id=saved-custom&run=practice");
    },
    [quiz, router]
  );

  const openWordDossier = useCallback(
    (wordOrKey: VocabWordItem | VocabMasterRecord | string, navList?: VocabMasterRecord[], navIdx = -1, stack: string[] = []) => {
      void ensureQuizLoaded();
      const rawKey =
        typeof wordOrKey === "string"
          ? normVocabKey(wordOrKey)
          : "key" in wordOrKey && wordOrKey.key
            ? wordOrKey.key
            : normVocabKey(wordOrKey.w);

      const found =
        masterIdx.byKey.get(rawKey) ||
        (typeof wordOrKey === "object"
          ? {
              key: rawKey,
              w: wordOrKey.w,
              ul: wordOrKey.ul || null,
              l: wordOrKey.l || detectWordLetter(wordOrKey.w),
              no: wordOrKey.no,
              st: wordOrKey.st ? 1 : 0,
              r: wordOrKey.r || 0,
              em: wordOrKey.em || "",
              hm: wordOrKey.hm || "",
              ids: ["id" in wordOrKey ? wordOrKey.id : ""].filter(Boolean),
              records: [
                {
                  topicId: ("_tId" in wordOrKey && wordOrKey._tId) || "vocab",
                  topicName: ("_tName" in wordOrKey && wordOrKey._tName) || "Vocabulary",
                  icon: "📖",
                  num: "01",
                  item: wordOrKey as VocabWordItem,
                },
              ],
              quizIds: [],
            }
          : null);

      if (!found) return;
      setPopupState({ entry: found, navList, navIdx, stack });
    },
    [masterIdx]
  );

  const handleToggleItem = (id: string, st: "known" | "revise") => {
    setProg((prev) => toggleVocabItemState(id, st, prev));
  };

  const handleToggleEntry = (ids: string[], st: "known" | "revise") => {
    setProg((prev) => toggleVocabEntryState(ids, st, prev));
  };

  // Keep open dossier entry synced with linked PYQs once lazy quiz bank finishes loading
  const activePopupEntry = useMemo(() => {
    if (!popupState?.entry) return null;
    return masterIdx.byKey.get(popupState.entry.key) || popupState.entry;
  }, [popupState, masterIdx]);

  if (loading) {
    return (
      <div className="sp-container">
        <div className="sp-card" style={{ padding: 32, textAlign: "center", display: "grid", gap: 8 }}>
          <b>Loading VOCAB MATRIX (SSC 2025–26)...</b>
          <span style={{ fontSize: 13, color: "var(--muted)" }}>5,445 Study Entries (cached offline in IndexedDB after first load)</span>
        </div>
      </div>
    );
  }

  if (error || !words) {
    return (
      <div className="sp-container">
        <div className="sp-card" style={{ color: "var(--rose)" }}>{error || "Failed to load Vocab datasets."}</div>
      </div>
    );
  }

  const knownMasterCount = masterIdx.list.filter((e) => getVocabEntryState(e.ids, prog) === "known").length;

  // Render helper for a list of word entries
  const renderWordRows = (rows: VocabWordItem[]) =>
    rows.map((it) => {
      const st = getVocabItemState(it.id, prog);
      const isBlurred = topicHideMeaning && !unblurredIds.has(it.id);
      return (
        <div key={it.id} className={`vm-word-row ${st === "known" ? "known" : st === "revise" ? "rev" : ""}`}>
          <div className="vm-whead">
            <span style={{ fontSize: 11.5, color: "var(--muted)" }}>#{it.no}</span>
            <button type="button" className="vm-wtxt vm-wbtn-lnk" onClick={() => openWordDossier(it)}>
              <WordTitle entry={it} />
            </button>
            {it._tName && <span style={{ fontSize: 11.5, color: "var(--muted)" }}>· {it._tName}</span>}
            {it.st ? <span className="vm-star">★ High-Freq</span> : null}
            {it.r && it.r > 0 ? <span className="sp-badge sp-badge-new">{it.r}×</span> : null}

            <div className="vm-stbtns">
              <button
                type="button"
                className={`vm-stbtn rv ${st === "revise" ? "on" : ""}`}
                onClick={() => handleToggleItem(it.id, "revise")}
              >
                ↺ Revise
              </button>
              <button
                type="button"
                className={`vm-stbtn ok ${st === "known" ? "on" : ""}`}
                onClick={() => handleToggleItem(it.id, "known")}
              >
                ✓ Known
              </button>
            </div>
          </div>

          <div
            className={isBlurred ? "vm-blur" : ""}
            onClick={() => {
              if (topicHideMeaning) {
                setUnblurredIds((prev) => {
                  const n = new Set(prev);
                  if (n.has(it.id)) n.delete(it.id);
                  else n.add(it.id);
                  return n;
                });
              }
            }}
          >
            {Array.isArray(it.items) && it.items.length > 0 ? (
              <div style={{ display: "grid", gap: 4 }}>
                {it.items.map(([w, em, hm], i) => (
                  <div key={i} className="vm-subrow">
                    <b>{w}</b> <span className="vm-mval">{em}</span>
                    {hm && <span className="vm-hi vm-mval">· {hm}</span>}
                  </div>
                ))}
              </div>
            ) : Array.isArray(it.senses) && it.senses.length > 0 ? (
              <div style={{ display: "grid", gap: 4 }}>
                {it.senses.map(([em, hm], i) => (
                  <div key={i} className="vm-subrow">
                    <span style={{ color: "var(--muted)" }}>{i + 1}.</span> <span className="vm-mval">{em}</span>
                    {hm && <span className="vm-hi vm-mval">· {hm}</span>}
                  </div>
                ))}
              </div>
            ) : (
              <>
                <div className="vm-mval" style={{ fontSize: 13.5 }}>
                  {it.em || ""} {it.hm && <span className="vm-hi">({it.hm})</span>}
                </div>
                {Array.isArray(it.sw) && it.sw.length > 0 && (
                  <div className="vm-sim vm-mval">
                    {it.sw.map(([sw, isB], i) => (
                      <button
                        key={i}
                        type="button"
                        className={`vm-sim-btn ${isB ? "b" : ""}`}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          openWordDossier(sw);
                        }}
                      >
                        {sw}
                      </button>
                    ))}
                  </div>
                )}
                {Array.isArray(it.inc) && it.inc.length > 0 && (
                  <div className="vm-mval" style={{ fontSize: 12, color: "var(--rose)", marginTop: 2 }}>
                    ✗ <b>Asked misspellings:</b> {it.inc.join(", ")}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      );
    });

  // Render helper for Practice PYQ Sections
  const renderQuizSections = (secKeys: string[]) => {
    if (!quiz || quizLoading) {
      return (
        <div className="sp-card" style={{ padding: 24, textAlign: "center", color: "var(--muted)" }}>
          Loading 2,903 Vocab Practice PYQs (cached in IndexedDB for instant offline load next time)...
        </div>
      );
    }
    return secKeys.map((sk) => {
      const sec = quiz.topics?.[sk];
      if (!sec) return null;
      const chunks = vocabPracticeChunks(sec);
      return (
        <div key={sk} className="sp-card" style={{ display: "grid", gap: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <h3 style={{ margin: 0, fontSize: 15.5 }}>🎯 {sec.label} Practice ({sec.total} PYQs)</h3>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>
              {sec.letters?.length ? `${sec.letters.length} A–Z sets + Full + ★ 4×+` : "Full Set + ★ 4×+ + Parts"}
            </span>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
            {chunks.map((ch) => (
              <button
                key={ch.key}
                type="button"
                className="sp-btn"
                style={{ padding: "6px 11px", fontSize: 12 }}
                disabled={!ch.qids.length}
                onClick={() =>
                  launchVocabQuiz(
                    `${sec.label} · ${ch.label.replace(/^[📚⭐]\s*/, "")}`,
                    ch.qids,
                    sec.label
                  )
                }
              >
                {ch.label}
              </button>
            ))}
          </div>
        </div>
      );
    });
  };

  // ── TOPIC DRILL-DOWN PAGE (/vocab?topic=...) ─────────────────────────────
  if (activeTopicMeta) {
    const rawItems = words.topics?.[activeTopicMeta.id] || [];
    const knownTopicCount = rawItems.filter((x) => getVocabItemState(x.id, prog) === "known").length;
    const reviseTopicCount = rawItems.filter((x) => getVocabItemState(x.id, prog) === "revise").length;
    const starTopicCount = rawItems.filter((x) => x.st).length;
    const totalQTopic = quiz
      ? activeTopicMeta.quizKeys.reduce((s, sk) => s + (quiz.topics?.[sk]?.total || 0), 0)
      : null;
    const lettersPresent = Array.from(new Set(rawItems.map((x) => x.l).filter(Boolean) as string[])).sort();

    const filteredTopic = rawItems.filter((it) => {
      if (topicFilter === "star" && !it.st) return false;
      if (topicFilter === "known" && getVocabItemState(it.id, prog) !== "known") return false;
      if (topicFilter === "revise" && getVocabItemState(it.id, prog) !== "revise") return false;
      if (topicFilter === "unseen" && getVocabItemState(it.id, prog) !== "") return false;
      if (topicLetter && it.l !== topicLetter) return false;
      return vocabItemMatchesQuery(it, topicSearch.trim().toLowerCase());
    });
    const shownTopic = filteredTopic.slice(0, topicCompact ? Math.max(topicLimit, 160) : topicLimit);

    return (
      <div className="sp-container vm-wrap">
        <div className="att-hdr">
          <div className="att-hdr-l">
            <button type="button" className="att-back" onClick={() => navigateHub("hub")} aria-label="Back to Vocab Hub">
              <ArrowLeft size={18} />
            </button>
            <div>
              <h1 className="att-title">{activeTopicMeta.icon} {activeTopicMeta.num}. {activeTopicMeta.name}</h1>
              <div className="att-sub">
                {rawItems.length.toLocaleString()} entries{totalQTopic !== null ? ` · ${totalQTopic.toLocaleString()} PYQs` : ""} ·{" "}
                <b>{knownTopicCount}/{rawItems.length} Known ({rawItems.length ? Math.round((knownTopicCount / rawItems.length) * 100) : 0}%)</b>
              </div>
            </div>
          </div>
        </div>

        <div className="att-chips-row">
          <button
            type="button"
            className={`att-chip ${topicTab === "list" ? "is-on" : ""}`}
            onClick={() => navigateTopic(activeTopicMeta.id, "list")}
          >
            📖 A–Z Study List <span>{rawItems.length}</span>
          </button>
          <button
            type="button"
            className={`att-chip ${topicTab === "flash" ? "is-on" : ""}`}
            onClick={() => navigateTopic(activeTopicMeta.id, "flash")}
          >
            🃏 Flashcard Mode
          </button>
          <button
            type="button"
            className={`att-chip ${topicTab === "quiz" ? "is-on" : ""}`}
            onClick={() => navigateTopic(activeTopicMeta.id, "quiz")}
          >
            🎯 PYQ Practice {totalQTopic !== null && <span>{totalQTopic}</span>}
          </button>
        </div>

        {topicTab === "list" && (
          <>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <div className="mmh-search-box" style={{ flex: 1, minWidth: 220, marginBottom: 0 }}>
                <Search size={15} className="mmh-search-ico" />
                <input
                  type="text"
                  className="mmh-search-input"
                  placeholder="Search word, Hindi/English meaning, similar words..."
                  value={topicSearch}
                  onChange={(e) => { setTopicSearch(e.target.value); setTopicLimit(80); }}
                />
                {topicSearch && (
                  <button type="button" className="mmh-search-clr" onClick={() => setTopicSearch("")}><X size={14} /></button>
                )}
              </div>
              <button
                type="button"
                className={`sp-btn ${topicCompact ? "sp-btn-primary" : ""}`}
                onClick={() => setTopicCompact((v) => !v)}
              >
                <Grid size={14} /> Compact Grid
              </button>
              {!topicCompact && (
                <button
                  type="button"
                  className={`sp-btn ${topicHideMeaning ? "sp-btn-primary" : ""}`}
                  onClick={() => { setTopicHideMeaning((v) => !v); setUnblurredIds(new Set()); }}
                >
                  {topicHideMeaning ? <EyeOff size={14} /> : <Eye size={14} />}
                  {topicHideMeaning ? "Meanings Hidden" : "Hide Meanings"}
                </button>
              )}
            </div>

            <div className="att-chips-row">
              <button type="button" className={`att-chip ${topicFilter === "all" ? "is-on" : ""}`} onClick={() => setTopicFilter("all")}>All <span>{rawItems.length}</span></button>
              <button type="button" className={`att-chip ${topicFilter === "star" ? "is-on" : ""}`} onClick={() => setTopicFilter("star")}>★ 4×+ <span>{starTopicCount}</span></button>
              <button type="button" className={`att-chip ${topicFilter === "revise" ? "is-on" : ""}`} onClick={() => setTopicFilter("revise")}>↺ Revise <span>{reviseTopicCount}</span></button>
              <button type="button" className={`att-chip ${topicFilter === "known" ? "is-on" : ""}`} onClick={() => setTopicFilter("known")}>✓ Known <span>{knownTopicCount}</span></button>
              <button type="button" className={`att-chip ${topicFilter === "unseen" ? "is-on" : ""}`} onClick={() => setTopicFilter("unseen")}>Unseen <span>{rawItems.length - knownTopicCount - reviseTopicCount}</span></button>
            </div>

            <div className="vm-az">
              <button type="button" className={!topicLetter ? "on" : ""} onClick={() => setTopicLetter("")}>All</button>
              {lettersPresent.map((l) => (
                <button key={l} type="button" className={topicLetter === l ? "on" : ""} onClick={() => setTopicLetter(l)}>{l}</button>
              ))}
            </div>

            <div style={{ fontSize: 12, color: "var(--muted)" }}>
              Showing <b>{shownTopic.length}</b> of <b>{filteredTopic.length}</b> matching entries · Tap any word for full Dossier + PYQs + AI Tutor
            </div>

            {topicCompact ? (
              <div className="vm-wgrid">
                {shownTopic.map((it) => {
                  const st = getVocabItemState(it.id, prog);
                  return (
                    <button
                      key={it.id}
                      type="button"
                      className={`vm-wpill ${st === "known" ? "known" : st === "revise" ? "rev" : ""}`}
                      onClick={() => openWordDossier(it)}
                    >
                      <span className="vm-dot" />
                      <span className="vm-wpill-txt"><WordTitle entry={it} /></span>
                      {it.st ? <span className="vm-star" style={{ padding: "1px 5px", fontSize: 9 }}>★</span> : null}
                      {it.r && it.r > 0 ? <span style={{ fontSize: 10, color: "var(--muted)" }}>{it.r}×</span> : null}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div style={{ display: "grid", gap: 8 }}>{renderWordRows(shownTopic)}</div>
            )}

            {shownTopic.length < filteredTopic.length && (
              <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
                <button type="button" className="sp-btn sp-btn-primary" onClick={() => setTopicLimit((n) => n + 80)}>
                  Show Next 80 ({filteredTopic.length - shownTopic.length} left)
                </button>
                <button type="button" className="sp-btn" onClick={() => setTopicLimit(filteredTopic.length + 10)}>
                  Show All {filteredTopic.length}
                </button>
              </div>
            )}
          </>
        )}

        {topicTab === "flash" && (
          <VocabFlashcardPane
            deckSource={rawItems.map((x) => ({ ...x, _tId: activeTopicMeta.id, _tName: activeTopicMeta.name }))}
            prog={prog}
            onToggleItem={handleToggleItem}
          />
        )}

        {topicTab === "quiz" && (
          <div style={{ display: "grid", gap: 12 }}>{renderQuizSections([...activeTopicMeta.quizKeys])}</div>
        )}

        <VocabWordModal
          entry={activePopupEntry}
          byKey={masterIdx.byKey}
          qbank={quiz?.qbank || {}}
          prog={prog}
          hasPrev={Boolean(popupState?.navList && (popupState.navIdx ?? -1) > 0)}
          hasNext={Boolean(popupState?.navList && (popupState.navIdx ?? -1) >= 0 && (popupState.navIdx ?? 0) < popupState.navList.length - 1)}
          onPrev={() => {
            if (!popupState?.navList || (popupState.navIdx ?? 0) <= 0) return;
            const ni = (popupState.navIdx ?? 0) - 1;
            openWordDossier(popupState.navList[ni], popupState.navList, ni);
          }}
          onNext={() => {
            if (!popupState?.navList || (popupState.navIdx ?? 0) >= popupState.navList.length - 1) return;
            const ni = (popupState.navIdx ?? 0) + 1;
            openWordDossier(popupState.navList[ni], popupState.navList, ni);
          }}
          onToggleState={handleToggleEntry}
          onJumpWord={(targetKey, curW) => openWordDossier(targetKey, popupState?.navList, popupState?.navIdx, [...(popupState?.stack || []), curW])}
          stackBackWord={popupState?.stack.length ? popupState.stack[popupState.stack.length - 1] : undefined}
          onPopStack={() => {
            if (!popupState?.stack.length) return;
            const prevW = popupState.stack[popupState.stack.length - 1];
            openWordDossier(prevW, popupState.navList, popupState.navIdx, popupState.stack.slice(0, -1));
          }}
          onLaunchPyqs={(w, qids) => {
            setPopupState(null);
            launchVocabQuiz(`${w} · PYQs`, qids, `Vocab · ${w}`);
          }}
          onClose={() => setPopupState(null)}
        />
      </div>
    );
  }

  // ── MAIN VOCAB HUB VIEWS (/vocab?view=hub|az|star|flash|quiz) ────────────
  const azLettersPresent = Array.from(new Set(masterIdx.list.map((x) => x.l).filter(Boolean))).sort();
  const filteredAz = masterIdx.list.filter((e) => {
    if (azFilter === "star" && !e.st) return false;
    if (azFilter === "known" && getVocabEntryState(e.ids, prog) !== "known") return false;
    if (azFilter === "revise" && getVocabEntryState(e.ids, prog) !== "revise") return false;
    if (azFilter === "unseen" && getVocabEntryState(e.ids, prog) !== "") return false;
    if (azLetter && e.l !== azLetter) return false;
    return vocabItemMatchesQuery(e, azSearch.trim().toLowerCase());
  });
  const shownAz = filteredAz.slice(0, azLimit);

  const starPool = allTaggedWords.filter((x) => x.st && (starTopic === "all" || x._tId === starTopic));
  const starShown = starPool.slice(0, 120);

  const flashDeck = flashTopic === "all" ? allTaggedWords : allTaggedWords.filter((x) => x._tId === flashTopic);
  const hubSearchHits =
    hubSearch.trim().length >= 2
      ? allTaggedWords.filter((it) => vocabItemMatchesQuery(it, hubSearch.trim().toLowerCase())).slice(0, 60)
      : [];

  return (
    <div className="sp-container vm-wrap">
      <div className="vm-hero">
        <div>
          <h1 style={{ margin: "0 0 4px", fontSize: 19, fontWeight: 900 }}>SSC 2025–26 Complete A–Z Vocabulary Matrix</h1>
          <p style={{ margin: 0, fontSize: 12.5, opacity: 0.9 }}>
            Updated till SSC CPO Tier II · {masterIdx.list.length.toLocaleString()} Unique Words · Flashcards · {totalQuizQ.toLocaleString()} PYQs
          </p>
        </div>
        <div className="vm-stats">
          <span className="vm-stat">🔤 {masterIdx.list.length.toLocaleString()} A–Z Words</span>
          <span className="vm-stat">⭐ {totalStar} High-Freq</span>
          <span className="vm-stat">🎯 {totalQuizQ.toLocaleString()} PYQs</span>
          <span className="vm-stat">✓ {knownMasterCount} Known</span>
        </div>
      </div>

      <div className="att-chips-row">
        <button type="button" className={`att-chip ${hubView === "hub" ? "is-on" : ""}`} onClick={() => navigateHub("hub")}>
          <BookOpen size={13} /> All 7 Topics
        </button>
        <button type="button" className={`att-chip ${hubView === "az" ? "is-on" : ""}`} onClick={() => navigateHub("az")}>
          🔤 A–Z Word Directory <span>{masterIdx.list.length.toLocaleString()}</span>
        </button>
        <button type="button" className={`att-chip ${hubView === "star" ? "is-on" : ""}`} onClick={() => navigateHub("star")}>
          <Star size={13} /> High-Freq Words <span>{totalStar}</span>
        </button>
        <button type="button" className={`att-chip ${hubView === "flash" ? "is-on" : ""}`} onClick={() => navigateHub("flash")}>
          <Layers size={13} /> Flashcard Trainer
        </button>
        <button type="button" className={`att-chip ${hubView === "quiz" ? "is-on" : ""}`} onClick={() => navigateHub("quiz")}>
          🎯 All {totalQuizQ.toLocaleString()} PYQs
        </button>
      </div>

      {/* HUB: Global Search + 7 Topics */}
      {hubView === "hub" && (
        <>
          <div className="mmh-search-box" style={{ marginBottom: 0 }}>
            <Search size={15} className="mmh-search-ico" />
            <input
              type="text"
              className="mmh-search-input"
              placeholder="Search across all 5,445 words, idioms, OWS, spelling, homophones, Hindi..."
              value={hubSearch}
              onChange={(e) => setHubSearch(e.target.value)}
            />
            {hubSearch && (
              <button type="button" className="mmh-search-clr" onClick={() => setHubSearch("")}><X size={14} /></button>
            )}
          </div>

          {hubSearch.trim().length >= 2 && (
            <div style={{ display: "grid", gap: 8 }}>
              <div style={{ fontSize: 12, fontWeight: 800, color: "var(--muted)" }}>
                SEARCH MATCHES ({hubSearchHits.length}{hubSearchHits.length === 60 ? "+" : ""})
              </div>
              {hubSearchHits.length ? renderWordRows(hubSearchHits) : (
                <div className="sp-card" style={{ color: "var(--muted)", textAlign: "center" }}>No entries matched.</div>
              )}
            </div>
          )}

          <div className="vm-grid">
            {VOCAB_TOPICS_META.map((m) => {
              const wList = words.topics?.[m.id] || [];
              const knownN = wList.filter((x) => getVocabItemState(x.id, prog) === "known").length;
              const starC = wList.filter((x) => x.st).length;
              const qLabel = m.quizKeys
                .map((sk) => (quiz?.topics?.[sk] ? `${quiz.topics[sk].label}: ${quiz.topics[sk].total}` : ""))
                .filter(Boolean)
                .join(" · ");
              const studyPct = wList.length ? Math.round((knownN / wList.length) * 100) : 0;

              return (
                <div key={m.id} className="sp-card vm-card">
                  <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                    <span className="vm-num">{m.num}</span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: 15, fontWeight: 800 }}>{m.icon} {m.name}</div>
                      <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
                        {wList.length.toLocaleString()} entries · ⭐ {starC} (4×+){qLabel ? ` · ${qLabel}` : ""}
                      </div>
                      <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 3 }}>{m.desc}</div>
                    </div>
                  </div>

                  <div style={{ display: "grid", gap: 4 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, fontWeight: 700 }}>
                      <span>Mastered: {knownN}/{wList.length}</span>
                      <span>{studyPct}%</span>
                    </div>
                    <div className="att-bar-bg" style={{ height: 6 }}>
                      <div className="att-bar-fill is-pass" style={{ width: `${studyPct}%` }} />
                    </div>
                  </div>

                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: "auto" }}>
                    <button type="button" className="sp-btn sp-btn-primary" style={{ padding: "6px 10px", fontSize: 12 }} onClick={() => navigateTopic(m.id, "list")}>
                      📖 A–Z Study List
                    </button>
                    <button type="button" className="sp-btn" style={{ padding: "6px 10px", fontSize: 12 }} onClick={() => navigateTopic(m.id, "flash")}>
                      🃏 Flashcards
                    </button>
                    <button type="button" className="sp-btn" style={{ padding: "6px 10px", fontSize: 12 }} onClick={() => navigateTopic(m.id, "quiz")}>
                      🎯 A–Z Practice
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* A-Z WORD DIRECTORY */}
      {hubView === "az" && (
        <>
          <div className="mmh-search-box" style={{ marginBottom: 0 }}>
            <Search size={15} className="mmh-search-ico" />
            <input
              type="text"
              className="mmh-search-input"
              placeholder="Find any word from A to Z... tap word pill for Dossier, Hindi, PYQs & AI Tutor"
              value={azSearch}
              onChange={(e) => { setAzSearch(e.target.value); setAzLimit(160); }}
            />
            {azSearch && (
              <button type="button" className="mmh-search-clr" onClick={() => setAzSearch("")}><X size={14} /></button>
            )}
          </div>

          <div className="att-chips-row">
            <button type="button" className={`att-chip ${azFilter === "all" ? "is-on" : ""}`} onClick={() => setAzFilter("all")}>All <span>{masterIdx.list.length}</span></button>
            <button type="button" className={`att-chip ${azFilter === "star" ? "is-on" : ""}`} onClick={() => setAzFilter("star")}>★ 4×+ <span>{masterIdx.list.filter((x) => x.st).length}</span></button>
            <button type="button" className={`att-chip ${azFilter === "revise" ? "is-on" : ""}`} onClick={() => setAzFilter("revise")}>↺ Revise <span>{masterIdx.list.filter((x) => getVocabEntryState(x.ids, prog) === "revise").length}</span></button>
            <button type="button" className={`att-chip ${azFilter === "known" ? "is-on" : ""}`} onClick={() => setAzFilter("known")}>✓ Known <span>{knownMasterCount}</span></button>
            <button type="button" className={`att-chip ${azFilter === "unseen" ? "is-on" : ""}`} onClick={() => setAzFilter("unseen")}>Unseen</button>
          </div>

          <div className="vm-az">
            <button type="button" className={!azLetter ? "on" : ""} onClick={() => setAzLetter("")}>All</button>
            {azLettersPresent.map((l) => (
              <button key={l} type="button" className={azLetter === l ? "on" : ""} onClick={() => setAzLetter(l)}>{l}</button>
            ))}
          </div>

          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            Showing <b>{shownAz.length}</b> of <b>{filteredAz.length}</b> A–Z words · Tap any word for meanings, Hindi, similar words, misspellings & PYQs
          </div>

          <div className="vm-wgrid">
            {shownAz.map((it, idx) => {
              const st = getVocabEntryState(it.ids, prog);
              return (
                <button
                  key={it.key}
                  type="button"
                  className={`vm-wpill ${st === "known" ? "known" : st === "revise" ? "rev" : ""}`}
                  onClick={() => openWordDossier(it, shownAz, idx)}
                >
                  <span className="vm-dot" />
                  <span className="vm-wpill-txt"><WordTitle entry={it} /></span>
                  {it.st ? <span className="vm-star" style={{ padding: "1px 5px", fontSize: 9 }}>★</span> : null}
                  {it.r > 0 && <span style={{ fontSize: 10, color: "var(--muted)" }}>{it.r}×</span>}
                </button>
              );
            })}
          </div>

          {shownAz.length < filteredAz.length && (
            <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
              <button type="button" className="sp-btn sp-btn-primary" onClick={() => setAzLimit((n) => n + 160)}>
                Show Next 160 ({filteredAz.length - shownAz.length} left)
              </button>
              <button type="button" className="sp-btn" onClick={() => setAzLimit(filteredAz.length + 10)}>
                Show All {filteredAz.length}
              </button>
            </div>
          )}
        </>
      )}

      {/* HIGH-FREQ WORDS */}
      {hubView === "star" && (
        <>
          <div className="att-banner is-warn">
            <Sparkles size={18} style={{ color: "var(--amber)", flexShrink: 0 }} />
            <div>
              <b>Golden Star High-Frequency Vocabulary (Asked 4× or more in SSC 2025–26)</b> · Revise these {starPool.length} high-priority items first.
            </div>
          </div>

          <div className="att-chips-row">
            <button type="button" className={`att-chip ${starTopic === "all" ? "is-on" : ""}`} onClick={() => setStarTopic("all")}>All Topics <span>{totalStar}</span></button>
            {VOCAB_TOPICS_META.map((m) => (
              <button key={m.id} type="button" className={`att-chip ${starTopic === m.id ? "is-on" : ""}`} onClick={() => setStarTopic(m.id)}>
                {m.icon} {m.name} <span>{(words.topics?.[m.id] || []).filter((x) => x.st).length}</span>
              </button>
            ))}
          </div>

          <div style={{ display: "grid", gap: 8 }}>{renderWordRows(starShown)}</div>
        </>
      )}

      {/* FLASHCARD TRAINER */}
      {hubView === "flash" && (
        <>
          <div className="att-chips-row">
            <button type="button" className={`att-chip ${flashTopic === "all" ? "is-on" : ""}`} onClick={() => setFlashTopic("all")}>All Topics <span>{allTaggedWords.length}</span></button>
            {VOCAB_TOPICS_META.map((m) => (
              <button key={m.id} type="button" className={`att-chip ${flashTopic === m.id ? "is-on" : ""}`} onClick={() => setFlashTopic(m.id)}>
                {m.icon} {m.name} <span>{(words.topics?.[m.id] || []).length}</span>
              </button>
            ))}
          </div>
          <VocabFlashcardPane
            deckSource={flashDeck}
            prog={prog}
            initialFilter={flashTopic === "all" ? "star" : "all"}
            onToggleItem={handleToggleItem}
          />
        </>
      )}

      {/* ALL PYQS */}
      {hubView === "quiz" && (
        <div style={{ display: "grid", gap: 12 }}>
          {renderQuizSections(["syn", "ant", "ows", "spell", "idiom", "homophone", "homonym", "phrasal"])}
        </div>
      )}

      <VocabWordModal
        entry={activePopupEntry}
        byKey={masterIdx.byKey}
        qbank={quiz?.qbank || {}}
        prog={prog}
        hasPrev={Boolean(popupState?.navList && (popupState.navIdx ?? -1) > 0)}
        hasNext={Boolean(popupState?.navList && (popupState.navIdx ?? -1) >= 0 && (popupState.navIdx ?? 0) < popupState.navList.length - 1)}
        onPrev={() => {
          if (!popupState?.navList || (popupState.navIdx ?? 0) <= 0) return;
          const ni = (popupState.navIdx ?? 0) - 1;
          openWordDossier(popupState.navList[ni], popupState.navList, ni);
        }}
        onNext={() => {
          if (!popupState?.navList || (popupState.navIdx ?? 0) >= popupState.navList.length - 1) return;
          const ni = (popupState.navIdx ?? 0) + 1;
          openWordDossier(popupState.navList[ni], popupState.navList, ni);
        }}
        onToggleState={handleToggleEntry}
        onJumpWord={(targetKey, curW) => openWordDossier(targetKey, popupState?.navList, popupState?.navIdx, [...(popupState?.stack || []), curW])}
        stackBackWord={popupState?.stack.length ? popupState.stack[popupState.stack.length - 1] : undefined}
        onPopStack={() => {
          if (!popupState?.stack.length) return;
          const prevW = popupState.stack[popupState.stack.length - 1];
          openWordDossier(prevW, popupState.navList, popupState.navIdx, popupState.stack.slice(0, -1));
        }}
        onLaunchPyqs={(w, qids) => {
          setPopupState(null);
          launchVocabQuiz(`${w} · PYQs`, qids, `Vocab · ${w}`);
        }}
        onClose={() => setPopupState(null)}
      />
    </div>
  );
}

export default function VocabPage() {
  return (
    <Suspense fallback={<div className="sp-container">Loading Vocab Matrix...</div>}>
      <VocabMatrixInner />
    </Suspense>
  );
}
