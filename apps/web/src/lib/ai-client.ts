"use client";

import { apiFetch, apiJson } from "./api";
import { readAiStream, type ChatStream } from "./ai-stream";
import { getLocalProfile } from "./supabase";
import type { LangText, QuizQuestion, TestRunMode } from "./types";
import { pickImg, pickLang } from "@/components/MathText";

export interface AiProviderEntry {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  apiKeys?: string[];
  accountIds?: string[];
  model: string;
  appendChat?: boolean;
  workingModels?: string[];
  catalogModels?: string[];
  mode?: "openai" | "horde";
}

export type BuiltinFreeId = "pollinations" | "puter" | "aihorde";

export const FREE_BUILTIN_PROVIDERS: Array<{
  id: BuiltinFreeId;
  name: string;
  short: string;
  badge: string;
  hint: string;
}> = [
  {
    id: "pollinations",
    name: "🌸 Pollinations AI",
    short: "Pollinations",
    badge: "Free Default",
    hint: "No API key needed · Instant OpenAI-compatible AI via text.pollinations.ai",
  },
  {
    id: "puter",
    name: "☁️ Puter.js AI",
    short: "Puter.js",
    badge: "Free Keyless SDK",
    hint: "Runs client-side via js.puter.com/v2/ (end-user Puter session, zero key exposure)",
  },
  {
    id: "aihorde",
    name: "🌐 AI Horde",
    short: "AI Horde",
    badge: "Free · 0000000000",
    hint: "Community Stable Horde text queue using anonymous key 0000000000 (slower queue)",
  },
];

export interface AiConfigStore {
  activeId: string; // "pollinations" | "puter" | "aihorde" | provider.id
  autoFallback?: boolean;
  providers: AiProviderEntry[];
}

export interface ChatMsg {
  role: "system" | "user" | "assistant";
  content: string;
  display?: string;
  image?: string;
}

function wireMessage(m:ChatMsg) {
  return { role:m.role, content:m.image ? [
    {type:"text",text:m.content}, {type:"image_url",image_url:{url:m.image}}
  ] : m.content };
}

export interface SmartPill {
  id: string;
  label: string;
  prompt: string;
  kind?: "chat" | "related_pyqs" | "reveal";
}

export const AI_CFG_KEY = "sp_ai_cfg_v1";

export const AI_PRESETS: Record<string, { name: string; baseUrl: string; defaultModel: string; hint: string }> = {
  openrouter: {
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "meta-llama/llama-3.3-70b-instruct:free",
    hint: "Free & paid models via openrouter.ai",
  },
  groq: {
    name: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
    hint: "Fast free Llama 3.3 / DeepSeek models from console.groq.com",
  },
  cerebras: {
    name: "Cerebras",
    baseUrl: "https://api.cerebras.ai/v1",
    defaultModel: "llama-3.3-70b",
    hint: "Ultra-fast inference from cloud.cerebras.ai",
  },
  sambanova: {
    name: "SambaNova",
    baseUrl: "https://api.sambanova.ai/v1",
    defaultModel: "Meta-Llama-3.3-70B-Instruct",
    hint: "Free API tier via cloud.sambanova.ai",
  },
  together: {
    name: "Together AI",
    baseUrl: "https://api.together.xyz/v1",
    defaultModel: "meta-llama/Llama-3.3-70B-Instruct-Turbo-Free",
    hint: "Open weights models from api.together.xyz",
  },
  mistral: {
    name: "Mistral",
    baseUrl: "https://api.mistral.ai/v1",
    defaultModel: "mistral-small-latest",
    hint: "Free tier via console.mistral.ai",
  },
  gemini: {
    name: "Gemini OpenAI",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-2.0-flash",
    hint: "Free Gemini API key from aistudio.google.com",
  },
  opencode: {
    name: "OpenCode Zen",
    baseUrl: "https://opencode.ai/zen/v1",
    defaultModel: "big-pickle",
    hint: "OpenCode Zen OpenAI-compatible endpoint",
  },
  cloudflare: {
    name: "Cloudflare AI",
    baseUrl: "https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>/ai/v1",
    defaultModel: "@cf/moonshotai/kimi-k2.7-code",
    hint: "Enter your Cloudflare Account ID (or paste your /ai/run/... URL) + Workers AI API token",
  },
  ollama: {
    name: "Ollama Local",
    baseUrl: "http://127.0.0.1:11434/v1",
    defaultModel: "llama3.2",
    hint: "Local Ollama / LM Studio server on device",
  },
};

