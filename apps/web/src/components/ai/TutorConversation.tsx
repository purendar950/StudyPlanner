"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, Send, Square, Trash2 } from "lucide-react";
import { callSelectedModel, conversationKey, selectedModel, type Language } from "@/app/builder/teacher";
import { ReplyActions, useDictation } from "@/app/builder/ChatTools";
import { getLocalProfile } from "@/lib/supabase";
import { formatAiMarkdown, modelCapabilities, type ChatMsg } from "@/lib/ai-client";
import { MathText } from "@/components/MathText";
import { renderFigures, type Figure } from "./tutor-figures";

type Turn = { prompt: string; label?: string; reply: string; model: string; providerKey: string };
type Thread = { id: string; turns: Turn[] };
type Options = {
  owner: string; id: string; system: string; language: Language;
  hints?: string; figures?: Figure[]; allowImage?: boolean;
};

function readThreads(owner: string): Thread[] {
  const data = JSON.parse(localStorage.getItem("sp:tutor:v1:" + owner) || "[]");
  if (!Array.isArray(data)) return [];
  return data.filter(t => typeof t?.id === "string" && Array.isArray(t.turns)
    && t.turns.every((v: Turn) => typeof v?.prompt === "string" && typeof v.reply === "string"
      && typeof v.providerKey === "string" && typeof v.model === "string"
      && (!v.label || typeof v.label === "string")));
}

export function useTutorOwner(open: boolean, onClose: () => void) {
  const [owner, setOwner] = useState<string | null>(() => getLocalProfile()?.id || "");
  useEffect(() => {
    const sync = () => {
      const current = getLocalProfile()?.id || "";
      if (!open) setOwner(current);
      else if (owner !== null && owner !== current) {
        // Never rebind an open test or report to a different student.
        setOwner(null);
        onClose();
      }
    };
    sync();
    window.addEventListener("spProfileUpdated", sync);
    return () => window.removeEventListener("spProfileUpdated", sync);
  }, [open, onClose, owner]);
  return owner;
}

// Mount with a key for the current account, question and reveal state.
// Solution threads can include the earlier hints, never the reverse.
export function useTutorChat({owner,id,system,language,hints,figures=[],allowImage}: Options) {
  const [turns,setTurns] = useState<Turn[]>(() => {
    if (!owner || !id) return [];
    try {
      const threads = readThreads(owner);
      // The newest thread wins when a fresh attempt adds a hint.
      return threads.find(t=>t.id===id || t.id===hints)?.turns ?? [];
    } catch { return []; }
  });
  const [input,setInput] = useState("");
  const [error,setError] = useState("");
  const [unsaved,setUnsaved] = useState(false);
  const [pending,setPending] = useState("");
  const [partial,setPartial] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const task = useRef<AbortController | null>(null);
  const busy = Boolean(pending);
  const mic = useDictation(language, !busy, text=>setInput(old=>(old+" "+text).trim().slice(0,3000)),setError);
  useEffect(() => {
    const cancel = () => task.current?.abort();
    window.addEventListener("spAiConfigUpdated", cancel);
    return () => {
      window.removeEventListener("spAiConfigUpdated", cancel);
      cancel();
      task.current = null;
    };
  }, []);
  useEffect(() => {
    const box = field.current;
    if (box) {
      box.style.height = "auto";
      box.style.height = Math.min(112,box.scrollHeight+2)+"px";
    }
  }, [input]);

  function persist(next: Turn[]) {
    setTurns(next);
    if (!owner || !id || getLocalProfile()?.id !== owner) return;
    try {
      const threads = readThreads(owner).filter(t=>t.id!==id && (next.length || t.id!==hints));
      if (next.length) threads.unshift({id,turns:next});
      // Cap both the number of threads and their combined size on shared devices.
      threads.splice(25);
      while (threads.length>1 && JSON.stringify(threads).length>600000) threads.pop();
      localStorage.setItem("sp:tutor:v1:"+owner,JSON.stringify(threads));
      setUnsaved(false);
    } catch { setUnsaved(true); }
  }

  async function send(text: string, label?: string, replaceLast=false) {
    const prompt = text.trim().slice(0,3000);
    if (!prompt || task.current) return;
    if (!owner || getLocalProfile()?.id !== owner) {
      setError("Sign in again to use your AI tutor.");
      return;
    }
    const controller = new AbortController();
    task.current = controller;
    const {signal} = controller;
    const prior = replaceLast ? turns.slice(0,-1) : turns;
    setError(""); setInput(""); setPartial(""); setPending(label || prompt);
    mic.stop();
    try {
      const model = selectedModel();
      const providerKey = await conversationKey(model);
      const history: ChatMsg[] = [];
      for (const turn of prior.slice(-8).reverse()) {
        if (turn.providerKey !== providerKey) break;
        history.unshift({role:"user",content:turn.prompt.slice(0,1000)},
          {role:"assistant",content:turn.reply.slice(0,1600)});
      }
      const current: ChatMsg = {role:"user",content:prompt};
      let instruction = system;
      if (figures.length) {
        if (allowImage && typeof model.provider !== "string" && modelCapabilities(model.provider.model).vision) {
          try { current.image = await renderFigures(figures, signal); }
          catch { throw Error("The diagram could not be attached. Describe it or use a screenshot in Ask AI."); }
        } else {
          instruction += "\nImages are missing. Never guess visual values. Ask for a description if needed. Captions: " +
            JSON.stringify(figures.map(f=>[f.label,f.alt]));
        }
      }
      const result = await callSelectedModel(model, owner, [{role:"system",content:instruction},...history,current],
        signal, delta=>{ if (task.current===controller && !signal.aborted) setPartial(p=>p+delta); }, 90000);
      if (task.current!==controller || signal.aborted || getLocalProfile()?.id!==owner) return;
      persist([...prior,{prompt,label,reply:result.reply.slice(0,16000),model:result.model,providerKey}].slice(-20));
    } catch (e) {
      if (task.current!==controller) return;
      setInput(old=>old || prompt);
      setError(signal.aborted ? "Response stopped. Your question is ready to edit." :
        e instanceof Error ? e.message : "Unable to answer. Please retry.");
    } finally {
      if (task.current===controller) {
        task.current=null;
        setPending(""); setPartial("");
      }
    }
  }
  return {turns,input,setInput,error,unsaved,pending,partial,busy,field,mic,send,language,
    stop:()=>task.current?.abort(),clear:()=>{persist([]);setError("");setInput("");}};
}

