"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  Layers,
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
  onReload,
  onToast,
}: {
  cardsData: AdminCardsPayload;
  loadingCards: boolean;
  onReload: () => Promise<void>;
  onToast: (msg: string) => void;
}) {
  const [viewLevel, setViewLevel] = useState<"board" | "exam" | "featured">("board");
  const [selectedBoardId, setSelectedBoardId] = useState<string>("ssc");
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string>("");
  const [saving, setSaving] = useState(false);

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
    const finalId = slugify(formId || formTitle);
    if (!finalId || !formTitle.trim()) {
      onToast("Card title and valid slug ID are required");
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
      resetForm(formLevel);
    } catch (err: unknown) {
      onToast(err instanceof Error ? err.message : "Failed to save card");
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

  return (
    <div style={{ display: "grid", gap: 14 }}>
      {/* Live Cards Display Browser */}
      <div className="sp-card" style={{ display: "grid", gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div>
            <b>Live Cards Display & Order</b>
            <div style={{ fontSize: 12, color: "var(--muted)" }}>
              Preview, reorder, hide/show, or edit every Home Board, Featured Study Tool, and Exam Card stored on Backblaze B2.
            </div>
          </div>
          <button type="button" className="sp-btn" style={{ padding: "5px 10px", fontSize: 12 }} onClick={() => onReload()}>
            <RefreshCw size={12} className={loadingCards ? "animate-spin" : ""} /> Refresh B2 Cards
          </button>
        </div>

        {/* Level Switcher */}
        <div className="att-chips-row">
          <button
            type="button"
            className={`att-chip ${viewLevel === "board" ? "is-on" : ""}`}
            onClick={() => { setViewLevel("board"); resetForm("board"); }}
          >
            <Layers size={13} /> Home Boards <span>{cardsData.boards.length}</span>
          </button>
          <button
            type="button"
            className={`att-chip ${viewLevel === "exam" ? "is-on" : ""}`}
            onClick={() => { setViewLevel("exam"); resetForm("exam"); }}
          >
            Exam Cards (Inside Board) <span>{activeExamItems.length}</span>
          </button>
          <button
            type="button"
            className={`att-chip ${viewLevel === "featured" ? "is-on" : ""}`}
            onClick={() => { setViewLevel("featured"); resetForm("featured"); }}
          >
            Home Featured Cards <span>{cardsData.featured.length}</span>
          </button>
        </div>

        {viewLevel === "exam" && (
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: "var(--muted)" }}>Board:</span>
            <select
              className="adm-inp"
              style={{ minWidth: 220 }}
              value={selectedBoardId}
              onChange={(e) => {
                setSelectedBoardId(e.target.value);
                setFormBoardId(e.target.value);
              }}
            >
              {cardsData.boards.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title} ({cardsData.board_catalogs[b.id]?.items?.length || 0} cards)
                </option>
              ))}
            </select>
            <button
              type="button"
              className="sp-btn sp-btn-primary"
              style={{ padding: "6px 11px", fontSize: 12 }}
              onClick={() => resetForm("exam")}
            >
              <Plus size={13} /> New Card in {selectedBoardId.toUpperCase()}
            </button>
          </div>
        )}

        {/* Cards Display List */}
        {currentList.length === 0 ? (
          <div style={{ padding: 24, textAlign: "center", color: "var(--muted)", background: "var(--surface-2)", borderRadius: 12 }}>
            No cards in this section yet. Create your first card below.
          </div>
        ) : (
          <div style={{ display: "grid", gap: 9 }}>
            {currentList.map(({ key, level, boardId, item, openHref, metaExtra }, idx) => {
              const badgeTxt = item.badge || (item.comingSoon ? "COMING SOON" : "");
              const isHidden = Boolean(item.hidden);
              const isSoon = Boolean(item.comingSoon);
              return (
                <div
                  key={key}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 12,
                    padding: "10px 12px",
                    borderRadius: 12,
                    background: "var(--surface-2)",
                    border: "1px solid var(--border)",
                    opacity: isHidden ? 0.58 : 1,
                    flexWrap: "wrap",
                  }}
                >
                  {/* Visual Card Preview */}
                  <div style={{ display: "flex", alignItems: "center", gap: 12, flex: 1, minWidth: 240 }}>
                    <BoardIcon
                      id={item.id}
                      icon={item.icon}
                      idx={idx}
                      toneOverride={"tone" in item ? item.tone : undefined}
                      logo={"logo" in item ? item.logo : undefined}
                    />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                        <span style={{ fontWeight: 800, fontSize: 14 }}>{item.title}</span>
                        {badgeTxt && (
                          <span className={`mmh-nc-badge ${isSoon ? "soon" : "new"}`}>{badgeTxt}</span>
                        )}
                        <span className={`sp-badge ${isHidden ? "" : isSoon ? "sp-badge-pro" : "sp-badge-free"}`}>
                          {isHidden ? "HIDDEN" : isSoon ? "SOON" : "LIVE"}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
                        {item.subtitle || "No subtitle"}
                      </div>
                      <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                        ID: <code>{item.id}</code> · {metaExtra}
                      </div>
                    </div>
                  </div>

                  {/* Card Actions */}
                  <div style={{ display: "flex", gap: 5, flexWrap: "wrap", alignItems: "center" }}>
                    <button
                      type="button"
                      className="sp-btn"
                      style={{ padding: "5px 7px" }}
                      title="Move Up"
                      disabled={idx === 0}
                      onClick={() => moveCard(level, item.id, "up", boardId)}
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      type="button"
                      className="sp-btn"
                      style={{ padding: "5px 7px" }}
                      title="Move Down"
                      disabled={idx === currentList.length - 1}
                      onClick={() => moveCard(level, item.id, "down", boardId)}
                    >
                      <ArrowDown size={13} />
                    </button>
                    <button
                      type="button"
                      className="sp-btn"
                      style={{ padding: "5px 9px", fontSize: 12 }}
                      onClick={() => quickPatchCard(level, item, { hidden: !isHidden }, boardId)}
                      title={isHidden ? "Show card to students" : "Hide card from students"}
                    >
                      {isHidden ? <Eye size={13} /> : <EyeOff size={13} />}
                      {isHidden ? " Show" : " Hide"}
                    </button>
                    <button
                      type="button"
                      className="sp-btn sp-btn-primary"
                      style={{ padding: "5px 10px", fontSize: 12 }}
                      onClick={() => loadIntoEditor(level, item, boardId)}
                    >
                      <Edit3 size={12} /> Edit
                    </button>
                    <Link href={openHref} className="sp-btn" style={{ padding: "5px 9px", fontSize: 12 }}>
                      <ExternalLink size={12} /> Open
                    </Link>
                    {confirmDeleteKey === key ? (
                      <button
                        type="button"
                        className="sp-btn"
                        style={{ padding: "5px 9px", fontSize: 12, color: "var(--rose)", borderColor: "var(--rose)" }}
                        onClick={() => deleteCard(level, item.id, boardId)}
                      >
                        Confirm Delete
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="sp-btn"
                        style={{ padding: "5px 8px", color: "var(--rose)" }}
                        title="Remove card"
                        onClick={() => setConfirmDeleteKey(key)}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Create / Edit Card Studio */}
      <form onSubmit={handleSaveCard} className="sp-card" style={{ display: "grid", gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 7, fontWeight: 800, fontSize: 15 }}>
            <Plus size={16} />
            {editingOriginalId ? `Edit Card (${editingOriginalId})` : "Create New Card (Live on B2)"}
          </div>
          {editingOriginalId && (
            <button type="button" className="sp-btn" style={{ padding: "4px 10px", fontSize: 12 }} onClick={() => resetForm(formLevel)}>
              Switch to New Card
            </button>
          )}
        </div>

        {/* Live Card Preview */}
        <div style={{ display: "grid", gap: 6 }}>
          <span style={{ fontSize: 11.5, fontWeight: 700, color: "var(--muted)", textTransform: "uppercase", letterSpacing: 0.5 }}>
            Live Student Card Preview
          </span>
          <div className={`mmh-nav-card ${formComingSoon ? "is-soon" : ""}`} style={{ pointerEvents: "none", maxWidth: 520 }}>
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
          <select
            className="adm-inp"
            value={formLevel}
            disabled={Boolean(editingOriginalId)}
            onChange={(e) => setFormLevel(e.target.value as "board" | "exam" | "featured")}
          >
            <option value="exam">Exam Card (inside a Board)</option>
            <option value="board">Home Board Card (top-level on /)</option>
            <option value="featured">Home Featured / Tool Card (on /)</option>
          </select>

          {formLevel === "exam" ? (
            <select
              className="adm-inp"
              value={formBoardId}
              disabled={Boolean(editingOriginalId)}
              onChange={(e) => setFormBoardId(e.target.value)}
            >
              {cardsData.boards.map((b) => (
                <option key={b.id} value={b.id}>
                  Parent Board: {b.title} ({b.id})
                </option>
              ))}
            </select>
          ) : formLevel === "featured" ? (
            <input
              className="adm-inp"
              placeholder="Target Route / URL (e.g. /vocab or /test?id=...&run=cbt)"
              value={formHref}
              onChange={(e) => setFormHref(e.target.value)}
            />
          ) : (
            <input
              className="adm-inp"
              placeholder="Custom Logo Image URL (optional)"
              value={formLogo}
              onChange={(e) => setFormLogo(e.target.value)}
            />
          )}
        </div>

        <div className="adm-2col">
          <input
            className="adm-inp"
            required
            placeholder="Card Title (e.g. UP POLICE SI / BANKING EXAMS)"
            value={formTitle}
            onChange={(e) => {
              const v = e.target.value;
              setFormTitle(v);
              if (!idEditedManually && !editingOriginalId) setFormId(slugify(v));
            }}
          />
          <input
            className="adm-inp"
            required
            disabled={Boolean(editingOriginalId)}
            placeholder="Unique Slug ID (e.g. up-si, banking)"
            value={formId}
            onChange={(e) => {
              setIdEditedManually(true);
              setFormId(e.target.value);
            }}
          />
        </div>

        <input
          className="adm-inp"
          placeholder="Subtitle / Description (e.g. Full Mocks, PYQs & Chapter Tests)"
          value={formSubtitle}
          onChange={(e) => setFormSubtitle(e.target.value)}
        />

        <div className="adm-2col">
          <select className="adm-inp" value={formIcon} onChange={(e) => setFormIcon(e.target.value)}>
            {ICON_OPTIONS.map((ic) => (
              <option key={ic} value={ic}>
                Icon: {ic}
              </option>
            ))}
          </select>
          <div style={{ display: "flex", gap: 8 }}>
            <select className="adm-inp" style={{ flex: 1 }} value={formTone} onChange={(e) => setFormTone(e.target.value)}>
              {TONE_OPTIONS.map((t) => (
                <option key={t} value={t}>
                  Color: {t}
                </option>
              ))}
            </select>
            <input
              className="adm-inp"
              style={{ flex: 1 }}
              placeholder="Badge (NEW, HOT, LIVE...)"
              value={formBadge}
              onChange={(e) => setFormBadge(e.target.value)}
            />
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
              Auto-create Exam Test Hub (`Full Mocks` + `Chapter Sets` ready)
            </label>
            <input
              className="adm-inp"
              style={{ width: 160 }}
              placeholder="Unit label (sets/years)"
              value={formUnit}
              onChange={(e) => setFormUnit(e.target.value)}
            />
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
          <button type="submit" className="sp-btn sp-btn-primary" disabled={saving}>
            {saving ? "Saving..." : editingOriginalId ? "Save Card Changes" : "Create Card Live"}
          </button>
        </div>
      </form>
    </div>
  );
}
