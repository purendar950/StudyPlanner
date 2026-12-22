export function stripHtmlToText(raw: string): string {
  if (!raw) return "";
  let s = String(raw);
  // Preserve simple superscripts / subscripts nicely in plain text
  s = s.replace(/<sup[^>]*>(.*?)<\/sup>/gi, "^($1)");
  s = s.replace(/<sub[^>]*>(.*?)<\/sub>/gi, "_$1");
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n");
  s = s.replace(/<li[^>]*>/gi, "- ");
  s = s.replace(/<[^>]+>/g, "");
  // Decode common HTML entities
  s = s
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&minus;/gi, "-")
    .replace(/&times;/gi, "×")
    .replace(/&divide;/gi, "÷")
    .replace(/&sup2;/gi, "²")
    .replace(/&sup3;/gi, "³")
    .replace(/&deg;/gi, "°")
    .replace(/&pi;/gi, "π")
    .replace(/&radic;/gi, "√");
  s = s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]{2,}/g, " ");
  return s.trim();
}

export interface VerifyPromptInput {
  questionText: string;
  options: Array<{ num: string; text: string }>;
  selectedOpt?: string | null;
  correctOpt?: string | null;
  explanationText?: string;
  topicLabel?: string;
}

export function buildGoogleVerifyUrl(questionText: string): string {
  const clean = stripHtmlToText(questionText).replace(/\s+/g, " ").trim().slice(0, 260);
  return `https://www.google.com/search?q=${encodeURIComponent(clean)}`;
}

export function buildAiVerifyPrompt(input: VerifyPromptInput): string {
  const qClean = stripHtmlToText(input.questionText);
  const optLines = input.options
    .filter((o) => o.text.trim())
    .map((o) => `(${o.num}) ${stripHtmlToText(o.text)}`);

  const sel = input.selectedOpt ? String(input.selectedOpt) : "";
  const cor = input.correctOpt ? String(input.correctOpt) : "";
  const selObj = input.options.find((o) => o.num === sel);
  const corObj = input.options.find((o) => o.num === cor);

  let myRespLine = "Skipped (no option selected)";
  if (sel) {
    const selTxt = selObj ? stripHtmlToText(selObj.text) : "";
    const tag = cor ? (sel === cor ? "Correct" : "Wrong") : "Selected";
    myRespLine = `Option (${sel})${selTxt ? `: ${selTxt}` : ""} [${tag}]`;
  }

  const lines: string[] = [
    "This is a question from my mock test (question details below). Please:",
    "1. Give the correct answer first, in one line.",
    "2. Solve it step by step in simple language. If there is a second method, use it to cross-check.",
    "3. Explain the concept. If I picked a wrong option, tell me why it is wrong and where the other options come from.",
    "4. Make an interactive visual (sliders or animation) so I can see the concept, not just read it. If the topic is a real tool or device, animate it.",
    "5. End with a short exam tip and the formulas or units I should remember.",
    "Keep the language simple.",
    "",
  ];

  if (input.topicLabel) {
    lines.push(`Topic: ${input.topicLabel}`);
  }
  lines.push("Question:");
  lines.push(qClean);
  lines.push("");
  if (optLines.length) {
    lines.push("Options:");
    lines.push(...optLines);
    lines.push("");
  }
  lines.push(`My response: ${myRespLine}`);
  if (cor) {
    const corTxt = corObj ? stripHtmlToText(corObj.text) : "";
    lines.push(`Official correct answer: Option (${cor})${corTxt ? `: ${corTxt}` : ""}`);
  }
  const expClean = stripHtmlToText(input.explanationText || "");
  if (expClean) {
    lines.push(`Official explanation: ${expClean.slice(0, 500)}`);
  }

  return lines.join("\n").trim();
}

export const MAX_PREFILL_LEN = 1800;

export function buildAiProviderUrl(
  provider: "chatgpt" | "claude" | "gemini",
  prompt: string
): { url: string; prefilled: boolean } {
  const canPrefill = prompt.length <= MAX_PREFILL_LEN;
  if (provider === "chatgpt") {
    return canPrefill
      ? { url: `https://chatgpt.com/?q=${encodeURIComponent(prompt)}`, prefilled: true }
      : { url: "https://chatgpt.com/", prefilled: false };
  }
  if (provider === "claude") {
    return canPrefill
      ? { url: `https://claude.ai/new?q=${encodeURIComponent(prompt)}`, prefilled: true }
      : { url: "https://claude.ai/new", prefilled: false };
  }
  // Gemini web does not reliably accept ?q= pre-fill; always copy & open cleanly
  return { url: "https://gemini.google.com/app", prefilled: false };
}

export async function copyPromptToClipboard(text: string): Promise<boolean> {
  if (typeof window === "undefined") return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "true");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
