"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import {
  buildAiProviderUrl,
  buildAiVerifyPrompt,
  buildGoogleVerifyUrl,
  copyPromptToClipboard,
  type VerifyPromptInput,
} from "@/lib/verify-ai";

function GoogleIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z" />
      <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z" />
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z" />
    </svg>
  );
}

function ChatGptIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="10" stroke="#10a37f" strokeWidth="2" />
      <path d="M8.5 12.2c0-2 1.6-3.5 3.5-3.5 1.1 0 2.1.5 2.7 1.3M15.5 11.8c0 2-1.6 3.5-3.5 3.5-1.1 0-2.1-.5-2.7-1.3" stroke="#10a37f" strokeWidth="1.9" strokeLinecap="round" />
      <circle cx="12" cy="12" r="1.4" fill="#10a37f" />
    </svg>
  );
}

function ClaudeIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 2.5l2.2 6.8 6.8-2.2-4.5 5.4 4.5 5.4-6.8-2.2L12 22.5l-2.2-6.8-6.8 2.2 4.5-5.4-4.5-5.4 6.8 2.2L12 2.5z" fill="#d97757" />
    </svg>
  );
}

function GeminiIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="spGemGrad" x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4285f4" />
          <stop offset="50%" stopColor="#9b72cb" />
          <stop offset="100%" stopColor="#d96570" />
        </linearGradient>
      </defs>
      <path d="M12 1.5C12.8 7.5 16.5 11.2 22.5 12C16.5 12.8 12.8 16.5 12 22.5C11.2 16.5 7.5 12.8 1.5 12C7.5 11.2 11.2 7.5 12 1.5Z" fill="url(#spGemGrad)" />
    </svg>
  );
}

export function VerifyWithAiBar({
  input,
  onToast,
}: {
  input: VerifyPromptInput;
  onToast?: (msg: string) => void;
}) {
  const [copied, setCopied] = useState(false);

  const googleUrl = buildGoogleVerifyUrl(input.questionText);
  const fullPrompt = buildAiVerifyPrompt(input);

  const openAi = async (provider: "chatgpt" | "claude" | "gemini") => {
    const label = provider === "chatgpt" ? "ChatGPT" : provider === "claude" ? "Claude" : "Gemini";
    const copiedOk = await copyPromptToClipboard(fullPrompt);
    const { url, prefilled } = buildAiProviderUrl(provider, fullPrompt);
    if (!prefilled && onToast) {
      onToast(
        copiedOk
          ? `Prompt copied — paste it into ${label}!`
          : `Opening ${label} — use Copy Prompt to paste.`
      );
    } else if (copiedOk && onToast) {
      onToast(`Opening ${label} with full question (also copied).`);
    }
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const handleCopy = async () => {
    const ok = await copyPromptToClipboard(fullPrompt);
    if (ok) {
      setCopied(true);
      onToast?.("Full question + prompt copied!");
      setTimeout(() => setCopied(false), 1800);
    } else {
      onToast?.("Could not copy automatically.");
    }
  };

  return (
    <div className="sol-verify-row">
      <a
        href={googleUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="sol-verify-btn is-google"
      >
        <GoogleIcon />
        <span>Verify on Google</span>
      </a>

      <button type="button" className="sol-verify-btn is-claude" onClick={() => void openAi("claude")}>
        <ClaudeIcon />
        <span>Claude</span>
      </button>

      <button type="button" className="sol-verify-btn is-gemini" onClick={() => void openAi("gemini")}>
        <GeminiIcon />
        <span>Gemini</span>
      </button>

      <button type="button" className="sol-verify-btn is-chatgpt" onClick={() => void openAi("chatgpt")}>
        <ChatGptIcon />
        <span>ChatGPT</span>
      </button>

      <button type="button" className="sol-verify-btn is-copy" onClick={() => void handleCopy()} title="Copy full question, options, response & 5-step prompt">
        {copied ? <Check size={13} /> : <Copy size={13} />}
        <span>{copied ? "Copied" : "Copy Prompt"}</span>
      </button>
    </div>
  );
}
