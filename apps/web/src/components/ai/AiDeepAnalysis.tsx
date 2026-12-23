"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { callAiChat, getActiveProvider, loadAiConfig, saveAiConfig, type AiConfigStore, type ChatMsg } from "@/lib/ai-client";
import type { QuizQuestion } from "@/lib/types";
import "./ai-diagnosis.css";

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

type Status = "Right" | "Wrong" | "Skipped" | "Slow";
type Row = { key: string; label: string; topic: string; type: string; status: Status; sec: number; text: string; mine: string; right: string; detail: string };
type Note = { cause: string; concept: string; why: string; fix: string; topic?: string };
type Props = {
  view: "overview" | "questions" | "coach";
  sectionNames: string[];
  sections: Record<string, QuizQuestion[]>;
  answers: Record<string, string>;
  qTime: Record<string, number>;
  score: number;
  maxScore: number;
  diag: { hastyWrong: number; conceptWrong: number; timeTrap: number };
  busy: boolean;
  setBusy: (b: boolean) => void;
  onAsk: (prompt: string, label: string) => void;
  onMessage: (m: ChatMsg) => void;
};

const STORE = "sp_ai_notes_v1";
const COLORS: Record<string, string> = { Right: "#10b981", Wrong: "#f43f5e", Skipped: "#f59e0b", Slow: "#3b82f6", "Concept gap": "#f43f5e", Misread: "#06b6d4", "Mixed up": "#8b5cf6", Calculation: "#f97316", Recall: "#ec4899", "Not attempted": "#f59e0b", "Too slow": "#3b82f6" };
const tint = (k: string) => ({ "--c": COLORS[k] || "#6366f1" }) as CSSProperties;
const loadNotes = (): Record<string, Note> => {
  try { return JSON.parse(localStorage.getItem(STORE) || "{}"); } catch { return {}; }
};

