"use client";

import { apiJson } from "./api";
import type { LangText, QuizQuestion, TestRunMode } from "./types";
import { pickLang } from "@/components/MathText";

export interface AiProviderEntry {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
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
  providers: AiProviderEntry[];
}

export interface ChatMsg {
  role: "system" | "user" | "assistant";
  content: string;
  display?: string;
}

export interface SmartPill {
  id: string;
  label: string;
  prompt: string;
  kind?: "chat" | "related_pyqs" | "reveal";
}

export const AI_CFG_KEY = "sp_ai_cfg_v1";

export const AI_PRESETS: Record<string, { name: string; baseUrl: string; defaultModel: string; hint: string }> = {
  groq: {
    name: "Groq Free",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
    hint: "Fast free Llama 3.3 / DeepSeek models from console.groq.com",
  },
  gemini: {
    name: "Gemini OpenAI",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-2.0-flash",
    hint: "Free Gemini API key from aistudio.google.com",
  },
  openrouter: {
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "meta-llama/llama-3.3-70b-instruct:free",
    hint: "Free & paid models via openrouter.ai",
  },
};

function normalizeActiveId(id?: string): string {
  if (!id || id === "builtin") return "pollinations";
  return id;
}

export function loadAiConfig(): AiConfigStore {
  if (typeof window === "undefined") return { activeId: "pollinations", providers: [] };
  try {
    const raw = localStorage.getItem(AI_CFG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as AiConfigStore;
      if (parsed && Array.isArray(parsed.providers)) {
        return { activeId: normalizeActiveId(parsed.activeId), providers: parsed.providers };
      }
    }
  } catch {}
  return { activeId: "pollinations", providers: [] };
}

export function saveAiConfig(cfg: AiConfigStore): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(
      AI_CFG_KEY,
      JSON.stringify({ ...cfg, activeId: normalizeActiveId(cfg.activeId) })
    );
    window.dispatchEvent(new Event("spAiConfigUpdated"));
  } catch {}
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
  messages: ChatMsg[]
): Promise<{ reply: string; provider: string; model: string }> {
  await ensurePuterSdk();
  const w = window as PuterWindow;
  if (!w.puter?.ai?.chat) throw new Error("Puter.js AI SDK is not ready in this browser.");
  const payload = messages.map((m) => ({ role: m.role, content: m.content }));
  const res = await w.puter.ai.chat(payload, { model: "gpt-4o-mini" });
  const reply = extractPuterText(res);
  if (!reply) throw new Error("Puter.js returned an empty response.");
  return { reply, provider: "Puter.js AI", model: "gpt-4o-mini" };
}

