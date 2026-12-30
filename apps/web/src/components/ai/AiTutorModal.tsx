"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, ExternalLink, Settings2, Sparkles, X } from "lucide-react";
import { apiJson } from "@/lib/api";
import {
  buildQuestionDigest,
  buildSmartQuestionPills,
  getActiveProvider,
  loadAiConfig,
  modelCapabilities,
  getActiveProviderLabel,
  type SmartPill,
} from "@/lib/ai-client";
import type { LangText, QuizQuestion, TestRunMode } from "@/lib/types";
import { MathText, pickImg, pickLang } from "@/components/MathText";
import { AiSettingsModal } from "./AiSettingsModal";
import { FreeAiProviderStrip } from "./FreeAiProviderStrip";

import { TutorComposer, TutorMessages, useTutorChat, useTutorOwner } from "./TutorConversation";
import { collectFigures } from "./tutor-figures";

interface RelatedPyqItem {
  sourceTitle?: string;
  sourceExam?: string;
  sourceYear?: string;
  option_5?: LangText | string;
  option_image_5?: LangText | string;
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

const LETTERS = ["A", "B", "C", "D", "E"];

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
  const ansStr = String(item.answer);

  return (
    <div className="ai-pyq-card">
      <div className="ai-pyq-head">
        <span className="ai-pyq-badge">PYQ #{index + 1} · {[item.sourceExam, item.sourceYear].filter(Boolean).join(" ") || item.sourceTitle || item.quid}</span>
        {item.topic && <span className="ai-pyq-topic">{item.topic}</span>}
      </div>
      <div className="ai-pyq-q">
        <MathText html={pickLang(item.question, lang)} />
        {qImg && <img src={qImg} alt={`Related PYQ ${index + 1}`} className="sp-q-img" loading="lazy" />}
      </div>
      <div className="ai-pyq-opts">
        {(["1", "2", "3", "4", "5"] as const).map((optKey, oi) => {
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
          {showSol ? "Hide Answer" : "Reveal answer"}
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

type TutorProps = {
  open: boolean;
  onClose: () => void;
  question: QuizQuestion | null;
  qNum: number;
  quizId?: string;
  showCheck: boolean;
  mode: TestRunMode;
  lang: "en" | "hi" | "bilingual";
  onReveal?: () => void;
};

export function AiTutorModal(props: TutorProps) {
  const owner = useTutorOwner(props.open, props.onClose);
  const q = props.question;
  if (!props.open || !q || owner === null) return null;
  const base = JSON.stringify([props.quizId,q.quid || q.id,props.lang]);
  const key = base + (props.showCheck ? ":solution:" + (q.answer || "") : ":hint");
  return <QuestionSession {...props} key={owner+key} owner={owner} question={q}
    threadId={q.quid ? key : ""} hints={props.showCheck ? base+":hint" : undefined}/>;
}

function QuestionSession({owner,threadId,hints,onClose,question,qNum,quizId,showCheck,mode,lang,onReveal}:
  TutorProps & {owner:string;threadId:string;hints?:string;question:QuizQuestion}) {
  const [items,setItems] = useState<RelatedPyqItem[]>([]);
  const [notice,setNotice] = useState("");
  const [searching,setSearching] = useState(false);
  const lookup = useRef<AbortController | null>(null);
  const [includeImage,setIncludeImage] = useState(false);
  const [copied, setCopied] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [providerLabel, setProviderLabel] = useState("🌸 Pollinations AI (Free Default)");
  const listRef = useRef<HTMLDivElement>(null);

  const digest = useMemo(()=>buildQuestionDigest(question,lang,showCheck),[question,lang,showCheck]);
  const pills = buildSmartQuestionPills(question,showCheck,mode);
  const figures = useMemo(()=>collectFigures(question,lang,showCheck),[question,lang,showCheck]);
  const provider = getActiveProvider(loadAiConfig());
  const vision = Boolean(provider && modelCapabilities(provider.model).vision);
  const timed = mode==="cbt" && !showCheck;
  const chat = useTutorChat({owner,id:timed?"":threadId,hints,language:lang==="en"?"English":"Hindi",
    system:timed
      ? "Teach only one general concept. No answers, options or solved examples. Topic data: " +
        JSON.stringify([question.subject,question.topic])
      : digest.systemPrompt,
    figures:timed ? [] : figures,allowImage:!timed && includeImage});
  const busy = searching || chat.busy;

  useEffect(() => {
    const sync = () => {
      setIncludeImage(false);
      setProviderLabel(getActiveProviderLabel());
    };
    sync();
    window.addEventListener("spAiConfigUpdated",sync);
    return () => {
      window.removeEventListener("spAiConfigUpdated",sync);
      lookup.current?.abort();
    };
  }, []);
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat.turns,chat.partial,busy,items,notice]);

  async function handlePillClick(pill: SmartPill) {
    if (busy) return;
    if (pill.kind === "reveal") return onReveal?.();
    if (pill.kind !== "related_pyqs") return chat.send(pill.prompt,pill.label);
    if (!showCheck) return;
    setItems([]); setNotice(""); setSearching(true);
    const controller = new AbortController();
    lookup.current = controller;
    const timer = setTimeout(()=>controller.abort(),30000);
    try {
      const qs = new URLSearchParams({
        quiz_id:quizId==="saved-custom" ? "" : quizId || "", topic:question.topic || "",
        subject:question.subject || "", exclude:question.quid || "", limit:"3",
      });
      const data = await apiJson<{items:RelatedPyqItem[]}>("/ai/related-pyqs?"+qs,{signal:controller.signal});
      if (controller.signal.aborted) return;
      const matches = data.items.filter(item=>/^[1-5]$/.test(item.answer) && item.quid!==question.quid);
      setItems(matches);
      if (!matches.length) setNotice("No verified questions found for this topic in your accessible question banks.");
    } catch (error) {
      const status = (error as {status?: number})?.status;
      setNotice(controller.signal.aborted ? "Search timed out. Try again."
        : status === 402 || status === 403 ? "Related PYQs are locked for this test or pass."
        : status === 429 ? "Too many searches. Please wait a minute."
        : "Could not load related PYQs. Check access or try again.");
    } finally {
      clearTimeout(timer);
      setSearching(false);
    }
  }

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
        <div className="ai-pop-card" role="dialog" aria-label="Question tutor">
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
                {showCheck ? `Solution Mode · ${digest.ansLine}` : timed ? "Live CBT · Concept hint" : "Hint mode · Answer hidden"}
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

            {searching && <div role="status">Searching verified questions…</div>}
            {notice && <p role="status">{notice}</p>}
            {!!items.length && <div className="ai-pyq-list">
              {items.map((item,index)=><RelatedPyqCard key={item.quid} item={item} index={index} lang={lang}/>)}
            </div>}
            <TutorMessages chat={chat} answer={showCheck ? digest.ansLine.match(/^Option ([A-E])/)?.[1] : undefined}/>
            {chat.turns.length>0 && showCheck && <div className="ai-pop-pills">
              {["Explain more simply","Give me one hint at a time","Make a revision card"].map(prompt=>
                <button key={prompt} className="ai-pop-pill" disabled={busy} onClick={()=>void chat.send(prompt)}>{prompt}</button>)}
            </div>}
          </div>

          <div className="ai-pop-foot">
            {!!figures.length && !timed && (vision ?
              <label className="tutor-caption"><input type="checkbox" checked={includeImage} disabled={busy}
                onChange={e=>setIncludeImage(e.target.checked)}/> Include {figures.length} diagram(s) with this message to {providerLabel}</label> :
              <small className="tutor-caption">Text only. Select a vision model or describe the diagram.</small>)}
            {showCheck && <div className="ai-pop-ext">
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
            </div>}
            {timed ? <>
              <small className="tutor-caption">Concept hints only during your timed test.</small>
              {chat.busy && <button type="button" className="ai-pop-pill" onClick={chat.stop}>Stop response</button>}
            </> :
              <TutorComposer chat={chat} label="Ask about this question" disabled={searching}
                onSend={text=>{
                  const related = pills.find(p=>p.kind==="related_pyqs");
                  if (related && /\b(?:similar|related|more|show|find|give)\b.{0,35}\b(?:pyqs?|previous year questions?)\b|(?:ऐसे|संबंधित).{0,20}(?:प्रश्न|सवाल)/i.test(text)) {
                    chat.setInput("");
                    void handlePillClick(related);
                  } else void chat.send(text);
                }}/>}
          </div>
        </div>
      </div>

      <AiSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </>
  );
}
