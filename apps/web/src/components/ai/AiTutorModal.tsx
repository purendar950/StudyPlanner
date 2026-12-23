"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, ExternalLink, Send, Settings2, Sparkles, X } from "lucide-react";
import { apiJson } from "@/lib/api";
import {
  buildQuestionDigest,
  buildSmartQuestionPills,
  callAiChat,
  formatAiMarkdown,
  getActiveProviderLabel,
  type ChatMsg,
  type SmartPill,
} from "@/lib/ai-client";
import type { LangText, QuizQuestion, TestRunMode } from "@/lib/types";
import { MathText, pickImg, pickLang } from "@/components/MathText";
import { AiSettingsModal } from "./AiSettingsModal";
import { FreeAiProviderStrip } from "./FreeAiProviderStrip";

interface RelatedPyqItem {
  quid: string;
  topic: string;
  subject: string;
  answer: string;
  question: LangText;
  option_1: LangText;
  option_2: LangText;
  option_3: LangText;
  option_4: LangText;
  solution_text: LangText;
  question_image?: LangText | string;
  option_image_1?: LangText | string;
  option_image_2?: LangText | string;
  option_image_3?: LangText | string;
  option_image_4?: LangText | string;
  solution_image?: LangText | string;
}

type TutorMsg = ChatMsg & {
  relatedItems?: RelatedPyqItem[];
  provider?: string;
  model?: string;
};

const LETTERS = ["A", "B", "C", "D"];

