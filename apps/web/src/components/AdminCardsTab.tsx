"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ChevronDown,
  ChevronUp,
  ChevronRight,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  Search,
  X,
  SlidersHorizontal,
  Star,
  Layers,
  Files,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { apiJson } from "@/lib/api";
import type {
  FeaturedCardItem,
  ServerBoardExamItem,
  ServerBoardSummary,
} from "@/lib/catalog-server";
import { BoardIcon } from "@/components/BoardIcon";

export interface AdminBoardCatalogDoc {
  board: string;
  title: string;
  subtitle?: string;
  items: ServerBoardExamItem[];
}

export interface AdminCardsPayload {
  boards: ServerBoardSummary[];
  featured: FeaturedCardItem[];
  board_catalogs: Record<string, AdminBoardCatalogDoc>;
}

const ICON_OPTIONS = [
  "layers",
  "landmark",
  "train-front",
  "laptop",
  "briefcase",
  "book-open",
  "grad-cap",
  "notebook",
  "shield-check",
  "shield-star",
  "keyboard",
  "compass",
  "zap",
  "globe",
  "award",
  "atom",
  "puzzle",
  "calendar",
  "calculator",
  "sparkles",
  "star",
  "map",
];

const TONE_OPTIONS = ["blue", "teal", "amber", "violet", "emerald"] as const;

function slugify(v: string): string {
  return v
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function clearClientCatalogCache(boardId?: string) {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem("sp_v2_boards");
    localStorage.removeItem("sp_v2_featured");
    if (boardId) localStorage.removeItem(`sp_v2_board:${boardId}`);
  } catch {}
}

