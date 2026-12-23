"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Send, Settings2, Sparkles, X } from "lucide-react";
import {
  callAiChat,
  computeTestDiagnostics,
  formatAiMarkdown,
  getActiveProviderLabel,
  type ChatMsg,
} from "@/lib/ai-client";
import type { QuizQuestion } from "@/lib/types";
import { MathText } from "@/components/MathText";
import { AiDeepAnalysis } from "./AiDeepAnalysis";
import { AiSettingsModal } from "./AiSettingsModal";
import { FreeAiProviderStrip } from "./FreeAiProviderStrip";

const DIAGNOSIS_PILLS = [
  {
    id: "full",
    label: "📊 Full Score Diagnosis",
    prompt:
      "Give an honest, actionable exam-coach analysis:\n1. **Biggest Score Leak** (negative marks vs skipped vs time traps)\n2. **Top 3 Weak Topics to Fix First** with marks gain potential\n3. **Section-Wise Strategy** for the next mock",
  },
  {
    id: "traps",
    label: "⏱ Error Trap & Speed Analysis",
    prompt:
      "Analyze my **Hasty Mistakes (<10s wrong)**, **Concept Gaps**, and **Time Traps (≥45s)**. Give concrete exam-hall rules to stop losing negative marks and manage my clock better.",
  },
  {
    id: "plan",
    label: "🗓 7-Day Recovery Plan",
    prompt:
      "Build a crisp **7-Day Study & Practice Plan** prioritized strictly around my weak topics above, with daily drill targets and revision loops.",
  },
  {
    id: "hindi",
    label: "🇮🇳 Simple Hindi Diagnosis",
    prompt:
      "Mere test score, galtiyon (hasty mistakes vs concept gaps), aur weak topics ka complete analysis **simple Hindi / Hinglish** mein samjhao aur agle 7 din ka practical plan do.",
  },
];

export function AiTestReportModal({
  open,
  onClose,
  quizTitle,
  sectionNames,
  sections,
  answers,
  qTime,
  score,
  maxScore,
  right,
  wrong,
  skip,
}: {
  open: boolean;
  onClose: () => void;
  quizTitle: string;
  sectionNames: string[];
  sections: Record<string, QuizQuestion[]>;
  answers: Record<string, string>;
  qTime: Record<string, number>;
  score: number;
  maxScore: number;
  right: number;
  wrong: number;
  skip: number;
}) {
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [providerLabel, setProviderLabel] = useState("🌸 Pollinations AI (Free Default)");
  const listRef = useRef<HTMLDivElement>(null);

  const diag = useMemo(
    () =>
      computeTestDiagnostics({
        title: quizTitle,
        sectionNames,
        sections,
        answers,
        qTime,
        score,
        maxScore,
        right,
        wrong,
        skip,
      }),
    [quizTitle, sectionNames, sections, answers, qTime, score, maxScore, right, wrong, skip]
  );

  useEffect(() => {
    const sync = () => setProviderLabel(getActiveProviderLabel());
    if (open) sync();
    window.addEventListener("spAiConfigUpdated", sync);
    return () => window.removeEventListener("spAiConfigUpdated", sync);
  }, [open, settingsOpen]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, busy]);

  if (!open) return null;

  const systemPrompt =
    "You are an expert SSC/RRB Performance Mentor diagnosing a student's mock test result. Use clear headings, bullet points, exact numbers from their telemetry, and practical action items.\n\n" +
    diag.digest;

  const sendPrompt = async (promptText: string, displayLabel?: string) => {
    if (!promptText.trim() || busy) return;
    const userMsg: ChatMsg = {
      role: "user",
      content: promptText.trim(),
      display: displayLabel || promptText.trim(),
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput("");
    setBusy(true);

    try {
      const res = await callAiChat([
        { role: "system", content: systemPrompt },
        ...nextHistory.map((m) => ({ role: m.role, content: m.content })),
      ]);
      setProviderLabel(getActiveProviderLabel());
      setMessages((prev) => [...prev, { role: "assistant", content: res.reply }]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "AI diagnosis failed";
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: `⚠️ **Error:** ${msg}\n\nTip: Check your API provider settings (⚙).` },
      ]);
    } finally {
      setBusy(false);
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
                <div className="ai-pop-title">AI Test Diagnosis</div>
                <div className="ai-pop-sub">{quizTitle} · {providerLabel}</div>
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <button type="button" className="ai-pop-iconbtn" title="AI Provider Settings" onClick={() => setSettingsOpen(true)}>
                <Settings2 size={15} />
              </button>
              <button type="button" className="ai-pop-iconbtn" onClick={onClose} aria-label="Close AI Diagnosis">
                <X size={16} />
              </button>
            </div>
          </div>

          <div className="ai-pop-body" ref={listRef}>
            <FreeAiProviderStrip onOpenSettings={() => setSettingsOpen(true)} />
            <div className="ai-diag-grid">
              <div className="ai-diag-stat">
                <span>Hasty Mistakes (&lt;10s)</span>
                <b style={{ color: "var(--rose)" }}>{diag.hastyWrong}</b>
              </div>
              <div className="ai-diag-stat">
                <span>Concept Gaps</span>
                <b style={{ color: "var(--amber)" }}>{diag.conceptWrong}</b>
              </div>
              <div className="ai-diag-stat">
                <span>Time Traps (≥45s)</span>
                <b style={{ color: "var(--primary)" }}>{diag.timeTrap}</b>
              </div>
              <div className="ai-diag-stat">
                <span>Skipped</span>
                <b>{diag.skipped}</b>
              </div>
            </div>

            {diag.weakTopics.length > 0 && (
              <div className="ai-pop-qctx">
                <div className="ai-pop-qctx-lbl">Priority Weak Topics Detected</div>
                <div className="ai-pop-qctx-txt">
                  {diag.weakTopics
                    .map((t) => `${t.name} (${t.r}✓/${t.w}✗ · ${t.pct}% · ${t.avgSec}s)`)
                    .join("  •  ")}
                </div>
              </div>
            )}

            <div className="ai-pop-pills">
              {DIAGNOSIS_PILLS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={busy}
                  className="ai-pop-pill"
                  onClick={() => sendPrompt(p.prompt, p.label)}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <AiDeepAnalysis
              sectionNames={sectionNames}
              sections={sections}
              answers={answers}
              qTime={qTime}
              busy={busy}
              setBusy={setBusy}
              onMessage={(msg) => setMessages((prev) => [...prev, msg])}
            />

            {messages.length === 0 && (
              <div className="ai-pop-empty">
                Select a diagnostic report pill above to get a tailored breakdown of your speed, accuracy, negative-mark leaks, and a 7-day fix plan.
              </div>
            )}

            <div className="ai-pop-msgs">
              {messages.map((m, idx) => (
                <div key={idx} className={`ai-pop-msg ${m.role === "user" ? "is-user" : "is-bot"}`}>
                  {m.role === "user" ? (
                    <span>{m.display || m.content}</span>
                  ) : (
                    <MathText className="ai-md-body" html={formatAiMarkdown(m.content)} />
                  )}
                </div>
              ))}
              {busy && (
                <div className="ai-pop-msg is-bot">
                  <span className="ai-typing">Analyzing test telemetry...</span>
                </div>
              )}
            </div>
          </div>

          <div className="ai-pop-foot">
            <form
              className="ai-pop-form"
              onSubmit={(e) => {
                e.preventDefault();
                sendPrompt(input);
              }}
            >
              <input
                type="text"
                placeholder="Ask AI coach (e.g. How to raise Maths accuracy above 85%?)..."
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
