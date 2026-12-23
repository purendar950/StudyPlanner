"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { callAiChat, getActiveProvider, loadAiConfig, saveAiConfig, type AiConfigStore, type ChatMsg } from "@/lib/ai-client";
import type { QuizQuestion } from "@/lib/types";

const BATCH = 4;
const SLOW = 45;

const plain = (v: unknown): string => {
  const o = v as { en?: string; hi?: string } | undefined;
  const raw = typeof v === "string" ? v : o?.en || o?.hi || "";
  return raw.replace(/<img[^>]*>/gi, " [image] ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
};

const TYPES: Array<[string, RegExp]> = [
  ["Assertion–Reason", /assertion|reason \(r\)|अभिकथन/i],
  ["Match the following", /match the|list[- ]?i\b|column|सुमेलित|मिलान/i],
  ["Statement based", /statements?\b|कथन/i],
  ["Numerical", /calculate|how (much|many|far|long)|\d\s?(m\/s|kg|km|cm|m\b|n\b|j\b|w\b|%|s\b)|गणना|ज्ञात/i],
  ["NOT / incorrect", /\bnot\b|incorrect|except|false|नहीं|गलत|असत्य/i],
  ["Fact recall", /\b(who|which|what is|called|unit of)\b|कौन|किसे|कहते/i],
];

type Row = { topic: string; type: string; status: "Right" | "Wrong" | "Skipped"; sec: number; detail: string };
type Props = {
  sectionNames: string[];
  sections: Record<string, QuizQuestion[]>;
  answers: Record<string, string>;
  qTime: Record<string, number>;
  busy: boolean;
  setBusy: (b: boolean) => void;
  onMessage: (m: ChatMsg) => void;
};

export function AiDeepAnalysis({ sectionNames, sections, answers, qTime, busy, setBusy, onMessage }: Props) {
  const rows = useMemo(() => {
    const out: Row[] = [];
    for (const s of sectionNames) {
      (sections[s] || []).forEach((q, i) => {
        const text = plain(q.question);
        const opts = [q.option_1, q.option_2, q.option_3, q.option_4, q.option_5].map(plain);
        const ans = answers[q.id];
        const status = !ans ? "Skipped" : ans === String(q.answer) ? "Right" : "Wrong";
        const sec = qTime[q.id] || 0;
        const topic = q.topic || s;
        const type = TYPES.find(([, re]) => re.test(text))?.[0] || "Concept / application";
        const pick = (n: string) => (n ? `${n}) ${opts[Number(n) - 1] || ""}` : "none");
        const detail = [
          `${s} Q${i + 1} | ${topic} | ${type} | ${status} | ${sec}s`,
          `Question: ${text}${q.question_image ? " [has a figure you cannot see]" : ""}`,
          `Options: ${opts.map((o, k) => (o ? `${k + 1}) ${o}` : "")).filter(Boolean).join("; ")}`,
          `Student chose: ${pick(ans || "")} | Correct: ${pick(String(q.answer))}`,
          `Solution: ${plain(q.solution_text).slice(0, 250)}`,
        ].join("\n");
        out.push({ topic, type, status, sec, detail });
      });
    }
    return out;
  }, [sectionNames, sections, answers, qTime]);

  const todo = rows.filter((r) => r.status !== "Right" || r.sec >= SLOW);

  const tally = (key: "type" | "topic") => {
    const m = new Map<string, { r: number; w: number; s: number }>();
    rows.forEach((row) => {
      const t = m.get(row[key]) || { r: 0, w: 0, s: 0 };
      if (row.status === "Right") t.r++;
      else if (row.status === "Wrong") t.w++;
      else t.s++;
      m.set(row[key], t);
    });
    return Array.from(m).sort((a, b) => b[1].w + b[1].s - (a[1].w + a[1].s));
  };

  const [cfg, setCfg] = useState<AiConfigStore>(loadAiConfig);
  const active = getActiveProvider(cfg);
  const [name, setName] = useState("");
  const [model, setModel] = useState("");
  const [step, setStep] = useState("");
  const saved = useRef({ sig: "", findings: [] as string[] });

  useEffect(() => {
    const sync = () => setCfg(loadAiConfig());
    window.addEventListener("spAiConfigUpdated", sync);
    return () => window.removeEventListener("spAiConfigUpdated", sync);
  }, []);
  useEffect(() => {
    setName(active?.name || "");
    setModel(active?.model || "");
  }, [active?.id, active?.name, active?.model]);

  const commit = (next: AiConfigStore) => {
    saveAiConfig(next);
    setCfg(next);
    window.dispatchEvent(new Event("spAiConfigUpdated"));
  };
  const saveProvider = () => {
    const c = loadAiConfig();
    commit({ ...c, providers: c.providers.map((p) => (p.id === active?.id ? { ...p, name: name.trim() || p.name, model: model.trim() } : p)) });
  };

  const run = async () => {
    const sig = todo.map((r) => r.detail).join("|");
    if (saved.current.sig !== sig) saved.current = { sig, findings: [] };
    const { findings } = saved.current;
    setBusy(true);
    onMessage({ role: "user", content: "Analyze my questions one by one.", display: "🔍 Question-by-question analysis" });
    try {
      for (let i = findings.length * BATCH; i < todo.length; i += BATCH) {
        setStep(`Checking ${i + 1}–${Math.min(i + BATCH, todo.length)} of ${todo.length}`);
        const res = await callAiChat([
          { role: "system", content: "You are an SSC/RRB exam coach. For EVERY question given, in order, write under 90 words: **Question label**, **Missing concept** (specific, not the chapter name), **Why it went wrong** (concept gap, misread, confused two ideas, calculation, guess, too slow, or skipped; say 'likely' when inferring), **Fix** (the one fact or formula to remember)." },
          { role: "user", content: todo.slice(i, i + BATCH).map((r) => r.detail).join("\n\n") },
        ]);
        findings.push(res.reply);
        onMessage({ role: "assistant", content: `${res.reply}\n\n*Answered by ${res.provider} · ${res.model}*` });
      }
      setStep("Finding your patterns");
      const stats = (["type", "topic"] as const)
        .map((k) => `By ${k}:\n` + tally(k).map(([n, t]) => `${n}: right ${t.r}, wrong ${t.w}, skipped ${t.s}`).join("\n"))
        .join("\n\n");
      const res = await callAiChat([
        { role: "system", content: "Summarize this mock test analysis: 1) missing concepts ranked, with question labels 2) question types that cause mistakes 3) what gets skipped and why 4) a short revision and practice order. Use only the data given." },
        { role: "user", content: `${stats}\n\n${findings.join("\n").slice(0, 12000)}` },
      ]);
      onMessage({ role: "assistant", content: res.reply });
      saved.current = { sig: "", findings: [] };
    } catch (e) {
      onMessage({ role: "assistant", content: `⚠️ Stopped: ${e instanceof Error ? e.message : "AI request failed"}. Tap the button again to continue from where it stopped.` });
    } finally {
      setStep("");
      setBusy(false);
    }
  };

  const field = { flex: "1 1 140px", minWidth: 0, padding: "7px 9px", borderRadius: 8, border: "1px solid rgba(127,127,160,.35)", background: "transparent", color: "inherit", fontSize: 13 } as const;
  const models = Array.from(new Set([...(active?.workingModels || []), ...(active?.catalogModels || [])]));

  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, margin: "10px 0" }}>
        {cfg.providers.length > 0 && (
          <select aria-label="Saved provider" style={{ ...field, background: "var(--card, #1a2036)" }} disabled={busy} value={active?.id || ""} onChange={(e) => e.target.value && commit({ ...loadAiConfig(), activeId: e.target.value })}>
            {!active && <option value="">Free provider in use</option>}
            {cfg.providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
        {active ? (
          <>
            <input aria-label="Provider name" placeholder="Provider name" style={field} value={name} onChange={(e) => setName(e.target.value)} />
            <input aria-label="Model" placeholder="Model" list="sp-diag-models" style={field} value={model} onChange={(e) => setModel(e.target.value)} />
            <datalist id="sp-diag-models">{models.map((m) => <option key={m} value={m} />)}</datalist>
            <button type="button" className="ai-pop-pill" disabled={busy || (name === active.name && model === active.model)} onClick={saveProvider}>Save</button>
          </>
        ) : (
          <small style={{ color: "var(--muted)" }}>To choose a name and model, add your own key in ⚙.</small>
        )}
      </div>

      {(["type", "topic"] as const).map((k) => (
        <div key={k} className="ai-pop-qctx" style={{ marginBottom: 8 }}>
          <div className="ai-pop-qctx-lbl">Mistakes by question {k}</div>
          {tally(k).map(([n, t]) => (
            <div key={n} className="ai-pop-qctx-txt" style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <span>{n}</span>
              <span style={{ whiteSpace: "nowrap" }}>{t.r} right, {t.w} wrong, {t.s} skipped</span>
            </div>
          ))}
        </div>
      ))}

      <button type="button" className="ai-pop-pill" disabled={busy || !todo.length} onClick={run}>
        {step || `🔍 Analyze ${todo.length} questions one by one`}
      </button>
    </>
  );
}
