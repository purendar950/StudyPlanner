"use client";

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Search, Settings2, Sparkles, X, Zap } from "lucide-react";
import {
  AiConfigStore,
  BuiltinFreeId,
  FREE_BUILTIN_PROVIDERS,
  getActiveBuiltinId,
  getActiveProvider,
  loadAiConfig,
  saveAiConfig,
  switchFreeAiProvider,
} from "@/lib/ai-client";
import { useAiShortLabel } from "./FreeAiProviderStrip";

export interface ModelRow {
  id: string;
  verified: boolean;
}

export interface ProviderRow {
  id: string;
  name: string;
  sub: string;
  free?: boolean;
  models: ModelRow[];
  currentModel: string;
  active: boolean;
}

/** Exit animation length; keep in sync with `aiq-out` in globals.css. */
const CLOSE_MS = 140;
/** Rows past this index appear together instead of staggering. */
const STAGGER_CAP = 12;

const FREE_IDS = new Set<string>(FREE_BUILTIN_PROVIDERS.map((b) => b.id));

export function buildRows(cfg: AiConfigStore): ProviderRow[] {
  const activeProvider = getActiveProvider(cfg);
  const activeBuiltin = getActiveBuiltinId(cfg);
  const rows: ProviderRow[] = [];

  for (const p of cfg.providers) {
    if (!p.baseUrl) continue;
    const working = (p.workingModels || []).filter(Boolean);
    const seen = new Set(working);
    const models: ModelRow[] = working.map((id) => ({ id, verified: true }));
    for (const id of p.catalogModels || []) {
      if (id && !seen.has(id)) {
        seen.add(id);
        models.push({ id, verified: false });
      }
    }
    if (p.model && !seen.has(p.model)) models.unshift({ id: p.model, verified: false });
    rows.push({
      id: p.id,
      name: p.name || p.id,
      sub: p.model || "no model",
      models,
      currentModel: p.model,
      active: activeProvider?.id === p.id,
    });
  }

  for (const b of FREE_BUILTIN_PROVIDERS) {
    rows.push({
      id: b.id,
      name: b.name,
      sub: b.badge,
      free: true,
      models: [{ id: "auto", verified: true }],
      currentModel: "auto",
      active: activeBuiltin === b.id,
    });
  }
  return rows;
}

export function groupModels(models: ModelRow[], query: string): { verified: ModelRow[]; rest: ModelRow[] } {
  const q = query.trim().toLowerCase();
  const filtered = q ? models.filter((m) => m.id.toLowerCase().includes(q)) : models;
  return {
    verified: filtered.filter((m) => m.verified),
    rest: filtered.filter((m) => !m.verified),
  };
}

/**
 * Split a model id into a muted vendor prefix and the readable name.
 * Google's `models/` prefix carries no information, so it is dropped.
 */
export function splitModelId(id: string): { prefix: string; name: string } {
  const clean = id.startsWith("models/") ? id.slice("models/".length) : id;
  const cut = clean.lastIndexOf("/");
  if (cut <= 0 || cut === clean.length - 1) return { prefix: "", name: clean };
  return { prefix: clean.slice(0, cut + 1), name: clean.slice(cut + 1) };
}

/** Stable hue per provider name so each avatar gets its own colour. */
export function providerHue(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return h % 360;
}

function providerInitial(name: string): string {
  const m = name.match(/[A-Za-z0-9]/);
  return (m ? m[0] : "A").toUpperCase();
}

function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const lower = text.toLowerCase();
  const needle = q.toLowerCase();
  const parts: ReactNode[] = [];
  let from = 0;
  let idx = lower.indexOf(needle, from);
  while (idx !== -1) {
    if (idx > from) parts.push(text.slice(from, idx));
    parts.push(<mark key={idx}>{text.slice(idx, idx + needle.length)}</mark>);
    from = idx + needle.length;
    idx = lower.indexOf(needle, from);
  }
  if (from < text.length) parts.push(text.slice(from));
  return <>{parts.map((p, i) => <Fragment key={i}>{p}</Fragment>)}</>;
}