export function AiDeepAnalysis({ view, sectionNames, sections, answers, qTime, score, maxScore, diag, busy, setBusy, onAsk, onMessage }: Props) {
  const rows = useMemo(() => {
    const out: Row[] = [];
    for (const s of sectionNames) {
      (sections[s] || []).forEach((q, i) => {
        const text = plain(q.question);
        const opts = [q.option_1, q.option_2, q.option_3, q.option_4, q.option_5].map(plain);
        const ans = answers[q.id];
        const sec = qTime[q.id] || 0;
        const status: Status = !ans ? "Skipped" : ans !== String(q.answer) ? "Wrong" : sec >= SLOW ? "Slow" : "Right";
        const topic = q.topic || s;
        const type = TYPES.find(([, re]) => re.test(text))?.[0] || "Concept / application";
        const mine = ans ? opts[Number(ans) - 1] || ans : "Not answered";
        const right = opts[Number(q.answer) - 1] || String(q.answer);
        const label = `${sectionNames.length > 1 ? `${s} ` : ""}Q${i + 1}`;
        const detail = `${label} | ${topic} | ${type} | ${status} | ${sec}s\nQuestion: ${text}${q.question_image ? " [has a figure you cannot see]" : ""}\nOptions: ${opts.filter(Boolean).join("; ")}\nStudent chose: ${mine} | Correct: ${right}\nSolution: ${plain(q.solution_text).slice(0, 250)}`;
        out.push({ key: `${q.id}:${ans || ""}`, label, topic, type, status, sec, text, mine, right, detail });
      });
    }
    return out;
  }, [sectionNames, sections, answers, qTime]);

  const todo = rows.filter((r) => r.status !== "Right");
  const [notes, setNotes] = useState<Record<string, Note>>(loadNotes);
  const [filter, setFilter] = useState("All");
  const pending = todo.filter((r) => !notes[r.key]);

  const tally = (key: "type" | "topic") => {
    const m = new Map<string, { r: number; w: number; s: number }>();
    rows.forEach((row) => {
      const t = m.get(row[key]) || { r: 0, w: 0, s: 0 };
      if (row.status === "Wrong") t.w++;
      else if (row.status === "Skipped") t.s++;
      else t.r++;
      m.set(row[key], t);
    });
    return Array.from(m).sort((a, b) => b[1].w + b[1].s - (a[1].w + a[1].s));
  };

  const [cfg, setCfg] = useState<AiConfigStore>(loadAiConfig);
  const active = getActiveProvider(cfg);
  const [name, setName] = useState("");
  const [model, setModel] = useState("");
  const [step, setStep] = useState("");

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
    setBusy(true);
    let all = { ...loadNotes(), ...notes };
    try {
      for (let i = 0; i < pending.length; i += BATCH) {
        setStep(`Checking ${i + 1}–${Math.min(i + BATCH, pending.length)} of ${pending.length}…`);
        const batch = pending.slice(i, i + BATCH);
        const res = await callAiChat([
          { role: "system", content: 'You are an SSC/RRB exam coach. Reply with ONLY a JSON array, one object per question: {"n": question number in this message starting at 1, "cause": one of "Concept gap","Misread","Mixed up","Calculation","Recall","Not attempted","Too slow", "concept": the specific missing concept, "why": one short sentence, say likely when inferring, "fix": the fact or formula to remember}. Plain text values, no markdown, no LaTeX.' },
          { role: "user", content: batch.map((r, k) => `#${k + 1}\n${r.detail}`).join("\n\n") },
        ]);
        const list = JSON.parse(res.reply.slice(res.reply.indexOf("["), res.reply.lastIndexOf("]") + 1)) as Array<Note & { n: number }>;
        list.forEach((x) => {
          const row = batch[Number(x.n) - 1];
          if (row) all = { ...all, [row.key]: { cause: String(x.cause), concept: String(x.concept), why: String(x.why), fix: String(x.fix), topic: row.topic } };
        });
        setNotes(all);
        try { localStorage.setItem(STORE, JSON.stringify(all)); } catch {}
      }
      onMessage({ role: "assistant", content: "**Concepts to revise**\n" + todo.filter((r) => all[r.key]).map((r) => `- ${r.label}: ${all[r.key].concept}`).join("\n") });
    } catch (e) {
      setStep("");
      onAskError(e instanceof Error ? e.message : "AI request failed");
    } finally {
      setStep("");
      setBusy(false);
    }
  };
  const [error, setError] = useState("");
  const onAskError = (m: string) => setError(`Stopped: ${m}. Tap the button to continue.`);

  const models = Array.from(new Set([...(active?.workingModels || []), ...(active?.catalogModels || [])]));

  if (view === "coach") return null;
  const count = (st: Status) => rows.filter((r) => r.status === st).length;
  const pct = (n: number) => `${rows.length ? (n / rows.length) * 100 : 0}%`;
  const correct = count("Right") + count("Slow");
  const causes = todo.map((r) => notes[r.key]?.cause).filter(Boolean) as string[];
  const shown = todo.filter((r) => filter === "All" || r.status === filter || notes[r.key]?.cause === filter);

  const history = new Map<string, { n: number; concepts: string[] }>();
  const totals: Record<string, number> = {};
  Object.values(notes).forEach((x) => {
    const topic = x.topic || "Earlier analysis";
    const h = history.get(topic) || { n: 0, concepts: [] };
    h.n++;
    if (!h.concepts.includes(x.concept)) h.concepts.push(x.concept);
    history.set(topic, h);
    totals[x.cause] = (totals[x.cause] || 0) + 1;
  });

  if (view === "overview")
    return (
      <>
        <div className="dx-hero">
          <div className="dx-ring" style={{ "--g": pct(correct), "--b": pct(correct + count("Wrong")) } as CSSProperties}>
            <div><b>{score.toFixed(2)}</b>of {maxScore}</div>
          </div>
          <div className="dx-tiles">
            {([["Right", correct, "Correct"], ["Wrong", diag.conceptWrong, "Concept gaps"], ["Mixed up", diag.hastyWrong, "Hasty (under 10s)"], ["Skipped", count("Skipped"), "Skipped"], ["Slow", diag.timeTrap, "Time traps (45s+)"]] as const).map(([c, n, t]) => (
              <div key={t} className="dx-tile" style={tint(c)}><b>{n}</b><span>{t}</span></div>
            ))}
          </div>
        </div>
        {(["type", "topic"] as const).map((k) => (
          <div key={k}>
            <div className="dx-h">By question {k}</div>
            {tally(k).map(([n, t]) => {
              const all = t.r + t.w + t.s;
              return (
                <div key={n}>
                  <div className="dx-row"><span>{n}</span><b>{Math.round((t.r / all) * 100)}% right</b></div>
                  <div className="dx-bar" title={`${t.r} right, ${t.w} wrong, ${t.s} skipped`}>
                    <i style={{ flex: t.r, background: COLORS.Right }} />
                    <i style={{ flex: t.w, background: COLORS.Wrong }} />
                    <i style={{ flex: t.s, background: COLORS.Skipped }} />
                  </div>
                </div>
              );
            })}
          </div>
        ))}
        <div className="dx-row"><span>Green: right. Red: wrong. Amber: skipped.</span></div>
        {history.size > 0 && (
          <>
            <div className="dx-h">Mistakes saved from all analyzed tests</div>
            <div className="dx-chips">
              {Object.entries(totals).sort((a, b) => b[1] - a[1]).map(([c, n]) => (
                <span key={c} className="dx-chip" style={{ ...tint(c), cursor: "default" }}>{c} {n}</span>
              ))}
            </div>
            {Array.from(history).sort((a, b) => b[1].n - a[1].n).slice(0, 6).map(([topic, h]) => (
              <div key={topic} className="dx-card" style={tint("Concept gap")}>
                <div className="dx-row"><b>{topic}</b><span>{h.n} saved</span></div>
                <div>{h.concepts.slice(-3).join("; ")}</div>
              </div>
            ))}
          </>
        )}
      </>
    );

  return (
    <>
      <div className="dx-chips">
        {cfg.providers.length > 0 && (
          <select className="dx-field" aria-label="Saved provider" disabled={busy} value={active?.id || ""} onChange={(e) => e.target.value && commit({ ...loadAiConfig(), activeId: e.target.value })}>
            {!active && <option value="">Free provider in use</option>}
            {cfg.providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
        {active && (
          <>
            <input className="dx-field" aria-label="Provider name" value={name} onChange={(e) => setName(e.target.value)} />
            <input className="dx-field" aria-label="Model" list="sp-diag-models" value={model} onChange={(e) => setModel(e.target.value)} />
            <datalist id="sp-diag-models">{models.map((m) => <option key={m} value={m} />)}</datalist>
            <button type="button" className="ai-pop-pill" disabled={busy || (name === active.name && model === active.model)} onClick={saveProvider}>Save</button>
          </>
        )}
      </div>
      <button type="button" className="dx-run" disabled={busy || !pending.length} onClick={() => { setError(""); run(); }}>
        {step || (pending.length ? `🔍 Analyze ${pending.length} questions` : "All questions analyzed")}
      </button>
      {error && <p role="alert">{error}</p>}
      <div className="dx-chips">
        {["All", "Wrong", "Skipped", "Slow", ...Array.from(new Set(causes))].map((f) => (
          <button key={f} type="button" className="dx-chip" style={tint(f)} aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {f} {f === "All" ? todo.length : causes.includes(f) ? causes.filter((c) => c === f).length : count(f as Status)}
          </button>
        ))}
      </div>
      {shown.map((r) => {
        const n = notes[r.key];
        return (
          <div key={r.key} className="dx-card" style={tint(n?.cause || r.status)}>
            <div className="dx-row"><b>{r.label}, {n?.cause || r.status}</b><span>{r.type}, {r.sec}s</span></div>
            <p>{r.text}</p>
            <div style={{ color: COLORS.Wrong }}>✗ {r.status === "Slow" ? `Correct, but took ${r.sec}s` : r.mine}</div>
            <div style={{ color: COLORS.Right }}>✓ {r.right}</div>
            {n && (
              <div className="dx-note">
                <b>{n.concept}</b>
                <div>{n.why}</div>
                <div>💡 {n.fix}</div>
              </div>
            )}
            <button type="button" className="dx-chip" style={{ marginTop: 8 }} disabled={busy} onClick={() => onAsk(`Teach me this from basics, then give 2 similar practice questions.\n${r.detail}`, `Explain ${r.label}`)}>Explain this</button>
          </div>
        );
      })}
    </>
  );
}
