"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Brain, CalendarCheck, Gauge, MessageCircle, Settings2, Sparkles, Target, X } from "lucide-react";
import {
  AI_CFG_KEY,
  getActiveProvider,
  getActiveProviderShortLabel,
  loadAiConfig,
} from "@/lib/ai-client";
import {
  buildActionPlan,
  buildCoachDigest,
  buildProgress,
  buildVerdict,
  cleanModelName,
  COACH_SYSTEM_PREFIX,
  CONCEPT_SYSTEM_PROMPT,
  examFamily,
  groupConcepts,
  loadNotes,
  loadTarget,
  noteKey,
  notesFromAiItems,
  parseAiJsonArray,
  questionDetail,
  questionLabel,
  questionsToDiagnose,
  rankWeakTopics,
  saveHistoryEntry,
  saveNotes,
  saveTarget,
  sectionStats,
  summarizeAttempt,
  type ConceptNote,
  type MockSummary,
} from "@/lib/ai-diagnosis";
import { callSelectedModel, selectedModel } from "@/app/builder/teacher";
import { getLocalProfile } from "@/lib/supabase";
import type { AnalyzedQuestion, TestAnalysisResult } from "@/lib/analysis";
import type { RankSummary } from "@/lib/types";
import { TutorComposer, TutorMessages, useTutorChat, useTutorOwner } from "./TutorConversation";
import { AiSettingsModal } from "./AiSettingsModal";
import { VerdictTab } from "./diagnosis/VerdictTab";
import { TopicsTab } from "./diagnosis/TopicsTab";
import { ConceptsTab } from "./diagnosis/ConceptsTab";
import { PlanTab } from "./diagnosis/PlanTab";
import "./ai-diagnosis.css";

const BATCH = 5;

type Tab = "verdict" | "topics" | "concepts" | "plan" | "coach";
const TABS: Array<{ id: Tab; label: string; Icon: typeof Gauge }> = [
  { id: "verdict", label: "Verdict", Icon: Gauge },
  { id: "topics", label: "Weak topics", Icon: Target },
  { id: "concepts", label: "Concepts", Icon: Brain },
  { id: "plan", label: "Plan", Icon: CalendarCheck },
  { id: "coach", label: "Coach", Icon: MessageCircle },
];

export function activeModelLabel(): string {
  const cfg = loadAiConfig();
  const p = getActiveProvider(cfg);
  if (p) return `${p.name} · ${cleanModelName(p.model)}`;
  return getActiveProviderShortLabel(cfg);
}

type ReportProps = {
  open: boolean;
  onClose: () => void;
  quizTitle: string;
  quizId: string;
  examKey?: string | null;
  runKey: string | number;
  submittedAt?: number | null;
  analysis: TestAnalysisResult;
  score: number;
  maxScore: number;
  rankData?: RankSummary | null;
};

export function AiTestReportModal(props: ReportProps) {
  const owner = useTutorOwner(props.open, props.onClose);
  if (!props.open || owner === null) return null;
  return <ReportSession {...props} owner={owner} key={JSON.stringify([owner,props.quizId,props.runKey])}/>;
}