async function callPollinationsDirect(
  messages: ChatMsg[]
): Promise<{ reply: string; provider: string; model: string }> {
  let lastErr = "Pollinations request failed";
  for (const model of ["openai-fast", "openai"]) {
    const res = await fetch("https://text.pollinations.ai/openai", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        model,
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
        temperature: 0.45,
        max_tokens: 1200,
      }),
    });
    if (res.ok) {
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
  messages: ChatMsg[]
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
    method: "POST",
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
    const st = await fetch(`https://aihorde.net/api/v2/generate/text/status/${id}`, {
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

export async function callAiChat(
  messages: ChatMsg[],
  override?: AiProviderEntry | BuiltinFreeId | null
): Promise<{ reply: string; provider: string; model: string }> {
  const cfg = loadAiConfig();
  if (override === "puter" || (override === undefined && normalizeActiveId(cfg.activeId) === "puter")) {
    return callPuterBrowserChat(messages);
  }

  if (override === "aihorde" || (override === undefined && normalizeActiveId(cfg.activeId) === "aihorde")) {
    try {
      return await apiJson<{ reply: string; provider: string; model: string }>("/ai/chat", {
        method: "POST",
        body: JSON.stringify({
          messages: messages.map((m) => ({ role: m.role, content: m.content })),
          provider: { mode: "horde", baseUrl: "https://aihorde.net/api/v2", apiKey: "0000000000", model: "auto" },
        }),
      });
    } catch {
      return callHordeDirect(messages);
    }
  }

  const customOverride = typeof override === "object" && override !== null ? override : undefined;
  const active = override === "pollinations" ? null : customOverride !== undefined ? customOverride : getActiveProvider(cfg);

  if (active) {
    return apiJson<{ reply: string; provider: string; model: string }>("/ai/chat", {
      method: "POST",
      body: JSON.stringify({
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
        provider: { baseUrl: active.baseUrl, apiKey: active.apiKey, model: active.model, mode: active.mode || "" },
      }),
    });
  }

  // Pollinations default: run directly from user's browser first so each user has their own 45s IP quota
  try {
    return await callPollinationsDirect(messages);
  } catch {
    try {
      return await apiJson<{ reply: string; provider: string; model: string }>("/ai/chat", {
        method: "POST",
        body: JSON.stringify({
          messages: messages.map((m) => ({ role: m.role, content: m.content })),
          provider: null,
        }),
      });
    } catch {
      return callHordeDirect(messages);
    }
  }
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

export function detectSubjectKind(q: QuizQuestion): "math" | "reasoning" | "english" | "gk" {
  const s = `${q.subject || ""} ${q.topic || ""}`.toLowerCase();
  if (/math|quant|arith|algebra|geom|trig|percent|profit|ratio|si|ci|mensuration|number system/.test(s)) return "math";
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
  const opts = (["1", "2", "3", "4"] as const).map((k, i) => {
    const label = ["A", "B", "C", "D"][i];
    const txt = stripHtmlPlain(pickLang(q[`option_${k}` as keyof QuizQuestion] as LangText, lang));
    return `${label}) ${txt}`;
  });
  const ansIdx = Math.max(0, Math.min(3, Number(q.answer || 1) - 1));
  const ansLabel = ["A", "B", "C", "D"][ansIdx];
  const ansText = stripHtmlPlain(pickLang(q[`option_${ansIdx + 1}` as keyof QuizQuestion] as LangText, lang));
  const existingSol = stripHtmlPlain(pickLang(q.solution_text, lang)).slice(0, 450);

  const subKind = detectSubjectKind(q);
  const subjectRule =
    subKind === "math"
      ? "When writing equations or fractions, wrap LaTeX math cleanly inside \\(...\\) so MathJax renders it nicely. Always include both the formal formula and a 10-second exam shortcut (ratio, option check, unit digit, or approximation)."
      : subKind === "reasoning"
        ? "Show the exact pattern rule step-by-step (letter positions, difference gaps, or visual rule) and how to spot it in under 10 seconds."
        : subKind === "english"
          ? "Give the exact grammar rule / root word, synonym-antonym trap, and example sentence."
          : "Cite exact SSC/RRB exam facts, dates, Articles, or related NCERT/Lucent points cleanly in bullet points.";

  const systemPrompt = includeAnswer
    ? `You are an elite SSC & Railway exam mentor. ${subjectRule} Format cleanly with short headings (**bold** headers) and crisp bullets. Never ramble.`
    : `You are an SSC & Railway exam coach helping a student during a LIVE timed CBT test. CRITICAL RULE: DO NOT name, hint at, or reveal which option (A, B, C, or D) is correct. Only teach the underlying concept or formula so the student can solve it themselves.`;

  const ctxBlock = [
    `Topic: ${q.subject || "General"} · ${q.topic || "PYQ"}`,
    `Question: ${stem}`,
    `Options:\n${opts.join("\n")}`,
    includeAnswer ? `Correct Answer: Option ${ansLabel} (${ansText})` : `Live CBT Mode: Answer Hidden`,
    includeAnswer && existingSol ? `Reference Solution: ${existingSol}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const externalPrompt = `${ctxBlock}\n\nPlease explain this clearly with shortcuts, why the other 3 options are wrong, and 3 quick exam facts.`;

  return {
    stem,
    optionsText: opts.join("\n"),
    ansLine: `Option ${ansLabel}: ${ansText}`,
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
          "Explain ONLY the starting formula, concept, or background fact needed to solve this question. Strictly DO NOT hint at or reveal the final numerical answer or correct option A/B/C/D.",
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
        "Create 3 high-probability SSC/RRB practice questions from this exact same concept (mix difficulty) with concise 1-line answers hidden cleanly at the bottom under **Answers**.",
      kind: "related_pyqs",
    },
    {
      id: "why_wrong",
      label: "🆚 Why Others Wrong?",
      prompt:
        "Do an **Option-by-Option Teardown** for all 4 options (A, B, C, D):\n- Explain why the correct option is right.\n- For **each** of the 3 wrong options, explain specifically why the examiner included it as a distractor AND what correct concept/value/fact it actually belongs to (turning 1 question into 4 revision notes).",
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
    const idx = mathSlots.push(m) - 1;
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
