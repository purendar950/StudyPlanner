"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  Calculator,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Crown,
  Edit3,
  Folder,
  FolderInput,
  FolderOpen,
  Globe,
  Layers,
  List,
  Lock,
  Play,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  SquareCheck,
  Trash2,
  X,
} from "lucide-react";
import { apiJson } from "@/lib/api";
import { getLocalProfile } from "@/lib/supabase";
import type { LangText, QuizQuestion } from "@/lib/types";
import { MathText, pickImg, pickLang } from "@/components/MathText";
import { AiTutorModal } from "@/components/ai/AiTutorModal";
import { useAiShortLabel } from "@/components/ai/FreeAiProviderStrip";
import { SavedAttemptModal, type SavedFlatItem } from "@/components/SavedAttemptModal";

interface SavedTree {
  paid: boolean;
  limit: number;
  total: number;
  visible: number;
  folders: Array<[number, string, string]>;
  items: Array<{ fid: number; quid: string; saved_at: string }>;
}

const ALL_SUB = "__ALL_SUBJECTS__";
const ALL_TOP = "__ALL_TOPICS__";
const LETTERS = ["A", "B", "C", "D"];

function subjectColor(sub: string): string {
  const u = sub.toUpperCase();
  if (u.includes("MATH") || u.includes("QUANT")) return "#2563eb";
  if (u.includes("REASON")) return "#7c3aed";
  if (u === "GK" || u === "GS" || u.includes("GENERAL")) return "#d97706";
  if (u.includes("ENGLISH")) return "#059669";
  if (u.includes("SCIEN")) return "#0d9488";
  if (u.includes("COMP")) return "#0891b2";
  if (u.includes("HINDI")) return "#dc2626";
  return "#64748b";
}

function SubjectGlyph({ sub }: { sub: string }) {
  const u = sub.toUpperCase();
  if (u.includes("MATH") || u.includes("QUANT")) return <Calculator size={20} />;
  if (u.includes("COMP")) return <Cpu size={20} />;
  if (u.includes("ENGLISH") || u.includes("HINDI")) return <BookOpen size={20} />;
  return <Folder size={20} />;
}