function ReportSession({owner,open,onClose,quizTitle,quizId,examKey,runKey,submittedAt,analysis,score,maxScore,rankData}:
  ReportProps & {owner:string}) {
  const [tab, setTab] = useState<Tab>("verdict");
  const diagnosis = useRef<{ controller: AbortController; modelKey: string } | null>(null);
  const [diagnosing, setBusy] = useState(false);
  const storage = useMemo(()=>({
    getItem:(key:string)=>owner ? localStorage.getItem(key+":"+owner) : null,
    setItem:(key:string,value:string)=>{ if (owner) localStorage.setItem(key+":"+owner,value); },
  }),[owner]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [modelLabel, setModelLabel] = useState("");
  const family = useMemo(() => examFamily(quizTitle, examKey), [quizTitle, examKey]);
  const [target, setTarget] = useState<number | null>(null);
  const [history, setHistory] = useState<MockSummary[]>([]);
  const [notes, setNotes] = useState<Record<string, ConceptNote>>({});
  const [step, setStep] = useState("");
  const [runError, setRunError] = useState("");
  const bodyRef = useRef<HTMLDivElement>(null);

  const multiSection = useMemo(() => new Set(analysis.qs.map((q) => q.sName)).size > 1, [analysis]);
  const verdict = useMemo(() => buildVerdict(analysis, { score, maxScore, target }), [analysis, score, maxScore, target]);
  const weak = useMemo(() => rankWeakTopics(analysis), [analysis]);
  const sections = useMemo(() => sectionStats(analysis), [analysis]);
  const lists = useMemo(() => questionsToDiagnose(analysis), [analysis]);
  const groups = useMemo(() => groupConcepts([...lists.wrong, ...lists.slow, ...lists.skipped], notes), [lists, notes]);
  const plan = useMemo(() => buildActionPlan({ weak, verdict, sections }), [weak, verdict, sections]);
  const strong = useMemo(() => analysis.topics.filter((t) => t.status === "strong"), [analysis]);
  const currentId = `${quizId || quizTitle}#${runKey}`;
  const progress = useMemo(() => buildProgress(history, family), [history, family]);

  // Load per-device state and record this attempt in the cross-mock history.
  useEffect(() => {
    if (!open) return;
    setTarget(loadTarget(family, storage));
    setNotes(loadNotes(storage));
    const base = buildVerdict(analysis, { score, maxScore });
    const entry = summarizeAttempt({
      analysis,
      verdict: base,
      quizId,
      runKey,
      title: quizTitle,
      family,
      date: submittedAt || Date.now(),
    });
    setHistory(saveHistoryEntry(entry, storage));
  }, [open, analysis, score, maxScore, quizId, runKey, quizTitle, family, submittedAt, storage]);

  useEffect(() => {
    const sync = () => setModelLabel(activeModelLabel());
    if (open) sync();
    window.addEventListener("spAiConfigUpdated", sync);
    return () => window.removeEventListener("spAiConfigUpdated", sync);
  }, [open, settingsOpen]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !settingsOpen) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, settingsOpen]);

  const goTab = useCallback((t: Tab) => {
    setTab(t);
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, []);

  const digest = useMemo(
    () =>
      buildCoachDigest({
        title: quizTitle,
        verdict,
        weak,
        sections,
        concepts: groups,
        progress,
        plan,
        peerAvgScore: rankData?.avgScore ?? null,
        topperScore: rankData?.topperScore ?? null,
      }),
    [quizTitle, verdict, weak, sections, groups, progress, plan, rankData]
  );

  const saveTargetValue = (v: number | null) => {
    saveTarget(family, v, storage);
    setTarget(v);
  };

  const chat = useTutorChat({owner,id:"coach:"+currentId,system:COACH_SYSTEM_PREFIX+digest,language:"Auto"});
  const busy = diagnosing || chat.busy;
  useEffect(() => {
    if (tab==="coach" && bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
  }, [chat.turns, chat.partial, busy, tab]);

  const sendPrompt = async (prompt: string, label?: string) => {
    if (busy) return;
    setTab("coach");
    await chat.send(prompt,label);
  };

  useEffect(() => {
    const checkSelection = () => {
      const run = diagnosis.current;
      if (!run) return;
      try {
        if (getLocalProfile()?.id === owner && selectedModel().key === run.modelKey) return;
      } catch {
        // If the active provider disappeared, stop before another batch can start.
      }
      run.controller.abort();
    };
    const onStorage = (event: StorageEvent) => {
      if (!event.key || event.key === AI_CFG_KEY || getLocalProfile()?.id !== owner) checkSelection();
    };
    window.addEventListener("spAiConfigUpdated", checkSelection);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("spAiConfigUpdated", checkSelection);
      window.removeEventListener("storage", onStorage);
      diagnosis.current?.controller.abort();
      diagnosis.current = null;
    };
  }, [owner]);

  const runConcepts = async (qs: AnalyzedQuestion[]) => {
    if (busy || diagnosis.current || !qs.length) return;
    const controller = new AbortController();
    diagnosis.current = { controller, modelKey: "" };
    const { signal } = controller;
    setBusy(true);
    setRunError("");
    try {
      const model = selectedModel();
      diagnosis.current.modelKey = model.key;
      let all = { ...loadNotes(storage), ...notes };
      for (let i = 0; i < qs.length; i += BATCH) {
        const batch = qs.slice(i, i + BATCH);
        setStep(`Checking ${i + 1}–${Math.min(i + BATCH, qs.length)} of ${qs.length}…`);
        const ask = () =>
          callSelectedModel(model, owner, [
            { role: "system", content: CONCEPT_SYSTEM_PROMPT },
            { role: "user", content: batch.map((q, k) => `#${k + 1}\n${questionDetail(q, questionLabel(q, multiSection))}`).join("\n\n") },
          ], signal, () => {}, 90000);
        let mapped = notesFromAiItems(parseAiJsonArray((await ask()).reply), batch.length);
        if (!mapped.length) mapped = notesFromAiItems(parseAiJsonArray((await ask()).reply), batch.length);
        if (!mapped.length) throw new Error("the AI reply was not valid JSON");
        for (const { idx, note } of mapped) {
          const q = batch[idx];
          all = { ...all, [noteKey(q)]: { ...note, topic: q.topic } };
        }
        if (signal.aborted || getLocalProfile()?.id !== owner || selectedModel().key !== model.key) return;
        setNotes(all);
        saveNotes(all, storage);
      }
    } catch (e) {
      if (diagnosis.current?.controller !== controller) return;
      setRunError(signal.aborted ? "AI settings changed. Start diagnosis again to continue." : `Stopped: ${e instanceof Error ? e.message : "AI request failed"}. Progress is saved — tap the button to continue.`);
    } finally {
      if (diagnosis.current?.controller === controller) {
        diagnosis.current = null;
        setStep("");
        setBusy(false);
      }
    }
  };

  if (!open) return null;
  const tabIdx = TABS.findIndex((t) => t.id === tab);

  const quickPrompts = [
    { label: "📉 Where am I losing most marks?", prompt: "Where exactly am I losing the most marks in this mock — skipped sections, wrong answers or negative marking? Rank the leaks with numbers and tell me what to fix first." },
    {
      label: verdict.target != null ? `🎯 How do I reach ${verdict.target}?` : "🎯 What score can I reach next?",
      prompt:
        verdict.target != null
          ? `My target is ${verdict.target}. Show the fastest realistic path from ${verdict.score} to ${verdict.target}: which topics, how many extra correct answers, and the attempt strategy.`
          : "Based on this mock, what score is realistic in my next mock if I fix the top weak topics? Show the maths.",
    },
    { label: "🧭 Attempt strategy for next mock", prompt: "Give me a section-by-section attempt strategy for my next mock: order, time per section, how many to attempt, and when to skip vs guess given the negative marking." },
    { label: "🧠 Explain my weakest concept", prompt: "Pick my single weakest concept from this mock, teach it from basics with an exam shortcut, then give 3 practice questions with answers at the end." },
    { label: "🇮🇳 Hindi mein samjhao", prompt: "Mere mock ka poora analysis simple Hindi / Hinglish mein samjhao: kahan marks gaye, kaun se topics weak hain (skip vs galat), aur agle 7 din kya karna hai." },
  ];

  return (
    <>
      <div className="ai-pop-overlay dx-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div className="ai-pop-card dx-wide dx-root" role="dialog" aria-modal="true" aria-labelledby="dx-title">
          <div className="ai-pop-head dx-head">
            <div className="dx-head-main">
              <span className="ai-pop-logo dx-logo"><Sparkles size={15} /></span>
              <div style={{ minWidth: 0 }}>
                <div className="ai-pop-title" id="dx-title">AI Test Diagnosis</div>
                <button type="button" className="dx-model" onClick={() => setSettingsOpen(true)} title="Change AI provider or model">
                  <i aria-hidden="true" />
                  <span>{modelLabel || "AI"}</span>
                </button>
              </div>
            </div>
            <div className="dx-head-actions">
              <button type="button" className="ai-pop-iconbtn" title="AI provider settings" aria-label="AI provider settings" onClick={() => setSettingsOpen(true)}>
                <Settings2 size={15} />
              </button>
              <button type="button" className="ai-pop-iconbtn" onClick={onClose} aria-label="Close AI Diagnosis">
                <X size={16} />
              </button>
            </div>
          </div>

          <div className="dx-tabs" role="tablist" aria-label="Diagnosis sections" style={{ ["--idx" as string]: tabIdx, ["--n" as string]: TABS.length } as CSSProperties}>
            <span className="dx-tab-ind" aria-hidden="true" />
            {TABS.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`dx-tab-${id}`}
                aria-controls="dx-panel"
                aria-selected={tab === id}
                tabIndex={tab === id ? 0 : -1}
                onClick={() => goTab(id)}
                onKeyDown={(e) => {
                  if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
                  const ni = (tabIdx + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length;
                  goTab(TABS[ni].id);
                  (e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[ni])?.focus();
                }}
              >
                <Icon size={16} aria-hidden="true" />
                <span>{label}</span>
                {id === "concepts" && groups.length > 0 && <em className="dx-badge">{groups.length}</em>}
              </button>
            ))}
          </div>

          <div className="ai-pop-body dx-body" ref={bodyRef}>
            <div key={tab} id="dx-panel" role="tabpanel" aria-labelledby={`dx-tab-${tab}`} className="dx-panel">
              {tab === "verdict" && (
                <VerdictTab
                  title={quizTitle}
                  verdict={verdict}
                  weak={weak}
                  sections={sections}
                  progress={progress}
                  currentId={currentId}
                  onSaveTarget={saveTargetValue}
                  onGo={goTab}
                />
              )}
              {tab === "topics" && <TopicsTab weak={weak} strong={strong} busy={busy} onAsk={sendPrompt} />}
              {tab === "concepts" && (
                <ConceptsTab
                  groups={groups}
                  lists={lists}
                  notes={notes}
                  multiSection={multiSection}
                  busy={busy}
                  step={step}
                  error={runError}
                  onRun={runConcepts}
                  onAsk={sendPrompt}
                />
              )}
              {tab === "plan" && <PlanTab plan={plan} busy={busy} onAsk={sendPrompt} />}
              {tab === "coach" && (
                <div className="dx-coach">
                  <div className="ai-pop-pills">
                    {quickPrompts.map((p) => (
                      <button key={p.label} type="button" disabled={busy} className="ai-pop-pill" onClick={() => sendPrompt(p.prompt, p.label)}>
                        {p.label}
                      </button>
                    ))}
                  </div>
                  {chat.turns.length === 0 && (
                    <div className="ai-pop-empty">
                      Your coach already knows this mock's score, weak topics, concept gaps, past mocks and your 7-day plan. Ask anything or tap a prompt.
                    </div>
                  )}
                  <TutorMessages chat={chat}/>
                </div>
              )}
            </div>
          </div>

          <div className="ai-pop-foot">
            <TutorComposer chat={chat} label="Ask the AI coach" disabled={diagnosing}
              onSend={message=>void sendPrompt(message)} />
          </div>
        </div>
      </div>

      <AiSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </>
  );
}
