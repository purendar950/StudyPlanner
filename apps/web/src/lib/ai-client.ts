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
}

export interface AiConfigStore {
  activeId: string; // "builtin" or provider.id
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

export function loadAiConfig(): AiConfigStore {
  if (typeof window === "undefined") return { activeId: "builtin", providers: [] };
  try {
    const raw = localStorage.getItem(AI_CFG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as AiConfigStore;
      if (parsed && Array.isArray(parsed.providers)) return parsed;
    }
  } catch {}
  return { activeId: "builtin", providers: [] };
}

export function saveAiConfig(cfg: AiConfigStore): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(AI_CFG_KEY, JSON.stringify(cfg));
    window.dispatchEvent(new Event("spAiConfigUpdated"));
  } catch {}
}

export function getActiveProvider(cfg: AiConfigStore): AiProviderEntry | null {
  if (!cfg.activeId || cfg.activeId === "builtin") return null;
  return cfg.providers.find((p) => p.id === cfg.activeId) || null;
}

export function getActiveProviderLabel(cfg?: AiConfigStore): string {
  const c = cfg || loadAiConfig();
  const p = getActiveProvider(c);
  if (!p) return "✨ Built-in Free";
  return `${p.name} · ${p.model || "auto"}`;
}

export async function callAiChat(
  messages: ChatMsg[],
  override?: AiProviderEntry | null
): Promise<{ reply: string; provider: string; model: string }> {
  const active = override !== undefined ? override : getActiveProvider(loadAiConfig());
  return apiJson<{ reply: string; provider: string; model: string }>("/ai/chat", {
    method: "POST",
    body: JSON.stringify({
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      provider: active
        ? { baseUrl: active.baseUrl, apiKey: active.apiKey, model: active.model }
        : null,
    }),
  });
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