/** Move focus between sibling buttons matching `selector` with arrow / Home / End keys. */
function focusSibling(container: HTMLElement | null, selector: string, key: string): boolean {
  if (!container) return false;
  const items = Array.from(container.querySelectorAll<HTMLElement>(selector));
  if (!items.length) return false;
  const cur = items.indexOf(document.activeElement as HTMLElement);
  let next = cur;
  if (key === "ArrowDown") next = cur < 0 ? 0 : Math.min(items.length - 1, cur + 1);
  else if (key === "ArrowUp") next = cur <= 0 ? 0 : cur - 1;
  else if (key === "Home") next = 0;
  else if (key === "End") next = items.length - 1;
  else return false;
  items[next]?.focus({ preventScroll: false });
  return true;
}

const isDesktop = () =>
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(min-width: 561px)").matches
    : true;

export function AiQuickMenu({ onManage }: { onManage: () => void }) {
  const aiShortLabel = useAiShortLabel();
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [cfg, setCfg] = useState<AiConfigStore | null>(null);
  const [selId, setSelId] = useState("");
  const [drill, setDrill] = useState(false);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<{ key: string; n: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const provRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const closeTimer = useRef<number | null>(null);

  const close = useCallback((refocus = false) => {
    if (closeTimer.current) return;
    setClosing(true);
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      setClosing(false);
      setOpen(false);
      if (refocus) triggerRef.current?.focus();
    }, CLOSE_MS);
  }, []);

  useEffect(
    () => () => {
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
    },
    [],
  );

  const toggle = () => {
    if (open && !closing) close();
    else if (!open) setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const c = loadAiConfig();
    setCfg(c);
    setQuery("");
    setDrill(false);
    setPicked(null);
    const activeProvider = getActiveProvider(c);
    const activeBuiltin = getActiveBuiltinId(c);
    setSelId(activeProvider?.id || activeBuiltin || c.providers[0]?.id || "pollinations");
  }, [open]);

  // Keep in sync if settings change while the menu is open (e.g. another tab).
  useEffect(() => {
    if (!open) return;
    const sync = () => setCfg(loadAiConfig());
    window.addEventListener("spAiConfigUpdated", sync);
    return () => window.removeEventListener("spAiConfigUpdated", sync);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) close();
    };
    // Escape peels back one layer at a time: search text, then mobile drill-in, then the menu.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (query) setQuery("");
      else if (drill && !isDesktop()) setDrill(false);
      else close(rootRef.current?.contains(document.activeElement) ?? false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close, query, drill]);

  const rows = useMemo(() => (cfg ? buildRows(cfg) : []), [cfg]);
  const sel = rows.find((r) => r.id === selId) || rows[0];
  const groups = sel ? groupModels(sel.models, query) : { verified: [], rest: [] };
  const shown = groups.verified.length + groups.rest.length;
  const activeRow = rows.find((r) => r.active);
  const activeModelLabel = activeRow
    ? activeRow.free
      ? activeRow.sub
      : splitModelId(activeRow.currentModel || "auto").name
    : aiShortLabel;

  // Bring the current model into view when a provider opens.
  useLayoutEffect(() => {
    if (!open || !sel) return;
    // Scroll only the list itself: scrollIntoView would also scroll the clipped pane
    // container and drag the off-screen model pane into view on phones.
    const list = listRef.current;
    const el = list?.querySelector<HTMLElement>(".aiq-mrow.is-sel");
    if (list && el) {
      const top = el.offsetTop; // .aiq-mlist is the offsetParent (position: relative)
      if (top < list.scrollTop || top + el.offsetHeight > list.scrollTop + list.clientHeight) {
        list.scrollTop = Math.max(0, top - list.clientHeight / 2 + el.offsetHeight / 2);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sel?.id]);

  // Desktop: put the cursor in search so typing filters immediately.
  useEffect(() => {
    if (!open || !cfg || !isDesktop()) return;
    const t = window.setTimeout(() => searchRef.current?.focus({ preventScroll: true }), 60);
    return () => window.clearTimeout(t);
  }, [open, cfg, sel?.id]);

  const pickModel = (providerId: string, modelId: string) => {
    if (!cfg) return;
    setPicked((p) => ({ key: `${providerId}::${modelId}`, n: (p?.n || 0) + 1 }));
    if (FREE_IDS.has(providerId)) {
      setCfg(switchFreeAiProvider(providerId as BuiltinFreeId));
      return;
    }
    const next: AiConfigStore = {
      ...cfg,
      activeId: providerId,
      providers: cfg.providers.map((p) => (p.id === providerId ? { ...p, model: modelId } : p)),
    };
    saveAiConfig(next);
    setCfg(next);
  };

  const openModels = (id: string) => {
    if (id !== selId) setQuery("");
    setSelId(id);
    setDrill(true);
  };

  const onProvidersKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (focusSibling(provRef.current, ".aiq-prow", e.key)) {
      e.preventDefault();
      return;
    }
    if (e.key === "ArrowRight") {
      e.preventDefault();
      const id = (document.activeElement as HTMLElement | null)?.dataset?.pid;
      if (id) openModels(id);
      window.setTimeout(() => {
        (searchRef.current || listRef.current?.querySelector<HTMLElement>(".aiq-mrow"))?.focus();
      }, 0);
    }
  };

  const onModelsKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const inSearch = e.target === searchRef.current;
    if (inSearch && e.key === "ArrowDown") {
      e.preventDefault();
      listRef.current?.querySelector<HTMLElement>(".aiq-mrow")?.focus();
      return;
    }
    if (inSearch && e.key === "Enter") {
      e.preventDefault();
      const first = [...groups.verified, ...groups.rest][0];
      if (first && sel) pickModel(sel.id, first.id);
      return;
    }
    if (!inSearch && e.key === "ArrowUp") {
      const firstRow = listRef.current?.querySelector<HTMLElement>(".aiq-mrow");
      if (document.activeElement === firstRow && searchRef.current) {
        e.preventDefault();
        searchRef.current.focus();
        return;
      }
    }
    if (!inSearch && focusSibling(listRef.current, ".aiq-mrow", e.key)) {
      e.preventDefault();
      return;
    }
    if (!inSearch && e.key === "ArrowLeft") {
      e.preventDefault();
      setDrill(false);
      provRef.current?.querySelector<HTMLElement>(".aiq-prow.is-sel")?.focus();
    }
  };

  let rowIndex = 0;
  const renderModel = (m: ModelRow) => {
    const i = rowIndex++;
    const key = `${sel!.id}::${m.id}`;
    return (
      <ModelOption
        key={m.id}
        model={m}
        query={query}
        index={i}
        selected={sel!.active && sel!.currentModel === m.id}
        flash={picked?.key === key ? picked.n : 0}
        onPick={() => pickModel(sel!.id, m.id)}
      />
    );
  };

  return (
    <div className="aiq-root" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="sp-btn ai-trigger-btn aiq-trigger"
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={open && !closing}
        title={`AI Provider: ${aiShortLabel}`}
      >
        <Sparkles size={14} className="aiq-spark" />
        <span className="aiq-trigger-label">AI · {aiShortLabel}</span>
        <ChevronDown size={12} className="aiq-caret" />
      </button>

      {open && (
        <div
          className={`aiq-pop${drill ? " is-drill" : ""}${closing ? " is-closing" : ""}`}
          role="menu"
          aria-label="AI provider and model"
        >
          <div className="aiq-head">
            <span className="aiq-title">
              <Sparkles size={13} className="aiq-spark" /> AI Assistant
            </span>
            <span className="aiq-active" title={activeRow ? `${activeRow.name} · ${activeRow.currentModel}` : aiShortLabel}>
              <span className="aiq-live" aria-hidden="true" />
              <span key={`${activeRow?.id}:${activeModelLabel}`} className="aiq-active-text">
                {activeModelLabel}
              </span>
            </span>
          </div>

          <div className="aiq-panes">
            <div className="aiq-providers" ref={provRef} onKeyDown={onProvidersKey} aria-label="Providers">
              {rows.map((r, i) => (
                <button
                  key={r.id}
                  type="button"
                  data-pid={r.id}
                  className={`aiq-prow${r.id === sel?.id ? " is-sel" : ""}${r.active ? " is-active" : ""}`}
                  style={{ "--i": Math.min(i, STAGGER_CAP), "--h": providerHue(r.name) } as CSSProperties}
                  onClick={() => openModels(r.id)}
                  aria-current={r.id === sel?.id ? "true" : undefined}
                >
                  <span className={`aiq-ico${r.free ? " is-free" : ""}`}>
                    {r.free ? <Zap size={13} /> : providerInitial(r.name)}
                  </span>
                  <span className="aiq-pmeta">
                    <span className="aiq-pname">{r.name}</span>
                    <span className="aiq-psub">
                      {r.active && <span className="aiq-badge-live">Active</span>}
                      {r.free ? r.sub : `${r.models.length} model${r.models.length === 1 ? "" : "s"}`}
                    </span>
                  </span>
                  <ChevronRight size={14} className="aiq-chev" />
                </button>
              ))}
            </div>

            <div className="aiq-models" onKeyDown={onModelsKey}>
              {sel && (
                <div className="aiq-mbody" key={sel.id}>
                  <div className="aiq-mhead">
                    <button type="button" className="aiq-back" onClick={() => setDrill(false)} aria-label="Back to providers">
                      <ChevronLeft size={16} />
                    </button>
                    <span className="aiq-mtitle">{sel.name}</span>
                    <span className="aiq-msub">
                      {query.trim()
                        ? `${shown} of ${sel.models.length}`
                        : `${sel.models.length} model${sel.models.length === 1 ? "" : "s"}`}
                    </span>
                  </div>

                  {sel.models.length > 8 && (
                    <label className="aiq-search">
                      <Search size={13} />
                      <input
                        ref={searchRef}
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder={`Search ${sel.models.length} models…`}
                        aria-label="Search models"
                      />
                      {query && (
                        <button type="button" className="aiq-clear" onClick={() => setQuery("")} aria-label="Clear search">
                          <X size={12} />
                        </button>
                      )}
                    </label>
                  )}

                  <div className="aiq-mlist" ref={listRef}>
                    {groups.verified.length > 0 && (
                      <>
                        <div className="aiq-glabel">
                          <span className="aiq-gdot is-ok" /> Verified working
                          <span className="aiq-gcount">{groups.verified.length}</span>
                        </div>
                        {groups.verified.map(renderModel)}
                      </>
                    )}
                    {groups.rest.length > 0 && (
                      <>
                        <div className="aiq-glabel">
                          <span className="aiq-gdot" /> All models
                          <span className="aiq-gcount">{groups.rest.length}</span>
                        </div>
                        {groups.rest.map(renderModel)}
                      </>
                    )}
                    {shown === 0 && (
                      <div className="aiq-empty">
                        {query.trim()
                          ? `No models match “${query.trim()}”.`
                          : sel.free
                            ? "Free built-in provider — just select it."
                            : "No models yet. Add a key and run the model check in settings."}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="aiq-foot">
            <button
              type="button"
              className="aiq-manage"
              onClick={() => {
                close();
                onManage();
              }}
            >
              <Settings2 size={13} /> Manage providers &amp; keys…
            </button>
          </div>
          <span className="aiq-sr" aria-live="polite">
            {picked && activeRow ? `Switched to ${activeRow.name} ${activeModelLabel}` : ""}
          </span>
        </div>
      )}
    </div>
  );
}

function ModelOption({
  model,
  query,
  index,
  selected,
  flash,
  onPick,
}: {
  model: ModelRow;
  query: string;
  index: number;
  selected: boolean;
  flash: number;
  onPick: () => void;
}) {
  const { prefix, name } = splitModelId(model.id);
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={selected}
      title={model.id}
      className={`aiq-mrow${selected ? " is-sel" : ""}`}
      style={{ "--i": Math.min(index, STAGGER_CAP) } as CSSProperties}
      onClick={onPick}
    >
      {/* Re-keyed on each pick so the confirmation pulse replays. */}
      {flash > 0 && <span key={flash} className="aiq-flash" aria-hidden="true" />}
      <span className="aiq-check">{selected ? <Check key={flash} size={13} className="aiq-check-ico" /> : null}</span>
      <span className="aiq-mid">
        {prefix && (
          <span className="aiq-mpre">
            <Highlight text={prefix} query={query} />
          </span>
        )}
        <Highlight text={name} query={query} />
      </span>
      {model.verified && (
        <span className="aiq-ok" title="Verified working">
          <Check size={11} strokeWidth={3} />
        </span>
      )}
    </button>
  );
}
