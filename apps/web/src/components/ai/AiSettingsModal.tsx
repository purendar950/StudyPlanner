"use client";

import { useState } from "react";
import { Check, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { apiJson } from "@/lib/api";
import {
  AI_PRESETS,
  AiConfigStore,
  AiProviderEntry,
  BuiltinFreeId,
  FREE_BUILTIN_PROVIDERS,
  callAiChat,
  loadAiConfig,
  saveAiConfig,
} from "@/lib/ai-client";

export function AiSettingsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [cfg, setCfg] = useState<AiConfigStore>(() => loadAiConfig());
  const [editing, setEditing] = useState<AiProviderEntry | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testingFreeId, setTestingFreeId] = useState<BuiltinFreeId | null>(null);
  const [freeTestResult, setFreeTestResult] = useState<Record<string, string>>({});
  const [statusMsg, setStatusMsg] = useState("");

  if (!open) return null;

  const startNew = () => {
    setEditing({
      id: `prov_${Date.now()}`,
      name: "Groq Free",
      baseUrl: AI_PRESETS.groq.baseUrl,
      apiKey: "",
      model: AI_PRESETS.groq.defaultModel,
    });
    setModels([]);
    setStatusMsg("");
  };

  const applyPreset = (k: string) => {
    const p = AI_PRESETS[k];
    if (!p || !editing) return;
    setEditing({ ...editing, name: p.name, baseUrl: p.baseUrl, model: p.defaultModel });
    setModels([]);
    setStatusMsg(p.hint);
  };

  const fetchModels = async () => {
    if (!editing?.baseUrl.trim()) return;
    setFetchingModels(true);
    setStatusMsg("");
    try {
      const res = await apiJson<{ models: string[] }>("/ai/models", {
        method: "POST",
        body: JSON.stringify({ baseUrl: editing.baseUrl, apiKey: editing.apiKey }),
      });
      setModels(res.models || []);
      if (res.models?.length && !editing.model) {
        setEditing({ ...editing, model: res.models[0] });
      }
      setStatusMsg(`Loaded ${(res.models || []).length} models.`);
    } catch (e: unknown) {
      setStatusMsg(e instanceof Error ? e.message : "Could not fetch models");
    } finally {
      setFetchingModels(false);
    }
  };

  const testAndSave = async () => {
    if (!editing || !editing.baseUrl.trim()) return;
    setTesting(true);
    setStatusMsg("Testing provider connection...");
    try {
      const res = await callAiChat(
        [{ role: "user", content: "Reply in 4 words: Connected to StudyPlanner!" }],
        editing
      );
      const nextList = cfg.providers.some((p) => p.id === editing.id)
        ? cfg.providers.map((p) => (p.id === editing.id ? editing : p))
        : [...cfg.providers, editing];
      const nextCfg: AiConfigStore = { activeId: editing.id, providers: nextList };
      setCfg(nextCfg);
      saveAiConfig(nextCfg);
      setStatusMsg(`Connected (${res.reply.slice(0, 40)}). Saved & activated!`);
      setTimeout(() => {
        setEditing(null);
      }, 650);
    } catch (e: unknown) {
      setStatusMsg(e instanceof Error ? e.message : "Test failed");
    } finally {
      setTesting(false);
    }
  };

  const selectProvider = (id: string) => {
    const next = { ...cfg, activeId: id };
    setCfg(next);
    saveAiConfig(next);
  };

  const removeProvider = (id: string) => {
    const nextList = cfg.providers.filter((p) => p.id !== id);
    const next = {
      activeId: cfg.activeId === id ? "pollinations" : cfg.activeId,
      providers: nextList,
    };
    setCfg(next);
    saveAiConfig(next);
  };

  const testFreeProvider = async (id: BuiltinFreeId) => {
    setTestingFreeId(id);
    setFreeTestResult((prev) => ({ ...prev, [id]: "Testing..." }));
    try {
      const res = await callAiChat([{ role: "user", content: "Reply in 3 words: Working properly!" }], id);
      setFreeTestResult((prev) => ({ ...prev, [id]: `✓ OK (${res.model}): ${res.reply.slice(0, 40)}` }));
    } catch (e: unknown) {
      setFreeTestResult((prev) => ({
        ...prev,
        [id]: `⚠ ${e instanceof Error ? e.message.slice(0, 65) : "Failed"}`,
      }));
    } finally {
      setTestingFreeId(null);
    }
  };

  return (
    <div className="sp-auth-ov" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sp-card" style={{ width: "100%", maxWidth: 480, maxHeight: "88vh", overflowY: "auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>AI Tutor Providers</h3>
            <div style={{ fontSize: 12, color: "var(--muted)" }}>
              Free keyless providers (Pollinations, Puter.js, AI Horde) or custom API key
            </div>
          </div>
          <button type="button" className="sp-btn" style={{ padding: "6px 8px" }} onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {!editing ? (
          <div style={{ display: "grid", gap: 10 }}>
            {FREE_BUILTIN_PROVIDERS.map((fp) => {
              const isSelected = cfg.activeId === fp.id;
              const resTxt = freeTestResult[fp.id];
              return (
                <div
                  key={fp.id}
                  className="sp-card"
                  style={{
                    padding: 12,
                    display: "grid",
                    gap: 6,
                    borderColor: isSelected ? "var(--primary)" : "var(--border)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <button
                      type="button"
                      onClick={() => selectProvider(fp.id)}
                      style={{
                        flex: 1,
                        textAlign: "left",
                        border: 0,
                        background: "transparent",
                        cursor: "pointer",
                        color: "var(--text)",
                        padding: 0,
                      }}
                    >
                      <div style={{ fontWeight: 700, fontSize: 14, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <span>{fp.name}</span>
                        <span className="sp-badge sp-badge-free" style={{ fontSize: 10.5 }}>{fp.badge}</span>
                      </div>
                      <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 2 }}>{fp.hint}</div>
                    </button>
                    <button
                      type="button"
                      className="sp-btn"
                      style={{ padding: "5px 9px", fontSize: 11.5 }}
                      disabled={testingFreeId === fp.id}
                      onClick={() => testFreeProvider(fp.id)}
                    >
                      {testingFreeId === fp.id ? "Testing..." : "Verify"}
                    </button>
                    {isSelected && <Check size={17} color="var(--primary)" />}
                  </div>
                  {resTxt && (
                    <div
                      style={{
                        fontSize: 11.5,
                        padding: "5px 8px",
                        borderRadius: 6,
                        background: "var(--surface-2)",
                        color: resTxt.startsWith("✓") ? "var(--emerald)" : "var(--rose)",
                      }}
                    >
                      {resTxt}
                    </div>
                  )}
                </div>
              );
            })}

            {cfg.providers.map((p) => (
              <div
                key={p.id}
                className="sp-card"
                style={{
                  padding: 12,
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                  borderColor: cfg.activeId === p.id ? "var(--primary)" : "var(--border)",
                }}
              >
                <button
                  type="button"
                  onClick={() => selectProvider(p.id)}
                  style={{ flex: 1, textAlign: "left", border: 0, background: "transparent", cursor: "pointer", color: "var(--text)" }}
                >
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{p.name}</div>
                  <div style={{ fontSize: 11.5, color: "var(--muted)" }}>{p.model}</div>
                </button>
                {cfg.activeId === p.id && <Check size={16} color="var(--primary)" />}
                <button type="button" className="sp-btn" style={{ padding: "6px 9px", fontSize: 12 }} onClick={() => setEditing(p)}>
                  Edit
                </button>
                <button type="button" className="sp-btn" style={{ padding: "6px 8px", color: "var(--rose)" }} onClick={() => removeProvider(p.id)}>
                  <Trash2 size={14} />
                </button>
              </div>
            ))}

            <button type="button" className="sp-btn sp-btn-primary" onClick={startNew}>
              <Plus size={16} /> Add Custom AI Key (Groq / Gemini / OpenRouter)
            </button>
          </div>
        ) : (
          <div style={{ display: "grid", gap: 10 }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {Object.entries(AI_PRESETS).map(([k, p]) => (
                <button key={k} type="button" className="sp-btn" style={{ padding: "6px 10px", fontSize: 12 }} onClick={() => applyPreset(k)}>
                  {p.name}
                </button>
              ))}
            </div>

            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 700 }}>
              Name
              <input
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                style={{ padding: "9px 11px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
              />
            </label>

            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 700 }}>
              OpenAI-Compatible Base URL
              <input
                value={editing.baseUrl}
                onChange={(e) => setEditing({ ...editing, baseUrl: e.target.value })}
                placeholder="https://api.groq.com/openai/v1"
                style={{ padding: "9px 11px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
              />
            </label>

            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 700 }}>
              API Key
              <input
                type="password"
                value={editing.apiKey}
                onChange={(e) => setEditing({ ...editing, apiKey: e.target.value })}
                placeholder="gsk_... / AIza... / sk-or-..."
                style={{ padding: "9px 11px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
              />
            </label>

            <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
              <label style={{ flex: 1, display: "grid", gap: 4, fontSize: 12, fontWeight: 700 }}>
                Model
                {models.length > 0 ? (
                  <select
                    value={editing.model}
                    onChange={(e) => setEditing({ ...editing, model: e.target.value })}
                    style={{ padding: "9px 11px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
                  >
                    {models.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    value={editing.model}
                    onChange={(e) => setEditing({ ...editing, model: e.target.value })}
                    style={{ padding: "9px 11px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
                  />
                )}
              </label>
              <button type="button" className="sp-btn" onClick={fetchModels} disabled={fetchingModels} title="Fetch models">
                <RefreshCw size={14} className={fetchingModels ? "animate-spin" : ""} /> Fetch Models
              </button>
            </div>

            {statusMsg && (
              <div style={{ fontSize: 12, padding: "8px 10px", borderRadius: 8, background: "var(--surface-2)", color: "var(--muted)" }}>
                {statusMsg}
              </div>
            )}

            <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
              <button type="button" className="sp-btn" onClick={() => setEditing(null)}>
                Cancel
              </button>
              <button type="button" className="sp-btn sp-btn-primary" style={{ flex: 1 }} onClick={testAndSave} disabled={testing}>
                {testing ? "Testing..." : "Test & Save Provider"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