type Chat = ReturnType<typeof useTutorChat>;

export function TutorMessages({chat,answer}:{chat:Chat;answer?:string}) {
  return <div className="ai-pop-msgs">
    {chat.turns.map((t,i)=>{
      const claim = t.reply.match(/(?:correct (?:answer|option)|final answer|सही उत्तर)\s*(?:is|है)?\s*[:=*-]*\s*(?:option\s*)?\(?([A-E])\b/i);
      return <div className="tutor-turn" key={i}>
        <div className="ai-pop-msg is-user">{t.label || t.prompt}</div>
        <div className="ai-pop-msg is-bot">
          {answer && claim && claim[1].toUpperCase()!==answer &&
            <div role="alert">This explanation conflicts with the answer key ({answer}). Check the official solution.</div>}
          <MathText key={t.reply} className="ai-md-body" html={formatAiMarkdown(t.reply)} />
          <div className="ai-pop-model-tag">{t.model}
            <ReplyActions reply={t.reply} language={chat.language}
              edit={chat.busy?undefined:()=>{chat.setInput(t.prompt);chat.field.current?.focus();}}
              retry={!chat.busy && i===chat.turns.length-1?()=>void chat.send(t.prompt,t.label,true):undefined}/>
          </div>
        </div>
      </div>;
    })}
    {chat.busy && <>
      <div className="ai-pop-msg is-user">{chat.pending}</div>
      <div className="ai-pop-msg is-bot tutor-stream" role="status">{chat.partial || "Thinking…"}</div>
    </>}
    {chat.error && <div role="alert">{chat.error}</div>}
    {chat.unsaved && <small>Local storage unavailable. This chat may be lost on refresh.</small>}
  </div>;
}

export function TutorComposer({chat,label,disabled,onSend}:{chat:Chat;label:string;disabled?:boolean;onSend?:(s:string)=>void}) {
  const submit = () => { if (!disabled && chat.input.trim()) void (onSend || chat.send)(chat.input); };
  return <form className="ai-pop-form tutor-form" onSubmit={e=>{e.preventDefault();submit();}}>
    <textarea rows={1} maxLength={3000} ref={chat.field} aria-label={label} placeholder={label}
      value={chat.input} onChange={e=>chat.setInput(e.target.value)}
      onKeyDown={e=>{
        if (e.key==="Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
          e.preventDefault();
          submit();
        }
      }}/>
    {chat.busy ? <button type="button" onClick={chat.stop} aria-label="Stop response"><Square size={15}/></button> :
      <>
        {!!chat.turns.length && <button type="button" className="tutor-secondary" aria-label="Clear chat" title="Clear chat"
          onClick={()=>{if(window.confirm("Clear this conversation on this device?")) chat.clear();}}><Trash2 size={15}/></button>}
        <button type="button" className="tutor-secondary" aria-label={chat.mic.listening?"Stop dictation":"Voice input"}
          aria-pressed={chat.mic.listening} onClick={chat.mic.toggle}><Mic size={16}/></button>
        <button type="submit" disabled={disabled || !chat.input.trim()} aria-label="Send"><Send size={15}/></button>
      </>}
  </form>;
}