export function extractCloudflareAccountId(baseUrl: string): string {
  const m = String(baseUrl || "").match(/api\.cloudflare\.com\/client\/v4\/accounts\/([^/\s?#]*)/i);
  if (!m || m[1] === "<ACCOUNT_ID>") return "";
  return m[1];
}

export function parseCloudflareAiInput(raw: string): { accountId: string; model?: string; baseUrl: string } | null {
  const s = String(raw || "").trim();
  const m = s.match(/https?:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/([a-z0-9_-]{8,64})\/ai(?:\/(run\/([^\s"'\\?#]+)|v1))?/i);
  if (m && m[1] !== "<ACCOUNT_ID>") {
    const accountId = m[1];
    const model = m[3] ? m[3].replace(/\/+$/, "") : undefined;
    return {
      accountId,
      model,
      baseUrl: `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1`,
    };
  }
  const accOnly = s.match(/^[a-f0-9]{32}$/i);
  if (accOnly) {
    const accountId = accOnly[0];
    return {
      accountId,
      baseUrl: `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1`,
    };
  }
  return null;
}

export function aiHostOf(u: string): string {
  try {
    return new URL(u).host;
  } catch {
    return String(u || "Custom").slice(0, 28);
  }
}

export function resolveAiEndpoint(baseUrl: string, appendChat = true, accountId?: string): string {
  let clean = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (!clean) return "";
  const cleanAcct = String(accountId || "").trim().replace(/[^a-zA-Z0-9_-]/g, "");
  if (cleanAcct && cleanAcct !== "<ACCOUNT_ID>" && /api\.cloudflare\.com/i.test(clean)) {
    clean = clean.replace(/(\/client\/v4\/accounts\/)([^/?#]+)/i, `$1${cleanAcct}`);
  }
  if (!appendChat || /\/ai\/run\//i.test(clean) || /\/(chat\/completions|responses|messages)$/i.test(clean)) return clean;
  return `${clean}/chat/completions`;
}

export function resolveProviderBaseForAccount(baseUrl: string, accountId?: string): string {
  const clean = String(baseUrl || "").trim().replace(/\/+$/, "");
  const cleanAcct = String(accountId || "").trim().replace(/[^a-zA-Z0-9_-]/g, "");
  if (cleanAcct && cleanAcct !== "<ACCOUNT_ID>" && /api\.cloudflare\.com/i.test(clean)) {
    return clean.replace(/(\/client\/v4\/accounts\/)([^/?#]+)/i, `$1${cleanAcct}`);
  }
  return clean;
}

function aiRootBase(baseUrl: string): string {
  return String(baseUrl || "")
    .trim()
    .replace(/\/+(chat\/completions|responses|messages)?\/?$/i, "")
    .replace(/\/+$/, "");
}

function normalizeModelList(arr?: unknown[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  if (!Array.isArray(arr)) return out;
  for (const item of arr) {
    const id = String(typeof item === "string" ? item : (item as { id?: string })?.id || "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function normalizeActiveId(id?: string): string {
  if (!id || id === "builtin") return "pollinations";
  return id;
}

export function normalizeApiKeys(apiKey?: string, apiKeys?: unknown[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const addRaw = (raw: unknown) => {
    for (const part of String(raw || "").split(/[\r\n,]+/)) {
      const k = part.trim();
      if (k && !seen.has(k)) {
        seen.add(k);
        out.push(k);
      }
    }
  };
  addRaw(apiKey);
  if (Array.isArray(apiKeys)) {
    for (const item of apiKeys) addRaw(item);
  }
  return out;
}

export function providerApiKeys(prov?: Pick<AiProviderEntry, "apiKey" | "apiKeys"> | null): string[] {
  if (!prov) return [];
  return normalizeApiKeys(prov.apiKey, prov.apiKeys);
}

export function providerKeyAccountPairs(
  prov?: Pick<AiProviderEntry, "baseUrl" | "apiKey" | "apiKeys" | "accountIds"> | null
): Array<{ key: string; accountId: string }> {
  if (!prov) return [{ key: "", accountId: "" }];
  const keys = normalizeApiKeys(prov.apiKey, prov.apiKeys);
  const baseAcct = extractCloudflareAccountId(prov.baseUrl || "");
  const rawAccts = Array.isArray(prov.accountIds) ? prov.accountIds : [];
  if (!keys.length) return [{ key: "", accountId: String(rawAccts[0] || baseAcct || "").trim() }];
  return keys.map((key, idx) => ({
    key,
    accountId: String(rawAccts[idx] || baseAcct || "").trim(),
  }));
}

function normalizeProvider(x: Partial<AiProviderEntry>): AiProviderEntry {
  const keys = normalizeApiKeys(x.apiKey, x.apiKeys);
  const rawAccts = Array.isArray(x.accountIds) ? x.accountIds.map((a) => String(a || "").trim()) : [];
  return {
    id: String(x.id || ""),
    name: String(x.name || aiHostOf(String(x.baseUrl || ""))),
    baseUrl: String(x.baseUrl || ""),
    apiKey: keys[0] || "",
    apiKeys: keys,
    accountIds: rawAccts.slice(0, Math.max(keys.length, rawAccts.length)),
    model: String(x.model || ""),
    appendChat: x.appendChat !== false,
    workingModels: normalizeModelList(x.workingModels),
    catalogModels: normalizeModelList(x.catalogModels),
    mode: x.mode,
  };
}

function sanitizeConfigStore(cfg: Partial<AiConfigStore>): AiConfigStore {
  const providers = Array.isArray(cfg.providers)
    ? cfg.providers.filter((x) => x && typeof x === "object" && x.id).map(normalizeProvider)
    : [];
  return {
    activeId: normalizeActiveId(cfg.activeId),
    autoFallback: cfg.autoFallback !== false,
    providers,
  };
}

// Keep pending credentials only for this tab. Persist server-issued references only.
let pending: { owner?: string; config: AiConfigStore } | null = null;
const isStoredKey = (key: string) => /^spref_[a-f0-9]{32}$/.test(key);

export function loadAiConfig(): AiConfigStore {
  if (typeof window === "undefined") return { activeId: "pollinations", autoFallback: true, providers: [] };
  try {
    if (pending && pending.owner === getLocalProfile()?.id) return sanitizeConfigStore(pending.config);
    const raw = localStorage.getItem(AI_CFG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as AiConfigStore & { owner?: string };
      if (parsed && Array.isArray(parsed.providers) && (!parsed.owner || parsed.owner === getLocalProfile()?.id)) {
        return sanitizeConfigStore(parsed);
      }
    }
  } catch {}
  return { activeId: "pollinations", autoFallback: true, providers: [] };
}

let _cloudSyncTimer: number | null = null;
let configRevision = 0;

export async function saveAiConfigToAccount(cfg: AiConfigStore): Promise<{ ok: boolean; error?: string }> {
  if (typeof window === "undefined" || !getLocalProfile()) {
    return { ok: false, error: "Sign in to sync to your account." };
  }
  const clean = sanitizeConfigStore(cfg);
  try {
    const revision = configRevision;
    const owner = getLocalProfile()?.id;
    const result = await apiJson<{ ok: boolean; config?: AiConfigStore }>("/ai/config", {
      method: "PUT",
      body: JSON.stringify(clean),
    });
    if (result?.config && revision === configRevision && owner === getLocalProfile()?.id) {
      writeLocalAiConfig(result.config);
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not sync AI settings" };
  }
}

export async function syncAiConfigFromAccount(): Promise<AiConfigStore | null> {
  const owner = getLocalProfile()?.id;
  if (typeof window === "undefined" || !owner) return null;
  const revision = configRevision;
  try {
    const res = await apiJson<{ ok: boolean; config?: AiConfigStore | null }>("/ai/config");
    if (owner !== getLocalProfile()?.id) return null;
    if (revision !== configRevision || _cloudSyncTimer !== null) return loadAiConfig();
    const remote = res?.config ? sanitizeConfigStore(res.config) : null;
    const local = loadAiConfig();

    if (!remote) {
      if (local.providers.length > 0 || local.activeId !== "pollinations") {
        writeLocalAiConfig(local);
        void saveAiConfigToAccount(local);
      }
      return local;
    }

    // Server references are authoritative. Never merge a stale key into a
    // provider whose URL or owner may have changed on another device.
    const extras = local.providers.filter(p => !remote.providers.some(r=>r.id===p.id)
      && providerApiKeys(p).some(k=>!isStoredKey(k)));
    const merged = {...remote, providers: [...remote.providers, ...extras]};
    writeLocalAiConfig(merged);
    if (extras.length) await saveAiConfigToAccount(merged);
    return loadAiConfig();
  } catch {
    return null;
  }
}

function writeLocalAiConfig(cfg: AiConfigStore): void {
  if (typeof window === "undefined") return;
  try {
    const clean = sanitizeConfigStore(cfg);
    configRevision++;
    const owner = getLocalProfile()?.id;
    const hasRaw = clean.providers.some(p=>providerApiKeys(p).some(k=>!isStoredKey(k)));
    pending = hasRaw ? {owner, config:clean} : null;
    if (!hasRaw) localStorage.setItem(AI_CFG_KEY, JSON.stringify({ ...clean, owner }));
    window.dispatchEvent(new Event("spAiConfigUpdated"));
  } catch {}
}

export function clearLocalAiConfig(): void {
  if (typeof window === "undefined") return;
  if (_cloudSyncTimer !== null) window.clearTimeout(_cloudSyncTimer);
  _cloudSyncTimer = null;
  pending = null;
  configRevision++;
  try {
    localStorage.removeItem(AI_CFG_KEY);
    window.dispatchEvent(new Event("spAiConfigUpdated"));
  } catch {}
}

export function saveAiConfig(cfg: AiConfigStore, syncCloud = true): void {
  writeLocalAiConfig(cfg);
  if (syncCloud && typeof window !== "undefined" && getLocalProfile()) {
    const owner = getLocalProfile()?.id;
    if (_cloudSyncTimer) window.clearTimeout(_cloudSyncTimer);
    const snapshot = sanitizeConfigStore(cfg);
    _cloudSyncTimer = window.setTimeout(() => {
      _cloudSyncTimer = null;
      if (owner && owner === getLocalProfile()?.id) void saveAiConfigToAccount(snapshot);
    }, 350);
  }
}

export function switchFreeAiProvider(id: BuiltinFreeId): AiConfigStore {
  const cur = loadAiConfig();
  const next: AiConfigStore = { ...cur, activeId: id };
  saveAiConfig(next);
  return next;
}

export function getActiveProvider(cfg: AiConfigStore): AiProviderEntry | null {
  const id = normalizeActiveId(cfg.activeId);
  if (id === "pollinations" || id === "puter" || id === "aihorde") return null;
  return cfg.providers.find((p) => p.id === id) || null;
}

export function getActiveBuiltinId(cfg?: AiConfigStore): BuiltinFreeId | null {
  const c = cfg || loadAiConfig();
  const id = normalizeActiveId(c.activeId);
  if (id === "pollinations" || id === "puter" || id === "aihorde") return id;
  if (!getActiveProvider(c)) return "pollinations";
  return null;
}

export function getActiveProviderLabel(cfg?: AiConfigStore): string {
  const c = cfg || loadAiConfig();
  const p = getActiveProvider(c);
  if (p) return `${p.name} · ${p.model || "auto"}`;
  const bid = getActiveBuiltinId(c) || "pollinations";
  const b = FREE_BUILTIN_PROVIDERS.find((x) => x.id === bid) || FREE_BUILTIN_PROVIDERS[0];
  return `${b.name} (${b.badge})`;
}

export function getActiveProviderShortLabel(cfg?: AiConfigStore): string {
  const c = cfg || loadAiConfig();
  const p = getActiveProvider(c);
  if (p) return p.name;
  const bid = getActiveBuiltinId(c) || "pollinations";
  const b = FREE_BUILTIN_PROVIDERS.find((x) => x.id === bid) || FREE_BUILTIN_PROVIDERS[0];
  return b.short;
}

interface PuterWindow extends Window {
  puter?: {
    ai?: {
      chat?: (
        promptOrMessages: string | Array<{ role: string; content: string }>,
        options?: { model?: string; temperature?: number }
      ) => Promise<unknown>;
    };
  };
}

let puterLoadPromise: Promise<void> | null = null;

function ensurePuterSdk(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("Puter.js only runs in browser"));
  const w = window as PuterWindow;
  if (w.puter?.ai?.chat) return Promise.resolve();
  if (puterLoadPromise) return puterLoadPromise;

  puterLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-sp-puter="1"]');
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("Failed to load Puter.js SDK")), { once: true });
      return;
    }
    const scr = document.createElement("script");
    scr.src = "https://js.puter.com/v2/";
    scr.async = true;
    scr.dataset.spPuter = "1";
    const timer = window.setTimeout(() => {
      puterLoadPromise = null;
      reject(new Error("Timed out loading Puter.js SDK (js.puter.com)"));
    }, 15000);
    scr.onload = () => {
      window.clearTimeout(timer);
      if ((window as PuterWindow).puter?.ai?.chat) resolve();
      else {
        puterLoadPromise = null;
        reject(new Error("Puter.js loaded without puter.ai.chat"));
      }
    };
    scr.onerror = () => {
      window.clearTimeout(timer);
      puterLoadPromise = null;
      reject(new Error("Failed to load Puter.js script"));
    };
    document.head.appendChild(scr);
  });

  return puterLoadPromise;
}

function extractPuterText(res: unknown): string {
  if (typeof res === "string") return res.trim();
  if (res && typeof res === "object") {
    const o = res as Record<string, unknown>;
    const msg = o.message as Record<string, unknown> | undefined;
    if (msg && typeof msg.content === "string") return msg.content.trim();
    if (msg && Array.isArray(msg.content)) {
      return msg.content
        .map((c) => (typeof c === "string" ? c : (c as { text?: string })?.text || ""))
        .join("")
        .trim();
    }
    if (typeof o.text === "string") return o.text.trim();
    if (typeof o.content === "string") return o.content.trim();
  }
  return String(res || "").trim();
}

async function callPuterBrowserChat(
  messages: ChatMsg[], signal?: AbortSignal
): Promise<{ reply: string; provider: string; model: string }> {
  await ensurePuterSdk();
  signal?.throwIfAborted();
  const w = window as PuterWindow;
  if (!w.puter?.ai?.chat) throw new Error("Puter.js AI SDK is not ready in this browser.");
  const payload = messages.map((m) => ({ role: m.role, content: m.content }));
  const res = await w.puter.ai.chat(payload, { model: "gpt-4o-mini" });
  const reply = extractPuterText(res);
  if (!reply) throw new Error("Puter.js returned an empty response.");
  return { reply, provider: "Puter.js AI", model: "gpt-4o-mini" };
}

async function callPollinationsDirect(
  messages: ChatMsg[], stream?: ChatStream
): Promise<{ reply: string; provider: string; model: string }> {
  let lastErr = "Pollinations request failed";
  for (const model of ["openai-fast", "openai"]) {
    const send = (streaming: boolean) => fetch("https://text.pollinations.ai/openai", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: streaming ? "text/event-stream, application/json" : "application/json" },
      signal: stream?.signal,
      body: JSON.stringify({
        ...(streaming ? {stream:true} : {}),
        model,
        messages: messages.map(wireMessage),
        temperature: 0.45,
        max_tokens: 1200,
      }),
    });
    let res = await send(!!stream);
    if (stream && [400,406,422].includes(res.status)) res = await send(false);
    if (res.ok) {
      if (stream && res.headers.get("content-type")?.includes("text/event-stream")) {
        return readAiStream(res, stream, "Pollinations AI", model);
      }
      const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }>; text?: string };
      const reply = (data.choices?.[0]?.message?.content || data.text || "").trim();
      if (reply) return { reply, provider: "Pollinations AI", model };
      lastErr = "Pollinations returned an empty response.";
      continue;
    }
    const txt = await res.text().catch(() => "");
    lastErr = `Pollinations (${res.status}): ${txt.slice(0, 180) || res.statusText}`;
    if (res.status === 402 || res.status === 429) break;
  }
  throw new Error(lastErr);
}

async function callHordeDirect(
  messages: ChatMsg[], signal?: AbortSignal
): Promise<{ reply: string; provider: string; model: string }> {
  const prompt = [
    ...messages.map((m) =>
      m.role === "system"
        ? `Instructions:\n${m.content.trim()}`
        : m.role === "assistant"
          ? `Mentor: ${m.content.trim()}`
          : `Student: ${m.content.trim()}`
    ),
    "Mentor:",
  ].join("\n\n");

  const sub = await fetch("https://aihorde.net/api/v2/generate/text/async", {
    method: "POST", signal,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      apikey: "0000000000",
      "Client-Agent": "StudyPlanner:1.0:studyplanner",
    },
    body: JSON.stringify({
      prompt,
      params: {
        max_length: 420,
        max_context_length: 2048,
        temperature: 0.45,
        stop_sequence: ["\nStudent:", "\nUser:", "\nQ:", "<|im_end|>"],
      },
    }),
  });
  if (!sub.ok) throw new Error(`AI Horde (${sub.status}): ${sub.statusText}`);
  const { id } = (await sub.json()) as { id?: string };
  if (!id) throw new Error("AI Horde did not return a job ID.");

  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    signal?.throwIfAborted();
    const st = await fetch(`https://aihorde.net/api/v2/generate/text/status/${id}`, {
      signal,
      headers: { Accept: "application/json" },
    });
    if (!st.ok) continue;
    const body = (await st.json()) as {
      done?: boolean;
      faulted?: boolean;
      generations?: Array<{ text?: string; model?: string }>;
    };
    if (body.faulted) throw new Error("AI Horde generation faulted — please retry.");
    if (body.done) {
      const text = (body.generations?.[0]?.text || "").trim();
      if (!text) throw new Error("AI Horde returned an empty response.");
      return { reply: text, provider: "AI Horde Free", model: body.generations?.[0]?.model || "community" };
    }
  }
  throw new Error("AI Horde queue timed out (45s) — please try Pollinations or retry.");
}

function buildDirectHeaders(endpoint: string, apiKey: string): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json" };
  if (apiKey?.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;
  if (/openrouter\.ai/i.test(endpoint) && typeof window !== "undefined") {
    headers["HTTP-Referer"] = window.location.origin;
    headers["X-Title"] = "StudyPlanner AI Tutor";
  }
  return headers;
}

function rankAndFilterChatModels(rawList: unknown[], preferredModel = ""): string[] {
  const BAD_RE = /(whisper|tts|dall-e|embedding|moderation|realtime|audio|transcribe|rerank|guard|vision-preview|image|stable-diffusion|flux-|sdxl|bge-|resnet|m2m100|melotts|aura-|nova-2)/i;
  const FAST_RE = /(free|flash|mini|turbo|instant|70b|8b|scout|deepseek|qwen|gemma|llama|kimi|glm|gpt-oss|mistral)/i;
  const scored: Array<{ id: string; score: number }> = [];
  const seen = new Set<string>();
  for (const m of rawList) {
    const obj = (typeof m === "object" && m ? m : {}) as {
      id?: string;
      name?: string;
      task?: { name?: string };
      cost?: { text?: { input?: { price?: number } } };
      pricing?: { prompt?: string };
    };
    if (obj?.task?.name && !/text generation/i.test(String(obj.task.name))) continue;
    const rawId = String(obj?.id || "").trim();
    const rawName = String(obj?.name || "").trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawId);
    const id = typeof m === "string"
      ? m.trim()
      : (rawName && (rawName.startsWith("@") || isUuid) ? rawName : rawId || rawName);
    if (!id || seen.has(id) || BAD_RE.test(id)) continue;
    seen.add(id);
    const isFree = /:free$/i.test(id) || obj?.cost?.text?.input?.price === 0 || String(obj?.pricing?.prompt) === "0";
    let score = 0;
    if (preferredModel && id === preferredModel) score += 2000;
    if (isFree) score += 1000;
    if (FAST_RE.test(id)) score += 200;
    scored.push({ id, score });
  }
  scored.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return scored.map((x) => x.id);
}

export async function fetchProviderModelCandidates(
  baseUrl: string,
  apiKey: string,
  apiKeys?: string[],
  preferredModel = "",
  accountIds?: string[]
): Promise<string[]> {
  const root = aiRootBase(baseUrl);
  if (!/^https?:\/\//i.test(root)) throw new Error("Invalid Base URL");

  const keys = normalizeApiKeys(apiKey, apiKeys);
  if (keys.some(isStoredKey)) {
    const result = await apiJson<{ models: string[] }>("/ai/models", {
      method:"POST", body:JSON.stringify({baseUrl, apiKey:keys[0], apiKeys:keys, accountIds}),
    });
    return rankAndFilterChatModels(result.models, preferredModel);
  }
  const keyRing = keys.length ? keys : [""];
  const baseAcct = extractCloudflareAccountId(root);
  let authRejected = false;
  for (let i = 0; i < keyRing.length; i++) {
    const key = keyRing[i];
    const effRoot = resolveProviderBaseForAccount(root, accountIds?.[i] || baseAcct);
    const mCf = effRoot.match(/^(https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/[a-f0-9]+\/ai)(?:\/.*)?$/i);
    const tryUrls = mCf
      ? [`${mCf[1]}/models/search?task=Text+Generation&per_page=100`, `${mCf[1]}/v1/models`]
      : [`${effRoot}/models`];
    if (!mCf && !/\/v\d+$/i.test(effRoot)) tryUrls.push(`${effRoot}/v1/models`);
    if (/:11434|ollama/i.test(effRoot)) tryUrls.push(`${effRoot.replace(/\/v1$/i, "")}/api/tags`);

    for (const u of tryUrls) {
      try {
        const resp = await fetch(u, { method: "GET", headers: buildDirectHeaders(u, key) });
        if (resp.status === 401 || resp.status === 403) {
          authRejected = true;
          continue;
        }
        if (!resp.ok) continue;
        const j = (await resp.json()) as { data?: unknown[]; models?: unknown[]; result?: unknown[] } | unknown[];
        const list = Array.isArray(j)
          ? j
          : Array.isArray(j?.data)
            ? j.data
            : Array.isArray(j?.models)
              ? j.models
              : Array.isArray(j?.result)
                ? j.result
                : [];
        if (list.length) return rankAndFilterChatModels(list, preferredModel);
      } catch {}
    }
  }

  // Fallback via StudyPlanner backend /ai/models if custom endpoint blocks browser CORS
  if (/^https:\/\//i.test(root)) {
    const res = await apiJson<{ models: string[] }>("/ai/models", {
      method: "POST",
      body: JSON.stringify({ baseUrl: root, apiKey: keyRing[0], apiKeys: keys, accountIds: accountIds || [] }),
    });
    if (res.models?.length) return rankAndFilterChatModels(res.models, preferredModel);
  }
  if (authRejected) throw new Error("API key rejected (HTTP 401)");
  throw new Error("Could not fetch /models catalog — use Manual Model ID");
}

const keyCooldownUntil = new Map<string, number>();

function isKeyCooledDown(endpoint: string, key: string): boolean {
  const until = keyCooldownUntil.get(`${endpoint}::${key}`);
  if (!until) return false;
  if (Date.now() > until) {
    keyCooldownUntil.delete(`${endpoint}::${key}`);
    return false;
  }
  return true;
}

function markKeyCooldown(endpoint: string, key: string, status?: number): void {
  if (!key) return;
  const ms = status === 401 || status === 403 ? 180_000 : status === 429 || status === 402 ? 90_000 : 30_000;
  keyCooldownUntil.set(`${endpoint}::${key}`, Date.now() + ms);
}

export function modelCapabilities(model: string) {
  const id = model.toLowerCase().split("/").pop() || "";
  return {
    reasoning: /^(?:o[134]|gpt-5)(?:[.:-]|$)/.test(id),
    vision: /^(?:gpt-4o|gpt-4\.1|gpt-5|o3|o4-mini|gemini-|claude-(?:3|sonnet|opus|haiku)|pixtral)|vision|[-_]vl\b/.test(id)
      && !/^(?:o3-mini|gpt-4o-mini-tts)|audio|transcribe|embedding|codex/.test(id),
  };
}

async function singleCustomChatCall(
  prov: AiProviderEntry,
  modelId: string,
  messages: ChatMsg[],
  opts?: { stream?: ChatStream; temperature?: number; max_tokens?: number; signal?: AbortSignal; overrideKey?: string; overrideAccountId?: string }
): Promise<{ reply: string; provider: string; model: string }> {
  const endpoint = resolveAiEndpoint(prov.baseUrl, prov.appendChat !== false, opts?.overrideAccountId);
  if (!/^https?:\/\//i.test(endpoint)) throw new Error(`Invalid Base URL for ${prov.name || "provider"}.`);
  const useKey = opts?.overrideKey !== undefined ? opts.overrideKey : prov.apiKey;
  const effBase = resolveProviderBaseForAccount(prov.baseUrl, opts?.overrideAccountId);
  const effAccountIds = opts?.overrideAccountId ? [opts.overrideAccountId] : prov.accountIds || [];
  const reasoning = modelCapabilities(modelId).reasoning;
  const payload = {
    model: modelId,
    messages: messages.map(wireMessage),
    ...(reasoning
      ? {max_completion_tokens: Math.max(opts?.max_tokens ?? 0, 3000)}
      : {temperature: opts?.temperature ?? 0.45, max_tokens: opts?.max_tokens ?? 1200}),
  };
  const stream = opts?.stream;
  const signal = stream?.signal ?? opts?.signal;
  const label = prov.name || aiHostOf(prov.baseUrl);
  const proxy = async () => {
    const init = {
      method: "POST", signal,
      body: JSON.stringify({...payload, ...(stream ? {stream:true} : {}), provider: {
        baseUrl: isStoredKey(useKey) ? prov.baseUrl : effBase, apiKey: useKey,
        apiKeys: opts?.overrideKey !== undefined || isStoredKey(useKey) ? [useKey] : providerApiKeys(prov),
        accountIds: effAccountIds, model:modelId, mode:prov.mode || "", appendChat:prov.appendChat !== false,
      }}),
    };
    if (!stream) return apiJson<{reply:string; provider:string; model:string}>("/ai/chat", init);
    const res = await apiFetch("/ai/chat", init);
    if (res.ok && res.headers.get("content-type")?.includes("application/json")) {
      return await res.json() as {reply:string; provider:string; model:string};
    }
    return readAiStream(res, stream, label, modelId);
  };
  if (isStoredKey(useKey)) return proxy();
  try {
    const send = (streaming: boolean) => fetch(endpoint, {
      method: "POST", signal,
      headers: { ...buildDirectHeaders(endpoint, useKey), ...(streaming ? {Accept:"text/event-stream, application/json"} : {}) },
      body: JSON.stringify(streaming ? {...payload,stream:true} : payload),
    });
    let resp = await send(!!stream);
    if (stream && [400,406,422].includes(resp.status)) resp = await send(false);
    if (stream && resp.ok && resp.headers.get("content-type")?.includes("text/event-stream")) {
      // Don't retry a partially consumed stream through a second connection.
      return readAiStream(resp, stream, label, modelId);
    }
    const raw = await resp.text();
    if (!resp.ok) {
      let msg = `HTTP ${resp.status}`;
      try {
        const je = JSON.parse(raw) as { error?: { message?: string } | string; message?: string };
        const detail = typeof je.error === "string" ? je.error : je.error?.message || je.message || raw.slice(0, 160);
        if (detail) msg += `: ${detail}`;
      } catch {}
      const err = new Error(msg) as Error & { status?: number };
      err.status = resp.status;
      throw err;
    }
    const data = JSON.parse(raw) as {
      choices?: Array<{ message?: { content?: string } }>;
      text?: string;
      result?: { response?: string };
    };
    const reply = (data.choices?.[0]?.message?.content || data.text || data.result?.response || "").trim();
    if (!reply) throw new Error("Empty response from AI provider.");
    return { reply, provider: prov.name || aiHostOf(prov.baseUrl), model: modelId };
  } catch (err) {
    // Only proxy HTTPS remote URLs via backend when CORS blocks browser (never localhost)
    const st = (err as { status?: number })?.status;
    const isHttpFailure = typeof st === "number" && st >= 400;
    const isAbort = (err as { name?: string })?.name === "AbortError";
    const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)/i.test(endpoint);
    if (!isHttpFailure && !isAbort && !isLocal && /^https:\/\//i.test(endpoint)) {
      return proxy();
    }
    throw err;
  }
}

export async function probeWorkingModels(
  prov: { baseUrl: string; apiKey: string; apiKeys?: string[]; accountIds?: string[]; model?: string; appendChat?: boolean },
  onProgress?: (p: { done: number; total: number; working: string[]; catalog: string[] }) => void,
  signal?: AbortSignal
): Promise<{ working: string[]; catalog: string[]; total: number; noCatalog: boolean; authErr: string }> {
  const pairs = providerKeyAccountPairs(prov);
  const keys = pairs.map((p) => p.key);
  let candidates: string[] = [];
  let noCatalog = false;
  try {
    candidates = await fetchProviderModelCandidates(
      prov.baseUrl,
      keys[0],
      keys,
      prov.model?.trim() || "",
      pairs.map((p) => p.accountId)
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (/401/.test(msg)) return { working: [], catalog: [], total: 0, noCatalog: false, authErr: msg };
    noCatalog = true;
    candidates = prov.model?.trim() ? [prov.model.trim()] : [];
  }

  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(prov.baseUrl);
  const shortlist = candidates.slice(0, 60);
  if (!shortlist.length) return { working: [], catalog: candidates, total: 0, noCatalog, authErr: "" };

  const working: string[] = [];
  let done = 0;
  let idx = 0;
  let authErr = "";

  const probeOne = async (modelId: string) => {
    const ac = new AbortController();
    const tid = setTimeout(() => ac.abort(), isLocal ? 15000 : 12000);
    if (signal) signal.addEventListener("abort", () => ac.abort(), { once: true });
    try {
      let ok = false;
      for (const { key: k, accountId } of pairs) {
        try {
          await singleCustomChatCall(
            { id: "probe", name: "Probe", baseUrl: prov.baseUrl, apiKey: k, apiKeys: [k], accountIds: [accountId], model: modelId, appendChat: prov.appendChat },
            modelId,
            [{ role: "user", content: "Reply with just OK" }],
            { max_tokens: 64, temperature: 0, signal: ac.signal, overrideKey: k, overrideAccountId: accountId }
          );
          ok = true;
          break;
        } catch (e) {
          const st = (e as { status?: number })?.status;
          if (st === 401 && !authErr) {
            authErr = e instanceof Error ? e.message : "401 Unauthorized";
          }
          if (st === 404 || (e as { name?: string })?.name === "AbortError") break;
        }
      }
      if (ok) working.push(modelId);
    } finally {
      clearTimeout(tid);
      done += 1;
      onProgress?.({ done, total: shortlist.length, working: working.slice(), catalog: candidates.slice() });
    }
  };

  const worker = async () => {
    while (idx < shortlist.length && !signal?.aborted) {
      const m = shortlist[idx++];
      await probeOne(m);
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, shortlist.length) }, worker));
  return { working, catalog: candidates, total: shortlist.length, noCatalog, authErr };
}

async function runCustomProvider(
  prov: AiProviderEntry,
  messages: ChatMsg[], stream?: ChatStream
): Promise<{ reply: string; provider: string; model: string }> {
  const tryModels: string[] = [];
  const pushM = (m?: string) => {
    const clean = String(m || "").trim();
    if (clean && !tryModels.includes(clean)) tryModels.push(clean);
  };
  pushM(prov.model);
  if (!messages.some(m => m.image)) prov.workingModels?.forEach(pushM);
  if (!tryModels.length) pushM("gpt-4o-mini");

  const pairs = providerKeyAccountPairs(prov);
  const pairEp = (acctId: string) => resolveAiEndpoint(prov.baseUrl, prov.appendChat !== false, acctId);
  // Prioritize pairs not in short-term error cooldown, then cooled-down pairs as fallback
  const orderedPairs = [
    ...pairs.filter((p) => !isKeyCooledDown(pairEp(p.accountId), p.key)),
    ...pairs.filter((p) => isKeyCooledDown(pairEp(p.accountId), p.key)),
  ];

  let lastErr: unknown = null;
  let emitted = false;
  const sink = stream && { signal:stream.signal, onDelta: (text:string) => {
    emitted = true;
    stream.onDelta(text);
  }};
  for (const mId of tryModels) {
    for (const { key: k, accountId } of orderedPairs) {
      const endpoint = pairEp(accountId);
      try {
        const out = await singleCustomChatCall(prov, mId, messages, { stream:sink, overrideKey: k, overrideAccountId: accountId });
        if (!stream && mId !== prov.model) {
          const st = loadAiConfig();
          const t = st.providers.find((x) => x.id === prov.id);
          if (t) {
            t.model = mId;
            saveAiConfig(st);
          }
        }
        return out;
      } catch (err) {
        if (emitted || stream?.signal.aborted) throw err;
        lastErr = err;
        const stCode = (err as { status?: number })?.status;
        if (k && (stCode === 401 || stCode === 402 || stCode === 403 || stCode === 429 || (typeof stCode === "number" && stCode >= 500))) {
          markKeyCooldown(endpoint, k, stCode);
        }
        // Fail over cleanly to the next key (+ its paired Account ID) before switching models!
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Custom AI request failed.");
}

export async function callAiChat(
  messages: ChatMsg[],
  override?: AiProviderEntry | BuiltinFreeId | null,
  stream?: ChatStream
): Promise<{ reply: string; provider: string; model: string }> {
  stream?.signal.throwIfAborted();
  if (override === "puter") return callPuterBrowserChat(messages, stream?.signal);
  if (override === "aihorde") {
    const signal = stream?.signal;
    try {
      return await apiJson<{ reply: string; provider: string; model: string }>("/ai/chat", {
        method: "POST", signal,
        body: JSON.stringify({
          messages: messages.map((m) => ({ role: m.role, content: m.content })),
          provider: { mode: "horde", baseUrl: "https://aihorde.net/api/v2", apiKey: "0000000000", model: "auto" },
        }),
      });
    } catch {
      signal?.throwIfAborted();
      return callHordeDirect(messages, signal);
    }
  }
  if (override === "pollinations") return callPollinationsDirect(messages, stream);
  if (override && typeof override === "object") return runCustomProvider(override, messages, stream);

  const cfg = loadAiConfig();
  const activeId = normalizeActiveId(cfg.activeId);
  const activeCustom = getActiveProvider(cfg);
  const autoFallback = cfg.autoFallback !== false;

  const chain: Array<AiProviderEntry | BuiltinFreeId> = [];
  if (activeCustom) {
    chain.push(activeCustom);
    if (autoFallback) {
      for (const p of cfg.providers) {
        if (p.id !== activeCustom.id && p.baseUrl) chain.push(p);
      }
      chain.push("pollinations", "aihorde");
    }
  } else if (activeId === "puter") {
    chain.push("puter");
    if (autoFallback) chain.push("pollinations", "aihorde");
  } else if (activeId === "aihorde") {
    chain.push("aihorde");
    if (autoFallback) chain.push("pollinations");
  } else {
    chain.push("pollinations");
    if (autoFallback) {
      for (const p of cfg.providers) {
        if (p.baseUrl) chain.push(p);
      }
      chain.push("aihorde");
    }
  }

  let lastErr: unknown = null;
  for (const item of chain) {
    try {
      if (item === "puter") return await callPuterBrowserChat(messages);
      if (item === "aihorde") return await callHordeDirect(messages);
      if (item === "pollinations") {
        try {
          return await callPollinationsDirect(messages);
        } catch {
          return await apiJson<{ reply: string; provider: string; model: string }>("/ai/chat", {
            method: "POST",
            body: JSON.stringify({ messages: messages.map((m) => ({ role: m.role, content: m.content })), provider: null }),
          });
        }
      }
      return await runCustomProvider(item, messages);
    } catch (err) {
      lastErr = err;
      if (!autoFallback) throw err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("All AI providers failed.");
}

export function stripHtmlPlain(html: string): string {
  return String(html || "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

export function detectSubjectKind(q: QuizQuestion): "math" | "reasoning" | "english" | "science" | "gk" {
  const s = `${q.subject || ""} ${q.topic || ""}`.toLowerCase();
  if (/\b(?:science|physics|chemistry|biology|botany|zoology)\b|विज्ञान|भौतिक|रसायन/.test(s)) return "science";
  if (/math|quant|arith|algebra|geom|trig|percent|profit|discount|\bratios?\b|\b(?:si|ci)\b|interest|गणित|mensuration|number system/.test(s)) return "math";
  if (/reason|series|analogy|coding|syllog|blood|dice|puzzle|venn/.test(s)) return "reasoning";
  if (/english|synonym|antonym|idiom|grammar|vocab|cloz|spelling|voice|narration|error/.test(s)) return "english";
  return "gk";
}

export function buildQuestionDigest(
  q: QuizQuestion,
  lang: "en" | "hi" | "bilingual",
  includeAnswer: boolean
): {
  stem: string;
  optionsText: string;
  ansLine: string;
  systemPrompt: string;
  externalPrompt: string;
} {
  const stem = stripHtmlPlain(pickLang(q.question, lang));
  const options = ["1", "2", "3", "4", "5"].map((k, index) => {
    const html = pickLang(q[`option_${k}` as keyof QuizQuestion] as LangText, lang);
    const txt = stripHtmlPlain(html) || (/<(?:img|svg)\b/i.test(html) ? "[diagram]" : "");
    const image = pickImg(q[`option_image_${k}` as keyof QuizQuestion] as LangText, lang);
    return txt || image ? `${"ABCDE"[index]}) ${txt || "[diagram]"}` : "";
  });
  const opts = options.filter(Boolean);
  const key = String(q.answer ?? "").trim();
  const answer = /^[1-5]$/.test(key) ? options[Number(key)-1] : "";
  const ansLine = answer ? "Option " + answer : "Official answer unavailable";
  const existingSol = stripHtmlPlain(pickLang(q.solution_text, lang)).slice(0, 2400);

  const subKind = detectSubjectKind(q);
  const subjectRule =
    subKind === "science"
      ? "Explain the scientific principle, relevant units and application. Include a formula only if applicable."
      : subKind === "math"
      ? "When writing equations or fractions, wrap LaTeX math cleanly inside \\(...\\) so MathJax renders it nicely. Always include both the formal formula and a 10-second exam shortcut (ratio, option check, unit digit, or approximation)."
      : subKind === "reasoning"
        ? "Show the exact pattern rule step-by-step (letter positions, difference gaps, or visual rule) and how to spot it in under 10 seconds."
        : subKind === "english"
          ? "Give the exact grammar rule / root word, synonym-antonym trap, and example sentence."
          : "Cite exact SSC/RRB exam facts, dates, Articles, or related NCERT/Lucent points cleanly in bullet points.";

  const systemPrompt = includeAnswer
    ? `You are an elite SSC & Railway exam mentor. ${subjectRule} Format cleanly with short headings (**bold** headers) and crisp bullets. Never invent a past exam question or attribution. Use the official key when available. Flag inconsistencies and do not claim a verified answer if the key is missing.`
    : `You are an SSC & Railway exam coach helping a student during a LIVE timed CBT test. CRITICAL RULE: DO NOT name, hint at, or reveal which option (A, B, C, D, or E) is correct. Only teach the underlying concept or formula so the student can solve it themselves.`;

  const ctxBlock = [
    `Topic: ${q.subject || "General"} · ${q.topic || "PYQ"}`,
    `Question: ${stem}`,
    `Options:\n${opts.join("\n")}`,
    includeAnswer ? (answer ? "Correct Answer: " + ansLine : ansLine) : `Live CBT Mode: Answer Hidden`,
    includeAnswer && existingSol ? `Reference Solution: ${existingSol}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const externalPrompt = !includeAnswer ? "" : `${ctxBlock}\n\nPlease explain this clearly with shortcuts, why the other options are wrong, and 3 quick exam facts.`;

  return {
    stem,
    optionsText: opts.join("\n"),
    ansLine: includeAnswer ? ansLine : "",
    systemPrompt: `${systemPrompt}\n\nQUESTION CONTEXT:\n${ctxBlock}`,
    externalPrompt,
  };
}

export function buildSmartQuestionPills(
  q: QuizQuestion,
  showCheck: boolean,
  mode: TestRunMode
): SmartPill[] {
  if (!showCheck) {
    const pills: SmartPill[] = [
      {
        id: "hint",
        label: "💡 Concept Hint (No Answer)",
        prompt:
          "Explain ONLY the starting formula, concept, or background fact needed to solve this question. Strictly DO NOT hint at or reveal the final numerical answer or correct option A/B/C/D/E.",
      },
    ];
    if (mode === "practice" || mode === "practice_notimer") {
      pills.push({
        id: "reveal",
        label: "👁 Reveal Answer + AI Tutor",
        prompt: "",
        kind: "reveal",
      });
    }
    return pills;
  }

  const subKind = detectSubjectKind(q);
  const stepPrompt =
    subKind === "math"
      ? "Break this Maths question into:\n1. **Basic Method** (clean formula & calculation wrapped in \\(...\\))\n2. **⚡ 10-Second Exam Shortcut** (ratio / unit digit / approximation / option elimination)\n3. **Final Answer**"
      : subKind === "reasoning"
        ? "Show:\n1. **Pattern Rule** (exact step-by-step logic or letter value shift)\n2. **⚡ Fast Elimination Trick** (how to eliminate wrong options in 5 seconds)"
        : subKind === "english"
          ? "Explain:\n1. **Exact Grammar Rule / Word Root**\n2. **Common Confusable Usage / Exception**\n3. **1 Quick Example Sentence**"
          : "Explain clearly:\n1. **Direct Concept & Context** (why this answer is right)\n2. **Chronology / Constitutional / Scientific Link**\n3. **Exam-Hall One-Line Summary**";

  return [
    {
      id: "step",
      label: subKind === "math" ? "🧮 Step-by-Step + 10s Trick" : "🧮 Step-by-Step Solution",
      prompt: stepPrompt,
    },
    {
      id: "facts",
      label: "✨ Key Facts & Memory Hook",
      prompt:
        "Give a crisp exam revision card:\n1. **4 High-Yield PYQ Facts** frequently asked in SSC/RRB on this exact topic\n2. **🧠 Memory Hook / Mnemonic** to remember it instantly\n3. **⚠ Common Trap** where students lose negative marks",
    },
    {
      id: "related",
      label: "❓ 3 Related PYQs",
      prompt:
        "Find up to 3 related questions in the StudyPlanner question bank.",
      kind: "related_pyqs",
    },
    {
      id: "why_wrong",
      label: "🆚 Why Others Wrong?",
      prompt:
        "Do an **Option-by-Option Teardown** for all available options:\n- Explain why the correct option is right.\n- For **each** of the wrong options, explain specifically why the examiner included it as a distractor AND what correct concept/value/fact it actually belongs to (turning 1 question into 4 revision notes).",
    },
    {
      id: "hindi",
      label: "🇮🇳 Simple Hindi",
      prompt:
        "Explain this complete question, concept, and why the other options are wrong in **simple, clear Hindi (Hinglish for technical terms like Ratio, Percentage, Article, Constitution)**. End with a **2-line Exam Hall Revision Trick**.",
    },
    {
      id: "super_trick",
      label: "⚡ 1-Line Super Trick",
      prompt:
        "Give ONLY a punchy **under-45-word 1-Line Shortcut / Memory Formula** and 1 'Do Not Confuse With...' alert for last-minute revision.",
    },
  ];
}

export function formatAiMarkdown(raw: string): string {
  // Preserve MathJax delimiters \(...\) and \[...\] while formatting basic Markdown cleanly
  const mathSlots: string[] = [];
  let s = String(raw || "").replace(/(\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\])/g, (m) => {
    const idx = mathSlots.push(m.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")) - 1;
    return `@@MATH_${idx}@@`;
  });

  s = s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/^###\s+(.+)$/gm, '<div class="ai-md-h3">$1</div>')
    .replace(/^##\s+(.+)$/gm, '<div class="ai-md-h2">$1</div>')
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, '<code class="ai-md-code">$1</code>')
    .replace(/^\s*[-•]\s+(.+)$/gm, '<div class="ai-md-li">• $1</div>')
    .replace(/^\s*(\d+)\.\s+(.+)$/gm, '<div class="ai-md-li"><b>$1.</b> $2</div>')
    .replace(/\n{2,}/g, "<br/><br/>")
    .replace(/\n/g, "<br/>");

  s = s.replace(/@@MATH_(\d+)@@/g, (_, idx) => mathSlots[Number(idx)] || "");
  return s;
}

export interface DiagnosticSummary {
  hastyWrong: number;
  conceptWrong: number;
  timeTrap: number;
  skipped: number;
  weakTopics: Array<{ name: string; r: number; w: number; sk: number; pct: number; avgSec: number }>;
  digest: string;
}

export function computeTestDiagnostics(params: {
  title: string;
  sectionNames: string[];
  sections: Record<string, QuizQuestion[]>;
  answers: Record<string, string>;
  qTime: Record<string, number>;
  score: number;
  maxScore: number;
  right: number;
  wrong: number;
  skip: number;
}): DiagnosticSummary {
  const { title, sectionNames, sections, answers, qTime, score, maxScore, right, wrong, skip } = params;
  let hastyWrong = 0;
  let conceptWrong = 0;
  let timeTrap = 0;
  let skipped = 0;

  const topicMap = new Map<string, { r: number; w: number; sk: number; sec: number; n: number }>();
  const sampleMissed: string[] = [];

  for (const sName of sectionNames) {
    const qs = sections[sName] || [];
    qs.forEach((q, i) => {
      const tp = q.topic || sName;
      const tEntry = topicMap.get(tp) || { r: 0, w: 0, sk: 0, sec: 0, n: 0 };
      const tSec = qTime[q.id] || 0;
      const ans = answers[q.id];
      const isRight = ans && ans === String(q.answer);
      const isWrong = ans && ans !== String(q.answer);

      tEntry.n += 1;
      tEntry.sec += tSec;
      if (isRight) {
        tEntry.r += 1;
      } else if (isWrong) {
        tEntry.w += 1;
        if (tSec > 0 && tSec < 10) hastyWrong += 1;
        else if (tSec >= 45) timeTrap += 1;
        else conceptWrong += 1;
        if (sampleMissed.length < 18) {
          sampleMissed.push(
            `- ${sName} Q${i + 1} [${tp} | ${tSec}s | WRONG]: ${stripHtmlPlain(q.question.en || q.question.hi).slice(0, 95)}`
          );
        }
      } else {
        tEntry.sk += 1;
        if (tSec >= 45) timeTrap += 1;
        else skipped += 1;
        if (sampleMissed.length < 18) {
          sampleMissed.push(
            `- ${sName} Q${i + 1} [${tp} | ${tSec}s | SKIPPED]: ${stripHtmlPlain(q.question.en || q.question.hi).slice(0, 95)}`
          );
        }
      }
      topicMap.set(tp, tEntry);
    });
  }

  const weakTopics = Array.from(topicMap.entries())
    .map(([name, t]) => ({
      name,
      r: t.r,
      w: t.w,
      sk: t.sk,
      pct: t.n ? Math.round((t.r / t.n) * 100) : 0,
      avgSec: t.n ? Math.round(t.sec / t.n) : 0,
    }))
    .sort((a, b) => a.pct - b.pct || b.w - a.w)
    .slice(0, 10);

  const acc = right + wrong > 0 ? Math.round((right / (right + wrong)) * 100) : 0;
  const weakLines = weakTopics
    .map((t) => `- ${t.name}: ${t.r}/${t.r + t.w + t.sk} (${t.pct}% right, W:${t.w}, Sk:${t.sk}, Avg:${t.avgSec}s)`)
    .join("\n");

  const digest = [
    `TEST: ${title}`,
    `SCORE: ${score.toFixed(2)} / ${maxScore} | Right:${right}, Wrong:${wrong}, Skip:${skip} | Accuracy:${acc}%`,
    `ERROR PATTERN: Hasty(<10s wrong)=${hastyWrong}, ConceptWrong=${conceptWrong}, TimeTraps(>=45s)=${timeTrap}, Skipped=${skipped}`,
    `WEAKEST TOPICS:\n${weakLines}`,
    sampleMissed.length ? `MISSED QUESTIONS SAMPLE:\n${sampleMissed.join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  return { hastyWrong, conceptWrong, timeTrap, skipped, weakTopics, digest };
}