function RelatedPyqCard({
  item,
  index,
  lang,
}: {
  item: RelatedPyqItem;
  index: number;
  lang: "en" | "hi" | "bilingual";
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [showSol, setShowSol] = useState(false);

  const qImg = pickImg(item.question_image, lang);
  const solImg = pickImg(item.solution_image, lang);
  const ansStr = String(item.answer || "1");

  return (
    <div className="ai-pyq-card">
      <div className="ai-pyq-head">
        <span className="ai-pyq-badge">PYQ #{index + 1} · {item.quid}</span>
        {item.topic && <span className="ai-pyq-topic">{item.topic}</span>}
      </div>
      <div className="ai-pyq-q">
        <MathText html={pickLang(item.question, lang)} />
        {qImg && <img src={qImg} alt={`Related PYQ ${index + 1}`} className="sp-q-img" loading="lazy" />}
      </div>
      <div className="ai-pyq-opts">
        {(["1", "2", "3", "4"] as const).map((optKey, oi) => {
          const optText = pickLang(item[`option_${optKey}` as keyof RelatedPyqItem] as LangText, lang);
          const optImg = pickImg(item[`option_image_${optKey}` as keyof RelatedPyqItem] as LangText, lang);
          if (!optText && !optImg) return null;
          let cls = "ai-pyq-opt";
          if (picked !== null) {
            if (optKey === ansStr) cls += " is-right";
            else if (optKey === picked) cls += " is-wrong";
          }
          return (
            <button
              key={optKey}
              type="button"
              className={cls}
              onClick={() => {
                setPicked(optKey);
                setShowSol(true);
              }}
            >
              <span className="ai-pyq-letter">{LETTERS[oi]}</span>
              <span style={{ flex: 1 }}>
                <MathText html={optText} />
                {optImg && <img src={optImg} alt={`Option ${LETTERS[oi]}`} className="sp-opt-img" loading="lazy" />}
              </span>
            </button>
          );
        })}
      </div>
      <div className="ai-pyq-foot">
        <button type="button" className="ai-pop-pill" onClick={() => setShowSol((s) => !s)}>
          {showSol ? "Hide Answer" : `Reveal Answer (${LETTERS[Number(ansStr) - 1] || "A"})`}
        </button>
      </div>
      {showSol && (
        <div className="ai-pyq-sol">
          <div style={{ fontWeight: 700, color: "var(--emerald)", marginBottom: 4 }}>
            Correct Option: {LETTERS[Number(ansStr) - 1] || ansStr}
          </div>
          <MathText html={pickLang(item.solution_text, lang)} />
          {solImg && <img src={solImg} alt="Solution diagram" className="sp-q-img" loading="lazy" />}
        </div>
      )}
    </div>
  );
}

export function AiTutorModal({
  open,
  onClose,
  question,
  qNum,
  quizId,
  showCheck,
  mode,
  lang,
  onReveal,
}: {
  open: boolean;
  onClose: () => void;
  question: QuizQuestion | null;
  qNum: number;
  quizId?: string;
  showCheck: boolean;
  mode: TestRunMode;
  lang: "en" | "hi" | "bilingual";
  onReveal?: () => void;
}) {
  const [messages, setMessages] = useState<TutorMsg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [providerLabel, setProviderLabel] = useState("🌸 Pollinations AI (Free Default)");
  const listRef = useRef<HTMLDivElement>(null);

  const digest = useMemo(() => {
    if (!question) return null;
    return buildQuestionDigest(question, lang, showCheck);
  }, [question, lang, showCheck]);

  const pills = useMemo(() => {
    if (!question) return [];
    return buildSmartQuestionPills(question, showCheck, mode);
  }, [question, showCheck, mode]);

  useEffect(() => {
    const sync = () => setProviderLabel(getActiveProviderLabel());
    if (open) sync();
    window.addEventListener("spAiConfigUpdated", sync);
    return () => window.removeEventListener("spAiConfigUpdated", sync);
  }, [open, settingsOpen]);

  useEffect(() => {
    setMessages([]);
    setInput("");
  }, [question?.quid]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, busy]);

  if (!open || !question || !digest) return null;

  const sendPrompt = async (promptText: string, displayLabel?: string) => {
    if (!promptText.trim() || busy) return;
    const userMsg: TutorMsg = {
      role: "user",
      content: promptText.trim(),
      display: displayLabel || promptText.trim(),
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput("");
    setBusy(true);

    try {
      const apiMsgs: ChatMsg[] = [
        { role: "system", content: digest.systemPrompt },
        ...nextHistory.map((m) => ({ role: m.role, content: m.content })),
      ];
      const res = await callAiChat(apiMsgs);
      setProviderLabel(getActiveProviderLabel());
      setMessages((prev) => [...prev, { role: "assistant", content: res.reply, provider: res.provider, model: res.model }]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "AI request failed";
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: `⚠️ **Error:** ${msg}\n\nTip: Check your API key in **AI Provider Settings** (⚙) or switch back to Built-in Free AI.` },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const handlePillClick = async (pill: SmartPill) => {
    if (pill.kind === "reveal") {
      onReveal?.();
      return;
    }

    if (pill.kind === "related_pyqs") {
      if (busy) return;
      const userMsg: TutorMsg = { role: "user", content: pill.prompt, display: pill.label };
      setMessages((prev) => [...prev, userMsg]);
      setBusy(true);
      try {
        const qs = new URLSearchParams({
          quiz_id: quizId || "",
          topic: question.topic || "",
          subject: question.subject || "",
          exclude: question.quid || "",
          limit: "3",
        });
        const data = await apiJson<{ items?: RelatedPyqItem[] }>(`/ai/related-pyqs?${qs.toString()}`);
        const items = data.items || [];
        if (items.length > 0) {
          setMessages((prev) => [
            ...prev,
            {
              role: "assistant",
              content: `Found **${items.length} real Backblaze PYQ${items.length > 1 ? "s" : ""}** on **${question.topic || question.subject || "this topic"}** — tap an option to check yourself:`,
              relatedItems: items,
            },
          ]);
          setBusy(false);
          return;
        }
      } catch {
        // Fallback smoothly to AI generation if unauthenticated or QBank empty
      }

      try {
        const apiMsgs: ChatMsg[] = [
          { role: "system", content: digest.systemPrompt },
          ...messages.map((m) => ({ role: m.role, content: m.content })),
          { role: "user", content: pill.prompt },
        ];
        const res = await callAiChat(apiMsgs);
        setMessages((prev) => [...prev, { role: "assistant", content: res.reply, provider: res.provider, model: res.model }]);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "AI request failed";
        setMessages((prev) => [...prev, { role: "assistant", content: `⚠️ **Error:** ${msg}` }]);
      } finally {
        setBusy(false);
      }
      return;
    }

    await sendPrompt(pill.prompt, pill.label);
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(digest.externalPrompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <>
      <div className="ai-pop-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div className="ai-pop-card">
          <div className="ai-pop-head">
            <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
              <span className="ai-pop-logo"><Sparkles size={15} /></span>
              <div style={{ minWidth: 0 }}>
                <div className="ai-pop-title">AI Tutor · Q{qNum}</div>
                <div className="ai-pop-sub">
                  {question.subject || "Exam"}{question.topic ? ` · ${question.topic}` : ""} · {providerLabel}
                </div>
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <button
                type="button"
                className="ai-pop-iconbtn"
                title="AI Provider Settings"
                onClick={() => setSettingsOpen(true)}
              >
                <Settings2 size={15} />
              </button>
              <button type="button" className="ai-pop-iconbtn" onClick={onClose} aria-label="Close AI Tutor">
                <X size={16} />
              </button>
            </div>
          </div>

          <div className="ai-pop-body" ref={listRef}>
            <FreeAiProviderStrip onOpenSettings={() => setSettingsOpen(true)} />
            <div className="ai-pop-qctx">
              <div className="ai-pop-qctx-lbl">
                {showCheck ? `Solution Mode · ${digest.ansLine}` : "Live CBT Hint Mode (Answer Protected)"}
              </div>
              <div className="ai-pop-qctx-txt">{digest.stem}</div>
            </div>

            <div className="ai-pop-pills">
              {pills.map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  disabled={busy}
                  className={`ai-pop-pill ${pill.kind === "reveal" ? "is-accent" : ""}`}
                  onClick={() => handlePillClick(pill)}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            {messages.length === 0 && (
              <div className="ai-pop-empty">
                Pick any Quick Pill above for an instant 10-second shortcut, distractor teardown, real B2 PYQs, or Simple Hindi explanation — or ask your own doubt below.
              </div>
            )}

            <div className="ai-pop-msgs">
              {messages.map((m, idx) => (
                <div key={idx} className={`ai-pop-msg ${m.role === "user" ? "is-user" : "is-bot"}`}>
                  {m.role === "user" ? (
                    <span>{m.display || m.content}</span>
                  ) : (
                    <>
                      <MathText className="ai-md-body" html={formatAiMarkdown(m.content)} />
                      {m.model && (
                        <div className="ai-pop-model-tag">
                          ✨ via <b>{m.provider || "AI"}</b> · {m.model}
                        </div>
                      )}
                      {m.relatedItems && m.relatedItems.length > 0 && (
                        <div className="ai-pyq-list">
                          {m.relatedItems.map((it, i) => (
                            <RelatedPyqCard key={it.quid} item={it} index={i} lang={lang} />
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              ))}

              {busy && (
                <div className="ai-pop-msg is-bot">
                  <span className="ai-typing">Thinking · {providerLabel}…</span>
                </div>
              )}
            </div>
          </div>

          <div className="ai-pop-foot">
            <div className="ai-pop-ext">
              <button type="button" className="ai-pop-link" onClick={handleCopyPrompt}>
                {copied ? <Check size={12} /> : <Copy size={12} />}
                {copied ? "Copied Prompt" : "Copy Prompt"}
              </button>
              <a
                className="ai-pop-link"
                href={`https://chatgpt.com/?q=${encodeURIComponent(digest.externalPrompt)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink size={12} /> Open in ChatGPT
              </a>
            </div>
            <form
              className="ai-pop-form"
              onSubmit={(e) => {
                e.preventDefault();
                sendPrompt(input);
              }}
            >
              <input
                type="text"
                placeholder="Ask follow-up doubt (e.g. Why is 25% wrong here?)..."
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={busy}
              />
              <button type="submit" disabled={busy || !input.trim()} aria-label="Send">
                <Send size={15} />
              </button>
            </form>
          </div>
        </div>
      </div>

      <AiSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </>
  );
}
