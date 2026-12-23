"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Search, Settings2, Sparkles, Zap } from "lucide-react";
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

interface ModelRow {
  id: string;
  verified: boolean;
}

interface ProviderRow {
  id: string;
  name: string;
  sub: string;
  free?: boolean;
  models: ModelRow[];
  currentModel: string;
  active: boolean;
}

const FREE_IDS = new Set<string>(FREE_BUILTIN_PROVIDERS.map((b) => b.id));

function buildRows(cfg: AiConfigStore): ProviderRow[] {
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

function groupModels(models: ModelRow[], query: string): { verified: ModelRow[]; rest: ModelRow[] } {
  const q = query.trim().toLowerCase();
  const filtered = q ? models.filter((m) => m.id.toLowerCase().includes(q)) : models;
  return {
    verified: filtered.filter((m) => m.verified),
    rest: filtered.filter((m) => !m.verified),
  };
}

export function AiQuickMenu({ onManage }: { onManage: () => void }) {
  const aiShortLabel = useAiShortLabel();
  const [open, setOpen] = useState(false);
  const [cfg, setCfg] = useState<AiConfigStore | null>(null);
  const [selId, setSelId] = useState("");
  const [drill, setDrill] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const c = loadAiConfig();
    setCfg(c);
    setQuery("");
    setDrill(false);
    const activeProvider = getActiveProvider(c);
    const activeBuiltin = getActiveBuiltinId(c);
    setSelId(activeProvider?.id || activeBuiltin || c.providers[0]?.id || "pollinations");
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const rows = useMemo(() => (cfg ? buildRows(cfg) : []), [cfg]);
  const sel = rows.find((r) => r.id === selId) || rows[0];
  const groups = sel ? groupModels(sel.models, query) : { verified: [], rest: [] };

  const pickModel = (providerId: string, modelId: string) => {
    if (!cfg) return;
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
    setSelId(id);
    setQuery("");
    setDrill(true);
  };

  return (
    <div className="aiq-root" ref={rootRef}>
      <button
        type="button"
        className="sp-btn ai-trigger-btn aiq-trigger"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        title={`AI Provider: ${aiShortLabel}`}
      >
        <Sparkles size={14} />
        <span className="aiq-trigger-label">AI · {aiShortLabel}</span>
        <ChevronDown size={12} className="aiq-caret" />
      </button>

      {open && (
        <div className={`aiq-pop${drill ? " is-drill" : ""}`} role="menu" aria-label="AI provider and model">
          <div className="aiq-head">
            <span className="aiq-title">
              <Sparkles size={13} /> AI Assistant
            </span>
            <span className="aiq-active">{aiShortLabel}</span>
          </div>

          <div className="aiq-panes">
            <div className="aiq-providers">
              {rows.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className={`aiq-prow${r.id === sel?.id ? " is-sel" : ""}${r.active ? " is-active" : ""}`}
                  onClick={() => openModels(r.id)}
                >
                  <span className="aiq-ico">{r.free ? <Zap size={13} /> : (r.name[0] || "A").toUpperCase()}</span>
                  <span className="aiq-pmeta">
                    <span className="aiq-pname">{r.name}</span>
                    <span className="aiq-psub">
                      {r.active ? "● Active · " : ""}
                      {r.free ? r.sub : `${r.models.length} models`}
                    </span>
                  </span>
                  <ChevronRight size={14} className="aiq-chev" />
                </button>
              ))}
            </div>

            <div className="aiq-models">
              {sel && (
                <>
                  <div className="aiq-mhead">
                    <button type="button" className="aiq-back" onClick={() => setDrill(false)} aria-label="Back to providers">
                      <ChevronLeft size={16} />
                    </button>
                    <span className="aiq-mtitle">{sel.name}</span>
                    <span className="aiq-msub">{sel.models.length} model{sel.models.length === 1 ? "" : "s"}</span>
                  </div>

                  {sel.models.length > 8 && (
                    <label className="aiq-search">
                      <Search size={13} />
                      <input
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Search models…"
                      />
                    </label>
                  )}

                  <div className="aiq-mlist">
                    {groups.verified.length > 0 && (
                      <>
                        <div className="aiq-glabel">✓ Verified working</div>
                        {groups.verified.map((m) => (
                          <ModelOption
                            key={m.id}
                            model={m}
                            selected={sel.active && sel.currentModel === m.id}
                            onPick={() => pickModel(sel.id, m.id)}
                          />
                        ))}
                      </>
                    )}
                    {groups.rest.length > 0 && (
                      <>
                        <div className="aiq-glabel">All models</div>
                        {groups.rest.map((m) => (
                          <ModelOption
                            key={m.id}
                            model={m}
                            selected={sel.active && sel.currentModel === m.id}
                            onPick={() => pickModel(sel.id, m.id)}
                          />
                        ))}
                      </>
                    )}
                    {groups.verified.length === 0 && groups.rest.length === 0 && (
                      <div className="aiq-empty">
                        {sel.free
                          ? "Free built-in provider — just select it."
                          : "No models yet. Add a key and run the model check in settings."}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="aiq-foot">
            <button
              type="button"
              className="aiq-manage"
              onClick={() => {
                setOpen(false);
                onManage();
              }}
            >
              <Settings2 size={13} /> Manage providers &amp; keys…
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function ModelOption({ model, selected, onPick }: { model: ModelRow; selected: boolean; onPick: () => void }) {
  return (
    <button type="button" className={`aiq-mrow${selected ? " is-sel" : ""}`} onClick={onPick}>
      <span className="aiq-check">{selected ? <Check size={13} /> : null}</span>
      <span className="aiq-mid">{model.id}</span>
      {model.verified && <span className="aiq-ok" title="Verified working">✓</span>}
    </button>
  );
}