export function AdminCardsTab({
  cardsData,
  loadingCards,
  cardsError,
  onReload,
  onToast,
}: {
  cardsData: AdminCardsPayload;
  loadingCards: boolean;
  cardsError?: string;
  onReload: () => Promise<void>;
  onToast: (msg: string) => void;
}) {
  const [viewLevel, setViewLevel] = useState<"board" | "exam" | "featured">("board");
  const [selectedBoardId, setSelectedBoardId] = useState<string>("ssc");
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string>("");
  const [saving, setSaving] = useState(false);

  const editor = useRef<HTMLDialogElement>(null);
  const [formError, setFormError] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const busy = saving || loadingCards;

  const clearFilters = () => {
    setStatus("all");
    setQuery("");
    setConfirmDeleteKey("");
  };

  const runAction = async (action: () => Promise<void>) => {
    setSaving(true);
    setConfirmDeleteKey("");
    try {
      await action();
    } catch (error) {
      onToast(error instanceof Error ? error.message : "Could not update the card");
    } finally {
      setSaving(false);
    }
  };

  // Create / Edit Form state
  const [editingOriginalId, setEditingOriginalId] = useState<string>("");
  const [formLevel, setFormLevel] = useState<"board" | "exam" | "featured">("exam");
  const [formBoardId, setFormBoardId] = useState<string>("ssc");
  const [formId, setFormId] = useState<string>("");
  const [idEditedManually, setIdEditedManually] = useState(false);
  const [formTitle, setFormTitle] = useState<string>("");
  const [formSubtitle, setFormSubtitle] = useState<string>("");
  const [formIcon, setFormIcon] = useState<string>("layers");
  const [formTone, setFormTone] = useState<string>("blue");
  const [formLogo, setFormLogo] = useState<string>("");
  const [formBadge, setFormBadge] = useState<string>("NEW");
  const [formHref, setFormHref] = useState<string>("/vocab");
  const [formComingSoon, setFormComingSoon] = useState<boolean>(false);
  const [formHidden, setFormHidden] = useState<boolean>(false);
  const [formAutoInitHub, setFormAutoInitHub] = useState<boolean>(true);
  const [formUnit, setFormUnit] = useState<string>("sets");

  useEffect(() => {
    if (cardsData.boards.length && !cardsData.boards.some((b) => b.id === selectedBoardId)) {
      setSelectedBoardId(cardsData.boards[0].id);
    }
    if (cardsData.boards.length && !cardsData.boards.some((b) => b.id === formBoardId)) {
      setFormBoardId(cardsData.boards[0].id);
    }
  }, [cardsData.boards, selectedBoardId, formBoardId]);

  const activeExamItems = useMemo(
    () => cardsData.board_catalogs[selectedBoardId]?.items || [],
    [cardsData.board_catalogs, selectedBoardId]
  );

  const resetForm = useCallback(
    (level: "board" | "exam" | "featured" = viewLevel) => {
      setEditingOriginalId("");
      setFormLevel(level);
      setFormBoardId(selectedBoardId || cardsData.boards[0]?.id || "ssc");
      setFormId("");
      setIdEditedManually(false);
      setFormTitle("");
      setFormSubtitle("");
      setFormIcon("layers");
      setFormTone("blue");
      setFormLogo("");
      setFormBadge("NEW");
      setFormHref("/vocab");
      setFormComingSoon(false);
      setFormHidden(false);
      setFormAutoInitHub(true);
      setFormUnit("sets");
    },
    [viewLevel, selectedBoardId, cardsData.boards]
  );

  const loadIntoEditor = (
    level: "board" | "exam" | "featured",
    item: ServerBoardSummary | ServerBoardExamItem | FeaturedCardItem,
    boardId = ""
  ) => {
    setEditingOriginalId(item.id);
    setFormLevel(level);
    if (boardId) setFormBoardId(boardId);
    setFormId(item.id);
    setIdEditedManually(true);
    setFormTitle(item.title || "");
    setFormSubtitle(item.subtitle || "");
    setFormIcon(item.icon || "layers");
    setFormLogo("logo" in item ? item.logo || "" : "");
    setFormTone("tone" in item && item.tone ? item.tone : "violet");
    setFormBadge(item.badge || "");
    setFormHref("href" in item ? item.href || "/vocab" : "");
    setFormComingSoon(Boolean(item.comingSoon));
    setFormHidden(Boolean(item.hidden));
  };

  const handleSaveCard = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError("");
    const finalId = slugify(formId || formTitle);
    if (!finalId || !formTitle.trim()) {
      setFormError("Card title and valid slug ID are required");
      return;
    }
    setSaving(true);
    try {
      await apiJson("/admin/cards/save", {
        method: "POST",
        body: JSON.stringify({
          level: formLevel,
          board_id: formLevel === "exam" ? formBoardId : "",
          id: finalId,
          title: formTitle.trim(),
          subtitle: formSubtitle.trim(),
          icon: formIcon,
          logo: formLogo.trim(),
          badge: formBadge.trim(),
          comingSoon: formComingSoon,
          hidden: formHidden,
          href: formLevel === "featured" ? formHref.trim() || "/vocab" : "",
          tone: formTone,
          auto_init_hub: formAutoInitHub,
          hub_unit: formUnit.trim() || "sets",
        }),
      });
      clearClientCatalogCache(formLevel === "exam" ? formBoardId : finalId);
      onToast(editingOriginalId ? `Updated card "${formTitle.trim()}"` : `Created card "${formTitle.trim()}" live!`);
      await onReload();
      editor.current?.close();
      resetForm(formLevel);
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : "Failed to save card");
    } finally {
      setSaving(false);
    }
  };

  const quickPatchCard = async (
    level: "board" | "exam" | "featured",
    item: ServerBoardSummary | ServerBoardExamItem | FeaturedCardItem,
    patch: { comingSoon?: boolean; hidden?: boolean },
    boardId = ""
  ) => {
    await apiJson("/admin/cards/save", {
      method: "POST",
      body: JSON.stringify({
        level,
        board_id: boardId,
        id: item.id,
        title: item.title,
        subtitle: item.subtitle || "",
        icon: item.icon || "layers",
        logo: "logo" in item ? item.logo || "" : "",
        badge: item.badge || "",
        comingSoon: patch.comingSoon ?? Boolean(item.comingSoon),
        hidden: patch.hidden ?? Boolean(item.hidden),
        href: "href" in item ? item.href || "/vocab" : "",
        tone: "tone" in item && item.tone ? item.tone : "violet",
        src: "src" in item ? item.src || "" : "",
        auto_init_hub: false,
      }),
    });
    clearClientCatalogCache(boardId || item.id);
    onToast("Card updated");
    await onReload();
  };

  const moveCard = async (level: "board" | "exam" | "featured", id: string, direction: "up" | "down", boardId = "") => {
    await apiJson("/admin/cards/reorder", {
      method: "POST",
      body: JSON.stringify({ level, board_id: boardId, id, direction }),
    });
    clearClientCatalogCache(boardId || id);
    await onReload();
  };

  const deleteCard = async (level: "board" | "exam" | "featured", id: string, boardId = "") => {
    await apiJson("/admin/cards/delete", {
      method: "POST",
      body: JSON.stringify({ level, board_id: boardId, id }),
    });
    setConfirmDeleteKey("");
    clearClientCatalogCache(boardId || id);
    onToast(`Deleted card "${id}"`);
    await onReload();
  };

  const currentList: Array<{
    key: string;
    level: "board" | "exam" | "featured";
    boardId: string;
    item: ServerBoardSummary | ServerBoardExamItem | FeaturedCardItem;
    openHref: string;
    metaExtra: string;
  }> = useMemo(() => {
    if (viewLevel === "board") {
      return cardsData.boards.map((b) => ({
        key: `board:${b.id}`,
        level: "board" as const,
        boardId: "",
        item: b,
        openHref: b.comingSoon ? "/" : `/exams?b=${encodeURIComponent(b.id)}`,
        metaExtra: `${b.examCount ?? cardsData.board_catalogs[b.id]?.items?.length ?? 0} exams`,
      }));
    }
    if (viewLevel === "featured") {
      return cardsData.featured.map((fc) => ({
        key: `featured:${fc.id}`,
        level: "featured" as const,
        boardId: "",
        item: fc,
        openHref: fc.href || "/vocab",
        metaExtra: `Link: ${fc.href || "/vocab"}`,
      }));
    }
    return activeExamItems.map((it) => ({
      key: `exam:${selectedBoardId}:${it.id}`,
      level: "exam" as const,
      boardId: selectedBoardId,
      item: it,
      openHref: `/exams/mocks?${encodeURIComponent(it.id)}&b=${encodeURIComponent(selectedBoardId)}`,
      metaExtra: it.src || `${it.id}-data.json`,
    }));
  }, [viewLevel, cardsData.boards, cardsData.featured, cardsData.board_catalogs, activeExamItems, selectedBoardId]);

  const categories = [
    { id: "board", label: "Home boards", count: cardsData.boards.length, Icon: Layers },
    { id: "exam", label: "Exam cards", count: activeExamItems.length, Icon: Files },
    { id: "featured", label: "Featured", count: cardsData.featured.length, Icon: Star },
  ] as const;
  const term = query.trim().toLowerCase();
  const filtered = !!term || status !== "all";
  const matches = currentList.map((row, index) => ({
    ...row, index,
    state: row.item.hidden ? "Hidden" : row.item.comingSoon ? "Coming soon" : "Live",
  })).filter(({ state, item, metaExtra }) =>
    (status === "all" || state === status) &&
    [item.title, item.id, item.subtitle, item.badge, metaExtra].join(" ").toLowerCase().includes(term)
  );
  const openEditor = () => {
    setConfirmDeleteKey("");
    setFormError("");
    editor.current?.showModal();
    editor.current?.scrollTo(0, 0);
  };

  return (
    <>
      <div className="adm-stage-hdr">
        <div className="adm-stage-title">
          <h2>Cards Manager</h2>
          <p>Control what students see and in which order.</p>
        </div>
        <div className="ac-tools">
          <button type="button" className="sp-btn" title="Refresh cards" aria-label="Refresh cards"
            disabled={busy} onClick={() => { setConfirmDeleteKey(""); void onReload(); }}>
            <RefreshCw size={15} className={loadingCards ? "animate-spin" : ""} />
          </button>
          <button type="button" className="sp-btn ac-create" disabled={busy || !!cardsError}
            onClick={() => { resetForm(); openEditor(); }}>
            <Plus size={16} /> New card
          </button>
        </div>
      </div>

      <div className="ac-collections" role="group" aria-label="Card collections">
        {categories.map(({ id, label, count, Icon }) => (
          <button key={id} type="button" data-kind={id} aria-pressed={viewLevel === id}
            onClick={() => { setViewLevel(id); clearFilters(); }}>
            <span>{label}</span>
            <strong>{loadingCards ? "…" : cardsError ? "—" : count}</strong>
            <Icon size={46} strokeWidth={1.5} aria-hidden="true" />
          </button>
        ))}
      </div>

      <section className="ac-list" aria-label="Manage cards" aria-busy={busy}>
        <div className="ac-toolbar">
          {viewLevel === "exam" && (
            <select className="adm-inp" value={selectedBoardId} aria-label="Exam board"
              onChange={e => { setSelectedBoardId(e.target.value); clearFilters(); }}>
              {cardsData.boards.map(b => (
                <option key={b.id} value={b.id}>{b.title} ({cardsData.board_catalogs[b.id]?.items?.length || 0})</option>
              ))}
            </select>
          )}
          <label className="ac-search">
            <Search size={16} />
            <input type="search" placeholder="Search cards" aria-label="Search cards"
              value={query} onChange={e => { setQuery(e.target.value); setConfirmDeleteKey(""); }} />
          </label>
          <label className="ac-filter">
            <SlidersHorizontal size={15} />
            <select aria-label="Card status" value={status}
              onChange={e => { setStatus(e.target.value); setConfirmDeleteKey(""); }}>
              <option value="all">All statuses</option>
              <option>Live</option>
              <option>Coming soon</option>
              <option>Hidden</option>
            </select>
          </label>
        </div>
        {cardsError ? <p className="ac-message" role="alert">{cardsError}</p> :
          loadingCards ? <p className="ac-message" role="status">Loading cards…</p> : (
          <>
            {filtered && <div className="ac-results">
              <span role="status">{matches.length} of {currentList.length} cards · Clear filters to reorder</span>
              <button type="button" onClick={clearFilters}>Clear filters</button>
            </div>}
            {!matches.length ? (
              <p className="ac-message">{filtered ? "No matching cards. Try another name or status." : "No cards here yet. Choose New card to add one."}</p>
            ) : (
              <>
                <div className="ac-row ac-labels" aria-hidden="true">
                  <span>Order</span><span>Card</span><span>Status</span><span>Actions</span>
                </div>
                <ol>
                  {matches.map(({ key, level, boardId, item, openHref, metaExtra, index, state }) => (
                    <li className="ac-row" key={key}>
                      <div className="ac-order">
                        <span>{String(index + 1).padStart(2, "0")}</span>
                        <div>
                          {(["up", "down"] as const).map(direction => (
                            <button type="button" key={direction} title={"Move " + item.title + " " + direction}
                              disabled={busy || filtered || (direction === "up" ? !index : index === currentList.length - 1)}
                              onClick={() => runAction(() => moveCard(level, item.id, direction, boardId))}>
                              {direction === "up" ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="ac-item">
                        <BoardIcon id={item.id} icon={item.icon} idx={index}
                          toneOverride={"tone" in item ? item.tone : undefined}
                          logo={"logo" in item ? item.logo : undefined} />
                        <div>
                          <strong>{item.title}</strong>
                          {item.badge && item.badge.toLowerCase() !== state.toLowerCase() && <small>{item.badge}</small>}
                          {item.subtitle && <p title={item.subtitle}>{item.subtitle}</p>}
                          <div className="ac-meta"><code>{item.id}</code> · {metaExtra}</div>
                        </div>
                      </div>
                      <span className="ac-status" data-status={state}>{state}</span>
                      <div className="ac-actions">
                        {confirmDeleteKey === key ? (
                          <>
                            <button type="button" className="ac-danger" disabled={busy}
                              onClick={() => runAction(() => deleteCard(level, item.id, boardId))}>Confirm delete</button>
                            <button type="button" onClick={() => setConfirmDeleteKey("")}>Cancel</button>
                          </>
                        ) : (
                          <>
                            <button type="button" className="ac-edit" disabled={busy}
                              onClick={() => { loadIntoEditor(level, item, boardId); openEditor(); }}>
                              <Edit3 size={14} /> Edit
                            </button>
                            <button type="button" disabled={busy} title={item.hidden ? "Show to students" : "Hide from students"}
                              onClick={() => runAction(() => quickPatchCard(level, item, { hidden: !item.hidden }, boardId))}>
                              {item.hidden ? <Eye size={16} /> : <EyeOff size={16} />}
                            </button>
                            <Link href={openHref} title={"Open " + item.title}><ExternalLink size={15} /></Link>
                            <button type="button" disabled={busy} title={"Delete " + item.title} className="ac-delete"
                              onClick={() => setConfirmDeleteKey(key)}><Trash2 size={15} /></button>
                          </>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              </>
            )}
          </>
        )}
      </section>

      <dialog ref={editor} className="ac-editor" aria-labelledby="ac-title" onCancel={e => { if (saving) e.preventDefault(); }}>
        <form onSubmit={handleSaveCard}>
          <div className="ac-editor-head">
            <h3 id="ac-title">{editingOriginalId ? "Edit card" : "New card"}</h3>
            <button type="button" className="sp-btn" disabled={saving} aria-label="Close editor" onClick={() => editor.current?.close()}>
              <X size={17} />
            </button>
          </div>
          {/* Live Card Preview */}
          <div className="ac-preview">
            <span style={{ fontSize: 11.5, fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", letterSpacing: 0.5 }}>
              Student preview
            </span>
            <div className={`mmh-nav-card ${formComingSoon ? "is-soon" : ""}`} style={{ pointerEvents: "none" }}>
              <BoardIcon id={formId || "preview"} icon={formIcon} toneOverride={formTone} logo={formLogo} />
              <span className="mmh-nc-body">
                <span className="mmh-nc-title">
                  <span>{formTitle.trim() || "CARD TITLE PREVIEW"}</span>
                  {(formBadge || formComingSoon) && (
                    <span className={`mmh-nc-badge ${formComingSoon ? "soon" : "new"}`}>
                      {formBadge || "COMING SOON"}
                    </span>
                  )}
                </span>
                <span className="mmh-nc-meta">{formSubtitle.trim() || "Short card description shown below title"}</span>
              </span>
              {!formComingSoon && (
                <span className="mmh-nc-chev">
                  <ChevronRight size={18} />
                </span>
              )}
            </div>
          </div>

          <div className="adm-2col">
            <label className="ac-field">Card type
              <select
                className="adm-inp"
                aria-label="Card type"
                value={formLevel}
                disabled={Boolean(editingOriginalId)}
                onChange={(e) => setFormLevel(e.target.value as "board" | "exam" | "featured")}
              >
                <option value="exam">Exam card</option>
                <option value="board">Home board</option>
                <option value="featured">Featured tool</option>
              </select>
            </label>

            {formLevel === "exam" ? (
              <label className="ac-field">Parent board
                <select
                  className="adm-inp"
                  aria-label="Parent board"
                  value={formBoardId}
                  disabled={Boolean(editingOriginalId)}
                  onChange={(e) => setFormBoardId(e.target.value)}
                >
                  {cardsData.boards.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title} ({b.id})
                    </option>
                  ))}
                </select>
              </label>
            ) : formLevel === "featured" ? (
              <label className="ac-field">Destination URL
                <input
                  className="adm-inp"
                  placeholder="e.g. /vocab"
                  value={formHref}
                  onChange={(e) => setFormHref(e.target.value)}
                />
              </label>
            ) : (
              <label className="ac-field">Logo URL (optional)
                <input
                  className="adm-inp"
                  placeholder="https://…"
                  value={formLogo}
                  onChange={(e) => setFormLogo(e.target.value)}
                />
              </label>
            )}
          </div>

          <div className="adm-2col">
            <label className="ac-field">Title
              <input
                className="adm-inp"
                required
                placeholder="e.g. Banking exams"
                value={formTitle}
                onChange={(e) => {
                  const v = e.target.value;
                  setFormTitle(v);
                  if (!idEditedManually && !editingOriginalId) setFormId(slugify(v));
                }}
              />
            </label>
            <label className="ac-field">Card ID
              <input
                className="adm-inp"
                required
                disabled={Boolean(editingOriginalId)}
                placeholder="e.g. banking"
                value={formId}
                onChange={(e) => {
                  setIdEditedManually(true);
                  setFormId(e.target.value);
                }}
              />
            </label>
          </div>

          <label className="ac-field">Description
            <input
              className="adm-inp"
              placeholder="e.g. Full mocks, PYQs and chapter tests"
              value={formSubtitle}
              onChange={(e) => setFormSubtitle(e.target.value)}
            />
          </label>

          <div className="adm-2col">
            <label className="ac-field">Icon
              <select className="adm-inp" value={formIcon} onChange={(e) => setFormIcon(e.target.value)}>
                {ICON_OPTIONS.map((ic) => (
                  <option key={ic} value={ic}>
                    {ic}
                  </option>
                ))}
              </select>
            </label>
            <div className="ac-appearance">
              <label className="ac-field">Colour
                <select className="adm-inp" style={{ flex: 1 }} value={formTone} onChange={(e) => setFormTone(e.target.value)}>
                  {TONE_OPTIONS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
              <label className="ac-field">Badge
                <input
                  className="adm-inp"
                  style={{ flex: 1 }}
                  placeholder="e.g. NEW"
                  value={formBadge}
                  onChange={(e) => setFormBadge(e.target.value)}
                />
              </label>
            </div>
          </div>

          {formLevel === "exam" && !editingOriginalId && (
            <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600 }}>
                <input
                  type="checkbox"
                  checked={formAutoInitHub}
                  onChange={(e) => setFormAutoInitHub(e.target.checked)}
                />
                Create a test hub with full mocks and chapter sets
              </label>
              <label className="ac-field">Unit
                <input
                  className="adm-inp"
                  style={{ width: 160 }}
                  placeholder="Unit label (sets/years)"
                  value={formUnit}
                  onChange={(e) => setFormUnit(e.target.value)}
                />
              </label>
            </div>
          )}

          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600 }}>
                <input type="checkbox" checked={formComingSoon} onChange={(e) => setFormComingSoon(e.target.checked)} />
                Mark Coming Soon
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600 }}>
                <input type="checkbox" checked={formHidden} onChange={(e) => setFormHidden(e.target.checked)} />
                Hide from Students
              </label>
            </div>
            <button type="submit" className="sp-btn ac-create" disabled={saving}>
              {saving ? "Saving..." : editingOriginalId ? "Save changes" : "Create card"}
            </button>
          </div>
          {formError && <div role="alert" style={{ color: "var(--rose)" }}>{formError}</div>}
        </form>
      </dialog>
    </>
  );
}
