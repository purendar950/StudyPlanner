"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Eye, EyeOff, Plus, RefreshCw, Trash2, X } from "lucide-react";
import {
  AI_PRESETS,
  AiConfigStore,
  AiProviderEntry,
  BuiltinFreeId,
  FREE_BUILTIN_PROVIDERS,
  aiHostOf,
  callAiChat,
  loadAiConfig,
  probeWorkingModels,
  resolveAiEndpoint,
  saveAiConfig,
} from "@/lib/ai-client";

function modelListsOf(p: Partial<AiProviderEntry>) {
  const work = Array.from(new Set((p.workingModels || []).filter(Boolean)));
  const workSet = new Set(work);
  const cat = Array.from(new Set((p.catalogModels || []).filter((id) => id && !workSet.has(id))));
  const cur = (p.model || "").trim();
  if (cur && !workSet.has(cur) && !cat.includes(cur)) cat.unshift(cur);
  return { work, cat, all: [...work, ...cat] };
}

export function AiSettingsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [cfg, setCfg] = useState<AiConfigStore>(() => loadAiConfig());
  const [editing, setEditing] = useState<AiProviderEntry | null>(null);
  const [manualMode, setManualMode] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [probingId, setProbingId] = useState<string | null>(null);
  const [listNote, setListNote] = useState<Record<string, string>>({});
  const [testing, setTesting] = useState(false);
  const [testingFreeId, setTestingFreeId] = useState<BuiltinFreeId | null>(null);
  const [freeTestResult, setFreeTestResult] = useState<Record<string, string>>({});
  const [statusMsg, setStatusMsg] = useState("");
  const [statusOk, setStatusOk] = useState(true);
  const probeRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (open) {
      setCfg(loadAiConfig());
    } else if (probeRef.current) {
      probeRef.current.abort();
      probeRef.current = null;
    }
  }, [open]);

  if (!open) return null;

  const stopProbe = () => {
    if (probeRef.current) {
      probeRef.current.abort();
      probeRef.current = null;
    }
    setFetchingModels(false);
    setProbingId(null);
  };

  const handleClose = () => {
    stopProbe();
    onClose();
  };

  const startNew = () => {
    stopProbe();
    setEditing({
      id: `prov_${Date.now().toString(36)}`,
      name: "",
      baseUrl: "",
      apiKey: "",
      model: "",
      appendChat: true,
      workingModels: [],
      catalogModels: [],
    });
    setManualMode(false);
    setShowKey(false);
    setStatusMsg("");
  };

  const startEdit = (p: AiProviderEntry) => {
    stopProbe();
    setEditing({
      ...p,
      appendChat: p.appendChat !== false,
      workingModels: [...(p.workingModels || [])],
      catalogModels: [...(p.catalogModels || [])],
    });
    setManualMode(false);
    setShowKey(false);
    setStatusMsg("");
  };

  const runFetchWorkingForEditor = async (target: AiProviderEntry) => {
    if (!/^https?:\/\/[^/]+/i.test(target.baseUrl.trim())) {
      setStatusOk(false);
      setStatusMsg("Enter a valid http:// or https:// Base URL first.");
      return;
    }
    stopProbe();
    const ac = new AbortController();
    probeRef.current = ac;
    setFetchingModels(true);
    setStatusOk(true);
    setStatusMsg("Fetching /models catalog and testing working models...");

    try {
      const res = await probeWorkingModels(
        target,
        (prog) => {
          if (ac.signal.aborted) return;
          setStatusOk(true);
          setStatusMsg(
            `Checked ${prog.done}/${prog.total} (${prog.catalog.length} in /models) · ${prog.working.length} working ✓`
          );
          setEditing((prev) =>
            prev
              ? {
                  ...prev,
                  workingModels: prog.working,
                  catalogModels: prog.catalog,
                  model: prev.model || prog.working[0] || prog.catalog[0] || "",
                }
              : prev
          );
        },
        ac.signal
      );
      if (ac.signal.aborted) return;

      if (res.authErr && !res.working.length) {
        setStatusOk(false);
        setStatusMsg(`✗ ${res.authErr}`);
      } else if (res.working.length) {
        setStatusOk(true);
        setStatusMsg(
          `✓ Found ${res.working.length} working model${res.working.length === 1 ? "" : "s"} (${res.catalog.length} in /models)`
        );
        setEditing((prev) =>
          prev
            ? {
                ...prev,
                workingModels: res.working,
                catalogModels: res.catalog,
                model: res.working.includes(prev.model) ? prev.model : res.working[0],
              }
            : prev
        );
      } else if (res.catalog.length) {
        setStatusOk(true);
        setStatusMsg(`Listed ${res.catalog.length} /models (0 passed quick probe) — pick one or use ✎ Manual.`);
      } else if (res.noCatalog) {
        setManualMode(true);
        setStatusOk(false);
        setStatusMsg("Endpoint has no /models list — enter Model ID manually and click ⚡ Test.");
      } else {
        setStatusOk(false);
        setStatusMsg(`Checked ${res.total} models — none replied (check API key, quota, or URL).`);
      }
    } catch (e) {
      if (!ac.signal.aborted) {
        setStatusOk(false);
        setStatusMsg(e instanceof Error ? e.message : "Could not fetch models");
      }
    } finally {
      if (probeRef.current === ac) probeRef.current = null;
      setFetchingModels(false);
    }
  };

  const applyPreset = (k: string) => {
    const p = AI_PRESETS[k];
    if (!p || !editing) return;
    const presetNames = new Set(Object.values(AI_PRESETS).map((x) => x.name));
    const next: AiProviderEntry = {
      ...editing,
      name: !editing.name.trim() || presetNames.has(editing.name.trim()) ? p.name : editing.name,
      baseUrl: p.baseUrl,
      appendChat: true,
      model: p.defaultModel,
      workingModels: [],
      catalogModels: [],
    };
    setEditing(next);
    setStatusOk(true);
    setStatusMsg(`${p.hint}. Paste your key and click 🔍 Fetch Working!`);
  };

  const testEditorConnection = async () => {
    if (!editing || !/^https?:\/\//i.test(editing.baseUrl.trim())) {
      setStatusOk(false);
      setStatusMsg("Enter a valid Base URL before testing.");
      return;
    }
    setTesting(true);
    setStatusOk(true);
    setStatusMsg("Testing custom AI endpoint...");
    try {
      const res = await callAiChat(
        [{ role: "user", content: "Reply in 5 words: Connected to StudyPlanner AI!" }],
        editing
      );
      setStatusOk(true);
      setStatusMsg(`Connected ✓ (${res.model}): ${res.reply.slice(0, 75)}`);
    } catch (e) {
      setStatusOk(false);
      setStatusMsg(`Failed: ${e instanceof Error ? e.message : "Test failed"}`);
    } finally {
      setTesting(false);
    }
  };

  const saveEditorProvider = () => {
    if (!editing || !/^https?:\/\//i.test(editing.baseUrl.trim())) {
      setStatusOk(false);
      setStatusMsg("Enter a valid http:// or https:// Base URL before saving.");
      return;
    }
    stopProbe();
    const cleaned: AiProviderEntry = {
      ...editing,
      name: editing.name.trim() || aiHostOf(editing.baseUrl),
      baseUrl: editing.baseUrl.trim(),
      apiKey: editing.apiKey.trim(),
      model: editing.model.trim(),
      appendChat: editing.appendChat !== false,
    };
    const nextList = cfg.providers.some((p) => p.id === cleaned.id)
      ? cfg.providers.map((p) => (p.id === cleaned.id ? cleaned : p))
      : [...cfg.providers, cleaned];
    const nextCfg: AiConfigStore = { ...cfg, activeId: cleaned.id, providers: nextList };
    setCfg(nextCfg);
    saveAiConfig(nextCfg);
    setEditing(null);
  };

  const selectProvider = (id: string) => {
    const next = { ...cfg, activeId: id };
    setCfg(next);
    saveAiConfig(next);
  };

  const changeProviderModel = (id: string, model: string) => {
    const nextList = cfg.providers.map((p) => (p.id === id ? { ...p, model } : p));
    const next = { ...cfg, providers: nextList };
    setCfg(next);
    saveAiConfig(next);
  };

  const probeInList = async (p: AiProviderEntry) => {
    stopProbe();
    const ac = new AbortController();
    probeRef.current = ac;
    setProbingId(p.id);
    setListNote((prev) => ({ ...prev, [p.id]: "Fetching & verifying models..." }));
    try {
      const res = await probeWorkingModels(
        p,
        (prog) => {
          if (ac.signal.aborted) return;
          setListNote((prev) => ({
            ...prev,
            [p.id]: `Checked ${prog.done}/${prog.total} (${prog.catalog.length} in /models) · ${prog.working.length} working ✓`,
          }));
        },
        ac.signal
      );
      if (ac.signal.aborted) return;
      const fresh = loadAiConfig();
      const nextList = fresh.providers.map((x) => {
        if (x.id !== p.id) return x;
        const pick = res.working[0] || res.catalog[0] || x.model;
        return {
          ...x,
          workingModels: res.working,
          catalogModels: res.catalog,
          model: x.model && (res.working.includes(x.model) || res.catalog.includes(x.model)) ? x.model : pick,
        };
      });
      const next = { ...fresh, providers: nextList };
      setCfg(next);
      saveAiConfig(next);
      setListNote((prev) => ({
        ...prev,
        [p.id]: res.working.length
          ? `✓ ${res.working.length} working · ${res.catalog.length} /models`
          : res.authErr
            ? `✗ ${res.authErr}`
            : `Listed ${res.catalog.length} /models`,
      }));
    } catch (e) {
      setListNote((prev) => ({ ...prev, [p.id]: `✗ ${e instanceof Error ? e.message : "Failed"}` }));
    } finally {
      if (probeRef.current === ac) probeRef.current = null;
      setProbingId(null);
    }
  };

  const removeProvider = (id: string) => {
    const nextList = cfg.providers.filter((p) => p.id !== id);
    const next = {
      ...cfg,
      activeId: cfg.activeId === id ? nextList[0]?.id || "pollinations" : cfg.activeId,
      providers: nextList,
    };
    setCfg(next);
    saveAiConfig(next);
  };

  const toggleFallback = (checked: boolean) => {
    const next = { ...cfg, autoFallback: checked };
    setCfg(next);
    saveAiConfig(next);
  };

  const testFreeProvider = async (id: BuiltinFreeId) => {
    setTestingFreeId(id);
    setFreeTestResult((prev) => ({ ...prev, [id]: "Testing..." }));
    try {
      const res = await callAiChat([{ role: "user", content: "Reply in 3 words: Working properly!" }], id);
      setFreeTestResult((prev) => ({ ...prev, [id]: `✓ OK (${res.model}): ${res.reply.slice(0, 45)}` }));
    } catch (e: unknown) {
      setFreeTestResult((prev) => ({
        ...prev,
        [id]: `⚠ ${e instanceof Error ? e.message.slice(0, 65) : "Failed"}`,
      }));
    } finally {
      setTestingFreeId(null);
    }
  };

  const editorLists = editing ? modelListsOf(editing) : { work: [], cat: [], all: [] };
  const epPreview = editing ? resolveAiEndpoint(editing.baseUrl, editing.appendChat !== false) : "";

  return (
    <div className="sp-auth-ov" onClick={(e) => e.target === e.currentTarget && handleClose()}>
      <div className="sp-card" style={{ width: "100%", maxWidth: 520, maxHeight: "90vh", overflowY: "auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>
              {editing
                ? editing.baseUrl
                  ? `✎ Edit: ${editing.name || aiHostOf(editing.baseUrl)}`
                  : "➕ Add Custom Provider"
                : `🤖 AI Providers (${cfg.providers.length} Custom + 3 Free)`}
            </h3>
            <div style={{ fontSize: 12, color: "var(--muted)" }}>
              {editing
                ? "Pick a preset or paste any OpenAI-compatible URL / Cloudflare Worker"
                : "Pollinations is Free Default · Add Groq, OpenRouter, Gemini, Cerebras & more"}
            </div>
          </div>
          <button type="button" className="sp-btn" style={{ padding: "6px 8px" }} onClick={handleClose}>
            <X size={16} />
          </button>
        </div>

        {!editing ? (
          <div style={{ display: "grid", gap: 9 }}>
            {FREE_BUILTIN_PROVIDERS.map((fp) => {
              const isSelected = cfg.activeId === fp.id;
              const resTxt = freeTestResult[fp.id];
              return (
                <div
                  key={fp.id}
                  className="sp-card"
                  style={{
                    padding: 11,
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
                      <div style={{ fontWeight: 700, fontSize: 13.5, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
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

            {cfg.providers.map((p) => {
              const isSelected = cfg.activeId === p.id;
              const lists = modelListsOf(p);
              const note = listNote[p.id];
              return (
                <div
                  key={p.id}
                  className="sp-card"
                  style={{
                    padding: 11,
                    display: "grid",
                    gap: 8,
                    borderColor: isSelected ? "var(--primary)" : "var(--border)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <button
                      type="button"
                      onClick={() => selectProvider(p.id)}
                      style={{ flex: 1, textAlign: "left", border: 0, background: "transparent", cursor: "pointer", color: "var(--text)", padding: 0 }}
                    >
                      <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                        🔌 {p.name || aiHostOf(p.baseUrl)}
                      </div>
                      <div style={{ fontSize: 11.5, color: "var(--muted)" }}>
                        {note || `${aiHostOf(p.baseUrl)}${p.model ? ` · ${p.model}` : ""}${lists.work.length ? ` · ${lists.work.length} working` : ""}`}
                      </div>
                    </button>
                    {isSelected && <Check size={16} color="var(--primary)" />}
                    <button type="button" className="sp-btn" style={{ padding: "5px 9px", fontSize: 11.5 }} onClick={() => startEdit(p)}>
                      ✎ Edit
                    </button>
                    <button type="button" className="sp-btn" style={{ padding: "5px 8px", color: "var(--rose)" }} onClick={() => removeProvider(p.id)}>
                      <Trash2 size={14} />
                    </button>
                  </div>

                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <select
                      value={p.model}
                      onChange={(e) => changeProviderModel(p.id, e.target.value)}
                      style={{
                        flex: 1,
                        padding: "6px 9px",
                        fontSize: 12,
                        borderRadius: 8,
                        border: "1px solid var(--border)",
                        background: "var(--surface-2)",
                        color: "var(--text)",
                      }}
                    >
                      {lists.all.length === 0 && <option value="">No models fetched — tap 🔍</option>}
                      {lists.work.length > 0 && (
                        <optgroup label={`✓ Verified Working (${lists.work.length})`}>
                          {lists.work.map((m) => (
                            <option key={m} value={m}>✓ {m}</option>
                          ))}
                        </optgroup>
                      )}
                      {lists.cat.length > 0 && (
                        <optgroup label={`📋 All /models (${lists.cat.length})`}>
                          {lists.cat.map((m) => (
                            <option key={m} value={m}>{m}</option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                    <button
                      type="button"
                      className="sp-btn"
                      style={{ padding: "6px 9px", fontSize: 12 }}
                      disabled={probingId === p.id}
                      onClick={() => probeInList(p)}
                      title="Fetch & verify working models"
                    >
                      {probingId === p.id ? "⏳" : "🔍"}
                    </button>
                  </div>
                </div>
              );
            })}

            <button
              type="button"
              className="sp-btn"
              style={{ borderStyle: "dashed", justifyContent: "center", fontWeight: 700 }}
              onClick={startNew}
            >
              <Plus size={16} /> Add Custom Provider ({cfg.providers.length} saved)
            </button>

            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--muted)", cursor: "pointer", padding: "2px 4px" }}>
              <input
                type="checkbox"
                checked={cfg.autoFallback !== false}
                onChange={(e) => toggleFallback(e.target.checked)}
              />
              Auto-fallback to next saved provider (and Pollinations / AI Horde) if limit reached
            </label>
          </div>
        ) : (
          <div style={{ display: "grid", gap: 10 }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {Object.entries(AI_PRESETS).map(([k, p]) => (
                <button key={k} type="button" className="sp-btn" style={{ padding: "5px 10px", fontSize: 11.5 }} onClick={() => applyPreset(k)}>
                  {p.name}
                </button>
              ))}
            </div>

            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 700 }}>
              Provider Name
              <input
                value={editing.name}
                placeholder="e.g. Groq Free / OpenRouter / My Worker"
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                style={{ padding: "8px 11px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
              />
            </label>

            <div style={{ display: "grid", gap: 4 }}>
              <label style={{ fontSize: 12, fontWeight: 700 }}>Base URL</label>
              <input
                value={editing.baseUrl}
                onChange={(e) => setEditing({ ...editing, baseUrl: e.target.value })}
                placeholder="https://api.groq.com/openai/v1"
                style={{ padding: "8px 11px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
              />
              <div style={{ fontSize: 11, color: "var(--muted)" }}>
                {epPreview ? `Endpoint: ${epPreview}` : "Enter an OpenAI-compatible Base URL or Worker URL"}
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "var(--muted)", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={editing.appendChat !== false}
                  onChange={(e) => setEditing({ ...editing, appendChat: e.target.checked })}
                />
                Append <code>/chat/completions</code> automatically
              </label>
            </div>

            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 700 }}>
              <span>API Key <span style={{ fontWeight: 400, color: "var(--muted)" }}>(optional for localhost / Worker)</span></span>
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  type={showKey ? "text" : "password"}
                  value={editing.apiKey}
                  onChange={(e) => setEditing({ ...editing, apiKey: e.target.value })}
                  placeholder="sk-... / gsk_... / AIza..."
                  style={{ flex: 1, padding: "8px 11px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
                />
                <button type="button" className="sp-btn" style={{ padding: "8px 10px" }} onClick={() => setShowKey((s) => !s)}>
                  {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </label>

            <div style={{ display: "grid", gap: 6 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 700 }}>Working Model <span style={{ fontWeight: 400, color: "var(--muted)" }}>(auto-verified)</span></span>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className="sp-btn"
                    style={{ padding: "5px 9px", fontSize: 11.5 }}
                    onClick={() => runFetchWorkingForEditor(editing)}
                    disabled={fetchingModels}
                  >
                    <RefreshCw size={12} className={fetchingModels ? "animate-spin" : ""} /> {fetchingModels ? "Checking..." : "🔍 Fetch Working"}
                  </button>
                  <button
                    type="button"
                    className="sp-btn"
                    style={{ padding: "5px 9px", fontSize: 11.5 }}
                    onClick={() => setManualMode((m) => !m)}
                  >
                    {manualMode ? "▾ Dropdown" : "✎ Manual"}
                  </button>
                </div>
              </div>

              {!manualMode ? (
                <select
                  value={editing.model}
                  onChange={(e) => setEditing({ ...editing, model: e.target.value })}
                  style={{ padding: "8px 11px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
                >
                  {editorLists.all.length === 0 && <option value={editing.model}>{editing.model || "Enter Base URL & API key → Fetch Working"}</option>}
                  {editorLists.work.length > 0 && (
                    <optgroup label={`✓ Verified Working (${editorLists.work.length})`}>
                      {editorLists.work.map((m) => (
                        <option key={m} value={m}>✓ {m}</option>
                      ))}
                    </optgroup>
                  )}
                  {editorLists.cat.length > 0 && (
                    <optgroup label={`📋 All /models (${editorLists.cat.length})`}>
                      {editorLists.cat.map((m) => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                    </optgroup>
                  )}
                </select>
              ) : (
                <input
                  value={editing.model}
                  placeholder="Manual Model ID (e.g. llama-3.3-70b-versatile)"
                  onChange={(e) => setEditing({ ...editing, model: e.target.value })}
                  style={{ padding: "8px 11px", borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
                />
              )}
            </div>

            {statusMsg && (
              <div
                style={{
                  fontSize: 12,
                  padding: "8px 10px",
                  borderRadius: 8,
                  background: "var(--surface-2)",
                  color: statusOk ? "var(--emerald)" : "var(--rose)",
                }}
              >
                {statusMsg}
              </div>
            )}

            <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
              <button type="button" className="sp-btn" onClick={testEditorConnection} disabled={testing}>
                {testing ? "Testing..." : "⚡ Test"}
              </button>
              <button type="button" className="sp-btn" onClick={() => { stopProbe(); setEditing(null); }}>
                ← Back
              </button>
              <button type="button" className="sp-btn sp-btn-primary" style={{ flex: 1 }} onClick={saveEditorProvider}>
                Save &amp; Use
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