function SavedLibraryInner() {
  const router = useRouter();
  const sp = useSearchParams();

  const routeSub = sp.get("sub") || "";
  const routeTopic = sp.get("topic") || "";
  const routeView = sp.get("view") === "focus" ? "focus" : "list";
  const pageMode: "subjects" | "topics" | "questions" =
    routeSub === ALL_SUB || (routeSub && routeTopic)
      ? "questions"
      : routeSub
        ? "topics"
        : "subjects";

  const [tree, setTree] = useState<SavedTree | null>(null);
  const [questions, setQuestions] = useState<Record<string, QuizQuestion>>({});
  // C1: quids whose answers the server withheld (source test not finished yet)
  const [withheldSet, setWithheldSet] = useState<Set<string>>(new Set());
  const [loadingTree, setLoadingTree] = useState(true);
  const [hydrating, setHydrating] = useState(false);
  const [err, setErr] = useState("");
  const [authNeeded, setAuthNeeded] = useState(false);

  const [lang, setLang] = useState<"en" | "hi" | "bilingual">("en");
  const [reattemptMode, setReattemptMode] = useState(false);
  const [pickedAns, setPickedAns] = useState<Record<string, string>>({});
  const [topicSearch, setTopicSearch] = useState("");
  const [focusIdx, setFocusIdx] = useState(0);

  // Selection / management state
  const [selectMode, setSelectMode] = useState(false);
  const [selectedQuids, setSelectedQuids] = useState<Set<string>>(new Set());
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveSub, setMoveSub] = useState("Maths");
  const [moveTopic, setMoveTopic] = useState("General");
  const [renameModal, setRenameModal] = useState<{
    action: "rename" | "rename_subject";
    subject: string;
    topic?: string;
    newSubject: string;
    newTopic: string;
  } | null>(null);

  const [attemptModalOpen, setAttemptModalOpen] = useState(false);
  const [aiTarget, setAiTarget] = useState<{ q: QuizQuestion; num: number } | null>(null);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    body: string;
    confirmLabel: string;
    onConfirm: () => void;
  } | null>(null);
  const [toast, setToast] = useState("");
  const aiShortLabel = useAiShortLabel();

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? "" : cur)), 2500);
  };

  const navigateSaved = useCallback(
    (sub?: string, topic?: string, view?: "list" | "focus") => {
      const p = new URLSearchParams();
      if (sub) p.set("sub", sub);
      if (topic) p.set("topic", topic);
      if (view === "focus") p.set("view", "focus");
      const qs = p.toString();
      router.push(qs ? `/saved?${qs}` : "/saved");
    },
    [router]
  );

  const hydrateQuids = useCallback(async (quids: string[]) => {
    const missing = quids.filter((q) => {
      if (questions[q]) return false;
      try {
        const cached = sessionStorage.getItem(`spq_${q}`);
        if (cached) return false;
      } catch {}
      return true;
    });

    // Load any already in sessionStorage immediately
    const fromSs: Record<string, QuizQuestion> = {};
    quids.forEach((q) => {
      if (!questions[q]) {
        try {
          const cached = sessionStorage.getItem(`spq_${q}`);
          if (cached) fromSs[q] = JSON.parse(cached) as QuizQuestion;
        } catch {}
      }
    });
    if (Object.keys(fromSs).length) {
      setQuestions((prev) => ({ ...prev, ...fromSs }));
    }

    if (!missing.length) return;
    setHydrating(true);
    try {
      for (let i = 0; i < missing.length; i += 60) {
        const chunk = missing.slice(i, i + 60);
        const res = await apiJson<{
          questions: Record<string, QuizQuestion>;
          answersWithheld?: string[];
        }>("/saved/questions", {
          method: "POST",
          body: JSON.stringify({ quids: chunk }),
        });
        const got = res.questions || {};
        const withheld = res.answersWithheld || [];
        if (withheld.length) {
          setWithheldSet((prev) => {
            const next = new Set(prev);
            withheld.forEach((q) => next.add(q));
            return next;
          });
        }
        Object.entries(got).forEach(([k, v]) => {
          try {
            sessionStorage.setItem(`spq_${k}`, JSON.stringify(v));
          } catch {}
        });
        setQuestions((prev) => ({ ...prev, ...got }));
      }
    } catch {
      // non-fatal; partial gaps remain clean
    } finally {
      setHydrating(false);
    }
  }, [questions]);

  const loadTree = useCallback(async () => {
    const prof = getLocalProfile();
    if (!prof?.id) {
      setAuthNeeded(true);
      setLoadingTree(false);
      return;
    }
    setAuthNeeded(false);
    setLoadingTree(true);
    setErr("");
    try {
      const d = await apiJson<SavedTree>("/saved/tree");
      setTree(d);
    } catch (e: unknown) {
      const status = (e as { status?: number })?.status;
      if (status === 401) setAuthNeeded(true);
      else setErr(e instanceof Error ? e.message : "Failed to load saved questions");
    } finally {
      setLoadingTree(false);
    }
  }, []);

  useEffect(() => {
    loadTree();
    const onProf = () => loadTree();
    window.addEventListener("spProfileUpdated", onProf);
    return () => window.removeEventListener("spProfileUpdated", onProf);
  }, [loadTree]);

  const folderMap = useMemo(() => {
    const map = new Map<number, { subject: string; topic: string }>();
    (tree?.folders || []).forEach(([fid, subject, topic]) => {
      map.set(fid, { subject, topic });
    });
    return map;
  }, [tree]);

  const subjectsTree = useMemo(() => {
    const subs = new Map<
      string,
      {
        name: string;
        count: number;
        topics: Array<{ name: string; fid: number; quids: string[]; count: number }>;
      }
    >();
    (tree?.items || []).forEach((it) => {
      const f = folderMap.get(it.fid);
      if (!f) return;
      let s = subs.get(f.subject);
      if (!s) {
        s = { name: f.subject, count: 0, topics: [] };
        subs.set(f.subject, s);
      }
      let t = s.topics.find((x) => x.name === f.topic);
      if (!t) {
        t = { name: f.topic, fid: it.fid, quids: [], count: 0 };
        s.topics.push(t);
      }
      t.quids.push(it.quid);
      t.count += 1;
      s.count += 1;
    });
    const list = Array.from(subs.values()).sort((a, b) => a.name.localeCompare(b.name));
    list.forEach((s) => s.topics.sort((a, b) => a.name.localeCompare(b.name)));
    return list;
  }, [tree, folderMap]);

  const allFlatEntries = useMemo(() => {
    const out: Array<{ quid: string; subject: string; topic: string; saved_at: string }> = [];
    (tree?.items || []).forEach((it) => {
      const f = folderMap.get(it.fid);
      if (f) out.push({ quid: it.quid, subject: f.subject, topic: f.topic, saved_at: it.saved_at });
    });
    return out;
  }, [tree, folderMap]);

  const viewEntries = useMemo(() => {
    if (pageMode !== "questions") return [];
    if (routeSub === ALL_SUB) return allFlatEntries;
    if (routeTopic === ALL_TOP) return allFlatEntries.filter((e) => e.subject === routeSub);
    return allFlatEntries.filter((e) => e.subject === routeSub && e.topic === routeTopic);
  }, [pageMode, routeSub, routeTopic, allFlatEntries]);

  useEffect(() => {
    if (pageMode === "questions" && viewEntries.length > 0) {
      hydrateQuids(viewEntries.map((x) => x.quid));
      setFocusIdx(0);
    }
    setSelectMode(false);
    setSelectedQuids(new Set());
  }, [pageMode, routeSub, routeTopic, viewEntries.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const openAttemptModal = async () => {
    if (!allFlatEntries.length) return;
    await hydrateQuids(allFlatEntries.map((x) => x.quid));
    setAttemptModalOpen(true);
  };

  const allHydratedFlat: SavedFlatItem[] = useMemo(() => {
    // C1: only questions whose answers were revealed can be scored in the
    // client-side saved-custom mock; withheld ones are excluded.
    return allFlatEntries
      .filter((e) => questions[e.quid] && !withheldSet.has(e.quid) && String(questions[e.quid].answer || "") !== "")
      .map((e) => ({ quid: e.quid, subject: e.subject, topic: e.topic, q: questions[e.quid] }));
  }, [allFlatEntries, questions, withheldSet]);

  const unsaveBulk = async (quids: string[]) => {
    if (!quids.length) return;
    await apiJson("/saved/remove", { method: "POST", body: JSON.stringify({ quids }) });
    const drop = new Set(quids);
    setTree((prev) =>
      prev
        ? {
            ...prev,
            total: Math.max(0, prev.total - quids.length),
            items: prev.items.filter((i) => !drop.has(i.quid)),
          }
        : prev
    );
    setSelectedQuids(new Set());
    setSelectMode(false);
    showToast(`Removed ${quids.length} question${quids.length === 1 ? "" : "s"}`);
  };

  const handleMoveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const quids = Array.from(selectedQuids);
    if (!quids.length) return;
    await apiJson("/saved/move", {
      method: "POST",
      body: JSON.stringify({ quids, subject: moveSub.trim() || "General", topic: moveTopic.trim() || "Misc" }),
    });
    setMoveOpen(false);
    setSelectMode(false);
    setSelectedQuids(new Set());
    showToast(`Moved ${quids.length} question${quids.length === 1 ? "" : "s"}`);
    await loadTree();
  };

  const handleFolderAction = async (payload: {
    action: "rename" | "rename_subject" | "delete" | "delete_subject";
    subject: string;
    topic?: string;
    new_subject?: string;
    new_topic?: string;
  }) => {
    await apiJson("/saved/folder", { method: "POST", body: JSON.stringify(payload) });
    setRenameModal(null);
    await loadTree();
    if (payload.action === "delete_subject" && routeSub === payload.subject) navigateSaved();
    if (payload.action === "delete" && routeSub === payload.subject && routeTopic === payload.topic) {
      navigateSaved(payload.subject);
    }
    showToast("Updated folder");
  };

  if (loadingTree) {
    return (
      <div className="sp-container">
        <div className="sp-card" style={{ padding: 28, textAlign: "center" }}>
          Loading your Saved Questions library...
        </div>
      </div>
    );
  }

  if (authNeeded) {
    return (
      <div className="sp-container">
        <div className="sp-card" style={{ maxWidth: 460, margin: "40px auto", textAlign: "center", display: "grid", gap: 12 }}>
          <Bookmark size={36} style={{ margin: "0 auto", color: "var(--primary)" }} />
          <h2 style={{ margin: 0 }}>Login Required</h2>
          <p style={{ margin: 0, color: "var(--muted)", fontSize: 13.5 }}>
            Sign in to view and revise your Saved Questions organized by Subject and Topic.
          </p>
          <button
            type="button"
            className="sp-btn sp-btn-primary"
            onClick={() => window.dispatchEvent(new Event("spOpenAuth"))}
          >
            Login / Sign Up
          </button>
        </div>
      </div>
    );
  }

  const activeSubjectObj = subjectsTree.find((s) => s.name === routeSub) || null;
  const hiddenCount = tree ? Math.max(0, tree.total - tree.visible) : 0;

  return (
    <div className="sp-container sv-wrap">
      {/* Header */}
      <div className="sv-hdr no-print">
        <div className="sv-hdr-l">
          <button
            type="button"
            className="att-back"
            aria-label="Back"
            onClick={() => {
              if (pageMode === "questions") {
                if (routeSub === ALL_SUB) navigateSaved();
                else navigateSaved(routeSub);
              } else if (pageMode === "topics") {
                navigateSaved();
              } else {
                router.push("/");
              }
            }}
          >
            <ArrowLeft size={18} />
          </button>
          <div style={{ minWidth: 0 }}>
            <h1 className="att-title">
              {pageMode === "subjects"
                ? "Saved Questions"
                : pageMode === "topics"
                  ? routeSub
                  : routeTopic === ALL_TOP
                    ? routeSub === ALL_SUB
                      ? "All Saved Questions"
                      : `${routeSub} · All Topics`
                    : routeTopic}
            </h1>
            {tree && (
              <div className="att-sub">
                {tree.total} / {tree.limit} saved ({tree.paid ? "Pro" : "Free"} limit)
              </div>
            )}
          </div>
        </div>

        <div className="sv-hdr-acts">
          {allFlatEntries.length > 0 && (
            <button type="button" className="sp-btn sp-btn-primary" onClick={openAttemptModal}>
              <Play size={14} /> Attempt as Test
            </button>
          )}
          {pageMode === "questions" && (
            <>
              <button
                type="button"
                className="sp-btn"
                onClick={() => setLang((l) => (l === "en" ? "hi" : l === "hi" ? "bilingual" : "en"))}
              >
                <Globe size={14} /> {lang.toUpperCase()}
              </button>
              <button type="button" className="sp-btn" onClick={() => window.print()}>
                <Printer size={14} /> Save PDF
              </button>
            </>
          )}
          <button type="button" className="sp-btn" onClick={loadTree} title="Refresh">
            <RefreshCw size={14} />
          </button>
        </div>
      </div>

      {/* Breadcrumb */}
      {pageMode !== "subjects" && (
        <div className="sv-crumb no-print">
          <button type="button" onClick={() => navigateSaved()}>Saved Questions</button>
          {routeSub && routeSub !== ALL_SUB && (
            <>
              <span>›</span>
              <button type="button" onClick={() => navigateSaved(routeSub)}>{routeSub}</button>
            </>
          )}
          {pageMode === "questions" && (
            <>
              <span>›</span>
              <b>{routeSub === ALL_SUB ? "All Subjects" : routeTopic === ALL_TOP ? "All Topics" : routeTopic}</b>
            </>
          )}
        </div>
      )}

      {err && <div className="sp-card" style={{ color: "var(--rose)" }}>{err}</div>}

      {/* Free limit banner */}
      {tree && !tree.paid && tree.total >= tree.limit && (
        <div className="att-banner is-warn no-print">
          <Crown size={18} style={{ color: "var(--amber)", flexShrink: 0 }} />
          <div style={{ flex: 1 }}>
            <b>Free plan limit reached ({tree.limit} / {tree.limit}).</b>{" "}
            <span>
              {hiddenCount > 0
                ? `Only your latest ${tree.limit} questions are shown (${hiddenCount} more waiting). `
                : "You cannot save additional questions. "}
              Upgrade to Pro for unlimited saved questions.
            </span>
          </div>
        </div>
      )}

      {/* 1. SUBJECTS VIEW */}
      {pageMode === "subjects" && (
        <>
          {subjectsTree.length === 0 ? (
            <div className="sp-card" style={{ textAlign: "center", padding: 36, display: "grid", gap: 10 }}>
              <Bookmark size={36} style={{ margin: "0 auto", color: "var(--muted)" }} />
              <h3 style={{ margin: 0 }}>No saved questions yet</h3>
              <p style={{ margin: 0, color: "var(--muted)", fontSize: 13.5 }}>
                Tap <b>Save</b> on any question inside a test or practice session to organize it by Subject & Topic here.
              </p>
            </div>
          ) : (
            <div className="sv-grid">
              {/* All Subjects special card */}
              <div className="sp-card sv-folder-card is-all" onClick={() => navigateSaved(ALL_SUB, ALL_TOP)}>
                <div className="sv-folder-ico" style={{ background: "color-mix(in srgb, #198754 14%, transparent)", color: "#198754" }}>
                  <Layers size={20} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="sv-folder-name">All Subjects</div>
                  <div className="sv-folder-sub">{tree?.visible || 0} questions · Revise everything together</div>
                </div>
                <ChevronRight size={17} style={{ color: "var(--muted)" }} />
              </div>

              {subjectsTree.map((sub) => {
                const col = subjectColor(sub.name);
                return (
                  <div key={sub.name} className="sp-card sv-folder-card" onClick={() => navigateSaved(sub.name)}>
                    <div className="sv-folder-ico" style={{ background: `color-mix(in srgb, ${col} 15%, transparent)`, color: col }}>
                      <SubjectGlyph sub={sub.name} />
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="sv-folder-name">{sub.name}</div>
                      <div className="sv-folder-sub">
                        {sub.topics.length} {sub.topics.length === 1 ? "topic" : "topics"} · {sub.count} Qs
                      </div>
                    </div>
                    <div className="sv-folder-acts" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="sv-mini-btn"
                        title="Rename / Merge Subject"
                        onClick={() =>
                          setRenameModal({
                            action: "rename_subject",
                            subject: sub.name,
                            newSubject: sub.name,
                            newTopic: "",
                          })
                        }
                      >
                        <Edit3 size={13} />
                      </button>
                      <button
                        type="button"
                        className="sv-mini-btn is-danger"
                        title="Delete Subject"
                        onClick={() =>
                          setConfirmState({
                            title: "Delete Subject?",
                            body: `Delete subject "${sub.name}" and all ${sub.count} saved questions inside?`,
                            confirmLabel: "Delete Subject",
                            onConfirm: () => {
                              setConfirmState(null);
                              handleFolderAction({ action: "delete_subject", subject: sub.name });
                            },
                          })
                        }
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* 2. TOPICS VIEW */}
      {pageMode === "topics" && activeSubjectObj && (
        <>
          <div className="mmh-search-box no-print" style={{ marginBottom: 0 }}>
            <Search size={15} className="mmh-search-ico" />
            <input
              type="text"
              className="mmh-search-input"
              placeholder={`Search topics in ${activeSubjectObj.name}...`}
              value={topicSearch}
              onChange={(e) => setTopicSearch(e.target.value)}
            />
            {topicSearch && (
              <button type="button" className="mmh-search-clr" onClick={() => setTopicSearch("")}>
                <X size={14} />
              </button>
            )}
          </div>

          <div className="sv-grid">
            <div className="sp-card sv-folder-card is-all" onClick={() => navigateSaved(activeSubjectObj.name, ALL_TOP)}>
              <div className="sv-folder-ico" style={{ background: "color-mix(in srgb, #198754 14%, transparent)", color: "#198754" }}>
                <Layers size={20} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="sv-folder-name">All Topics in {activeSubjectObj.name}</div>
                <div className="sv-folder-sub">{activeSubjectObj.count} questions combined</div>
              </div>
              <ChevronRight size={17} style={{ color: "var(--muted)" }} />
            </div>

            {activeSubjectObj.topics
              .filter((t) => !topicSearch.trim() || t.name.toLowerCase().includes(topicSearch.trim().toLowerCase()))
              .map((t) => (
                <div
                  key={t.fid}
                  className="sp-card sv-folder-card"
                  onClick={() => navigateSaved(activeSubjectObj.name, t.name)}
                >
                  <div className="sv-folder-ico" style={{ background: "color-mix(in srgb, var(--primary) 14%, transparent)", color: "var(--primary)" }}>
                    <FolderOpen size={20} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="sv-folder-name">{t.name}</div>
                    <div className="sv-folder-sub">{t.count} {t.count === 1 ? "question" : "questions"}</div>
                  </div>
                  <div className="sv-folder-acts" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="sv-mini-btn"
                      title="Rename / Move Topic"
                      onClick={() =>
                        setRenameModal({
                          action: "rename",
                          subject: activeSubjectObj.name,
                          topic: t.name,
                          newSubject: activeSubjectObj.name,
                          newTopic: t.name,
                        })
                      }
                    >
                      <Edit3 size={13} />
                    </button>
                    <button
                      type="button"
                      className="sv-mini-btn is-danger"
                      title="Delete Topic"
                      onClick={() =>
                        setConfirmState({
                          title: "Delete Topic?",
                          body: `Delete topic "${t.name}" and its ${t.count} saved questions?`,
                          confirmLabel: "Delete Topic",
                          onConfirm: () => {
                            setConfirmState(null);
                            handleFolderAction({ action: "delete", subject: activeSubjectObj.name, topic: t.name });
                          },
                        })
                      }
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
          </div>
        </>
      )}

      {/* 3. QUESTIONS VIEW (List / Focus / Reattempt / Select & Move / Ask AI) */}
      {pageMode === "questions" && (
        <>
          <div className="sv-toolbar no-print">
            <div className="sv-seg">
              <button
                type="button"
                className={routeView === "list" ? "is-on" : ""}
                onClick={() => navigateSaved(routeSub, routeTopic, "list")}
              >
                <List size={14} /> List View
              </button>
              <button
                type="button"
                className={routeView === "focus" ? "is-on" : ""}
                onClick={() => navigateSaved(routeSub, routeTopic, "focus")}
              >
                <Layers size={14} /> Focus Mode
              </button>
            </div>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <button
                type="button"
                className={`sp-btn ${reattemptMode ? "sp-btn-primary" : ""}`}
                onClick={() => {
                  setReattemptMode((v) => !v);
                  setPickedAns({});
                }}
              >
                <RotateCcw size={14} /> {reattemptMode ? "Reattempting (Hide Ans)" : "Reattempt Mode"}
              </button>
              <button
                type="button"
                className={`sp-btn ${selectMode ? "sp-btn-primary" : ""}`}
                onClick={() => {
                  setSelectMode((v) => !v);
                  setSelectedQuids(new Set());
                }}
              >
                <SquareCheck size={14} /> {selectMode ? "Cancel Select" : "Select"}
              </button>
            </div>
          </div>

          {selectMode && (
            <div className="sv-ctxbar no-print">
              <span><b>{selectedQuids.size}</b> selected</span>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="sp-btn"
                  onClick={() => {
                    if (selectedQuids.size === viewEntries.length) setSelectedQuids(new Set());
                    else setSelectedQuids(new Set(viewEntries.map((x) => x.quid)));
                  }}
                >
                  {selectedQuids.size === viewEntries.length ? "Unselect All" : "Select All"}
                </button>
                <button
                  type="button"
                  className="sp-btn"
                  disabled={!selectedQuids.size}
                  onClick={() => {
                    setMoveSub(routeSub !== ALL_SUB ? routeSub : "Maths");
                    setMoveTopic(routeTopic !== ALL_TOP ? routeTopic : "General");
                    setMoveOpen(true);
                  }}
                >
                  <FolderInput size={14} /> Move / Merge
                </button>
                <button
                  type="button"
                  className="sp-btn"
                  style={{ color: "var(--rose)" }}
                  disabled={!selectedQuids.size}
                  onClick={() =>
                    setConfirmState({
                      title: "Delete Saved Questions?",
                      body: `Delete ${selectedQuids.size} selected saved questions?`,
                      confirmLabel: "Delete",
                      onConfirm: () => {
                        setConfirmState(null);
                        unsaveBulk(Array.from(selectedQuids));
                      },
                    })
                  }
                >
                  <Trash2 size={14} /> Delete
                </button>
              </div>
            </div>
          )}

          {hydrating && (
            <div className="sp-card no-print" style={{ padding: 14, fontSize: 13, color: "var(--muted)" }}>
              Fetching question bank content from Backblaze B2...
            </div>
          )}

          {routeView === "focus" && viewEntries.length > 0 && (
            <div className="sv-focus-pal no-print">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 8 }}>
                <span style={{ fontSize: 12.5, fontWeight: 700 }}>
                  Focus Question {focusIdx + 1} of {viewEntries.length}
                </span>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className="sp-btn"
                    disabled={focusIdx === 0}
                    onClick={() => setFocusIdx((i) => Math.max(0, i - 1))}
                  >
                    <ChevronLeft size={14} /> Prev
                  </button>
                  <button
                    type="button"
                    className="sp-btn"
                    disabled={focusIdx >= viewEntries.length - 1}
                    onClick={() => setFocusIdx((i) => Math.min(viewEntries.length - 1, i + 1))}
                  >
                    Next <ChevronRight size={14} />
                  </button>
                </div>
              </div>
              <div className="sv-pal-dots">
                {viewEntries.map((it, i) => (
                  <button
                    key={it.quid}
                    type="button"
                    className={`sv-pal-dot ${i === focusIdx ? "is-cur" : ""}`}
                    onClick={() => setFocusIdx(i)}
                  >
                    {i + 1}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div style={{ display: "grid", gap: 12 }}>
            {(routeView === "focus" ? viewEntries.slice(focusIdx, focusIdx + 1) : viewEntries).map((it, localIdx) => {
              const qIdxDisplay = routeView === "focus" ? focusIdx + 1 : localIdx + 1;
              const q = questions[it.quid];
              const isSelected = selectedQuids.has(it.quid);
              const qWithId: QuizQuestion | null = q
                ? { ...q, id: it.quid, quid: it.quid, subject: it.subject, topic: it.topic }
                : null;
              const userPick = pickedAns[it.quid];
              const isWithheld = withheldSet.has(it.quid) || !String(q?.answer || "");
              const ansStr = q && !isWithheld ? String(q.answer || "1") : "1";
              const showSol = (!reattemptMode || Boolean(userPick)) && !isWithheld;

              if (!qWithId) {
                return (
                  <div key={it.quid} className="sp-card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontSize: 13, color: "var(--muted)" }}>
                      {hydrating ? `Loading ${it.quid}...` : `Question ${it.quid} (${it.subject} • ${it.topic})`}
                    </span>
                    <button type="button" className="sp-btn" onClick={() => unsaveBulk([it.quid])}>Remove</button>
                  </div>
                );
              }

              return (
                <div
                  key={it.quid}
                  className={`sp-card sv-qcard ${isSelected ? "is-selected" : ""}`}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      {selectMode && (
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => {
                            const next = new Set(selectedQuids);
                            if (next.has(it.quid)) next.delete(it.quid);
                            else next.add(it.quid);
                            setSelectedQuids(next);
                          }}
                          style={{ width: 17, height: 17, cursor: "pointer" }}
                        />
                      )}
                      <span className="sp-badge sp-badge-new">Q{qIdxDisplay} · {it.quid}</span>
                      <span className="sp-badge sp-badge-free">{it.subject} • {it.topic}</span>
                    </div>

                    <div className="no-print" style={{ display: "flex", gap: 8 }}>
                      <button
                        type="button"
                        className="sp-btn ai-trigger-btn"
                        style={{ padding: "5px 10px", fontSize: 12 }}
                        onClick={() => setAiTarget({ q: qWithId, num: qIdxDisplay })}
                      >
                        <Sparkles size={13} /> Ask AI · {aiShortLabel}
                      </button>
                      <button
                        type="button"
                        className="sp-btn"
                        style={{ padding: "5px 10px", fontSize: 12 }}
                        onClick={() => {
                          setSelectedQuids(new Set([it.quid]));
                          setMoveSub(it.subject);
                          setMoveTopic(it.topic);
                          setMoveOpen(true);
                        }}
                      >
                        <FolderInput size={13} /> Move
                      </button>
                      <button
                        type="button"
                        className="sp-btn"
                        style={{ padding: "5px 10px", fontSize: 12, color: "var(--rose)" }}
                        onClick={() => unsaveBulk([it.quid])}
                      >
                        <Trash2 size={13} /> Remove
                      </button>
                    </div>
                  </div>

                  <div>
                    <MathText html={pickLang(qWithId.question, lang)} />
                    {pickImg(qWithId.question_image, lang) && (
                      <img src={pickImg(qWithId.question_image, lang)} alt="Question" className="sp-q-img" loading="lazy" />
                    )}
                  </div>

                  <div style={{ display: "grid", gap: 7 }}>
                    {(["1", "2", "3", "4"] as const).map((k, oi) => {
                      const optData = qWithId[`option_${k}` as keyof QuizQuestion] as LangText | undefined;
                      const optImg = pickImg(qWithId[`option_image_${k}` as keyof QuizQuestion] as LangText | string | undefined, lang);
                      const isRight = k === ansStr;
                      const isPicked = userPick === k;
                      let bg = "var(--surface-2)";
                      let bd = "1px solid var(--border)";
                      if (showSol) {
                        if (isRight) {
                          bg = "color-mix(in srgb, var(--emerald) 14%, var(--surface-2))";
                          bd = "1px solid var(--emerald)";
                        } else if (reattemptMode && isPicked) {
                          bg = "color-mix(in srgb, var(--rose) 14%, var(--surface-2))";
                          bd = "1px solid var(--rose)";
                        }
                      }
                      return (
                        <button
                          key={k}
                          type="button"
                          disabled={!reattemptMode || Boolean(userPick)}
                          onClick={() => setPickedAns((prev) => ({ ...prev, [it.quid]: k }))}
                          style={{
                            display: "flex",
                            alignItems: "flex-start",
                            gap: 10,
                            textAlign: "left",
                            padding: "9px 12px",
                            borderRadius: 10,
                            border: bd,
                            background: bg,
                            color: "var(--text)",
                            cursor: reattemptMode && !userPick ? "pointer" : "default",
                          }}
                        >
                          <b style={{ flexShrink: 0 }}>{LETTERS[oi]}.</b>
                          <div style={{ flex: 1 }}>
                            <MathText html={pickLang(optData, lang)} />
                            {optImg && <img src={optImg} alt={`Option ${LETTERS[oi]}`} className="sp-opt-img" loading="lazy" />}
                          </div>
                          {showSol && isRight && <Check size={15} style={{ color: "var(--emerald)", flexShrink: 0 }} />}
                        </button>
                      );
                    })}
                  </div>

                  {showSol && (
                    <div className="sol-box" style={{ marginTop: 2 }}>
                      <div style={{ fontWeight: 800, marginBottom: 6, display: "flex", alignItems: "center", gap: 6, color: "var(--emerald)" }}>
                        <CheckCircle2 size={15} /> Correct Option: {LETTERS[Number(ansStr) - 1] || ansStr}
                      </div>
                      <MathText html={pickLang(qWithId.solution_text, lang)} />
                      {pickImg(qWithId.solution_image, lang) && (
                        <img src={pickImg(qWithId.solution_image, lang)} alt="Solution" className="sp-q-img" loading="lazy" />
                      )}
                    </div>
                  )}
                  {isWithheld && q && (
                    <div className="sol-box" style={{ marginTop: 2, display: "flex", alignItems: "center", gap: 8, color: "var(--muted)" }}>
                      <Lock size={14} />
                      <span style={{ fontSize: 13 }}>
                        Answer &amp; solution are locked — finish the source test (or your live practice attempt) to unlock them here.
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Move / Merge Questions Modal */}
      {moveOpen && (
        <div className="ai-pop-overlay" onClick={(e) => { if (e.target === e.currentTarget) setMoveOpen(false); }}>
          <form onSubmit={handleMoveSubmit} className="ai-set-card">
            <div className="ai-pop-head">
              <div className="ai-pop-title">Move {selectedQuids.size} Question{selectedQuids.size === 1 ? "" : "s"}</div>
              <button type="button" className="ai-pop-iconbtn" onClick={() => setMoveOpen(false)}><X size={16} /></button>
            </div>
            <div className="ai-set-body">
              <div className="ai-set-field">
                <label>Target Subject</label>
                <input type="text" required value={moveSub} onChange={(e) => setMoveSub(e.target.value)} />
              </div>
              <div className="ai-set-field">
                <label>Target Topic</label>
                <input type="text" required value={moveTopic} onChange={(e) => setMoveTopic(e.target.value)} />
              </div>
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                <button type="button" className="sp-btn" onClick={() => setMoveOpen(false)}>Cancel</button>
                <button type="submit" className="sp-btn sp-btn-primary">Move / Merge</button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Rename Folder / Subject Modal */}
      {renameModal && (
        <div className="ai-pop-overlay" onClick={(e) => { if (e.target === e.currentTarget) setRenameModal(null); }}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleFolderAction({
                action: renameModal.action,
                subject: renameModal.subject,
                topic: renameModal.topic,
                new_subject: renameModal.newSubject,
                new_topic: renameModal.newTopic,
              });
            }}
            className="ai-set-card"
          >
            <div className="ai-pop-head">
              <div className="ai-pop-title">
                {renameModal.action === "rename_subject" ? "Rename / Merge Subject" : "Rename / Move Topic Folder"}
              </div>
              <button type="button" className="ai-pop-iconbtn" onClick={() => setRenameModal(null)}><X size={16} /></button>
            </div>
            <div className="ai-set-body">
              <div className="ai-set-field">
                <label>Subject Name</label>
                <input
                  type="text"
                  required
                  value={renameModal.newSubject}
                  onChange={(e) => setRenameModal({ ...renameModal, newSubject: e.target.value })}
                />
              </div>
              {renameModal.action === "rename" && (
                <div className="ai-set-field">
                  <label>Topic Name</label>
                  <input
                    type="text"
                    required
                    value={renameModal.newTopic}
                    onChange={(e) => setRenameModal({ ...renameModal, newTopic: e.target.value })}
                  />
                </div>
              )}
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                <button type="button" className="sp-btn" onClick={() => setRenameModal(null)}>Cancel</button>
                <button type="submit" className="sp-btn sp-btn-primary">Save Changes</button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Attempt Saved Questions as Test Modal */}
      <SavedAttemptModal
        open={attemptModalOpen}
        onClose={() => setAttemptModalOpen(false)}
        allItems={allHydratedFlat}
        initialSubject={routeSub && routeSub !== ALL_SUB ? routeSub : null}
        initialTopic={routeTopic && routeTopic !== ALL_TOP ? routeTopic : null}
        onStartQuiz={(runMode, iface) => {
          setAttemptModalOpen(false);
          router.push(`/test?id=saved-custom&run=${runMode}&interface=${iface}`);
        }}
      />

      {/* AI Tutor Modal */}
      <AiTutorModal
        open={!!aiTarget}
        onClose={() => setAiTarget(null)}
        question={aiTarget?.q || null}
        qNum={aiTarget?.num || 1}
        showCheck={true}
        mode="practice"
        lang={lang}
      />

      {confirmState && (
        <div
          className="no-print"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 155,
            background: "rgba(15,23,42,0.62)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
        >
          <div className="sp-card" style={{ maxWidth: 400, width: "100%", display: "grid", gap: 12 }}>
            <h3 style={{ margin: 0 }}>{confirmState.title}</h3>
            <p style={{ margin: 0, fontSize: 13.5, color: "var(--muted)", lineHeight: 1.5 }}>{confirmState.body}</p>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" className="sp-btn" onClick={() => setConfirmState(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="sp-btn"
                style={{ background: "var(--rose)", borderColor: "var(--rose)", color: "#fff" }}
                onClick={confirmState.onConfirm}
              >
                {confirmState.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div style={{ position: "fixed", bottom: 24, left: "50%", transform: "translateX(-50%)", background: "#0f172a", color: "#fff", padding: "10px 18px", borderRadius: 999, fontWeight: 600, fontSize: 13, zIndex: 150 }}>
          {toast}
        </div>
      )}
    </div>
  );
}

export default function SavedPage() {
  return (
    <Suspense fallback={<div className="sp-container">Loading Saved Questions...</div>}>
      <SavedLibraryInner />
    </Suspense>
  );
}
