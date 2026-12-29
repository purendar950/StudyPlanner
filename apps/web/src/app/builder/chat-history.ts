import { useEffect, useRef, useState } from "react";
import { getLocalProfile } from "@/lib/supabase";
import type { Draft } from "./ChatQuiz";
import type { Source, Study } from "./ChatSources";
import type { Language, Progress, Style } from "./teacher";
import { styles } from "./teacher";

export type Request = { message: string; intent: "ask" | "quiz" | "mistake" | "guided"; draft?: Draft; anchor?:string; concepts?:string[]; offset?: number };
export type Entry = {
  request: Request; display?: string; reply: string; study?: Study; provider?: string;
  teacherKey?: string; topic?: string; progress?: Progress; needsTopic?: number; newsQuizCount?: number;
  week?: import("./ChatTools").Week; file?:boolean; scanResult?:boolean; coachReview?:boolean; lecture?:boolean;
  grounding?: {request:Request; source:Source};
  refresh?: "search" | "progress" | "quiz" | "source";
};
type Thread = { id: string; updated: number; entries: Entry[] };
type History = { active: string; threads: Thread[]; style: Style; language: Language };
const empty = (): History => ({ active:"", threads:[], style:"Conversational", language:"Auto" });
const changed = "spStudyChatChanged";
const MAX_CHATS = 25;
const MAX_TURNS = 60;

// Save only conversational text and search instructions. Retrieved content,
// scores, source explanations and signed quiz data require fresh access.
function snapshot(entry: Entry): Entry {
  const {request, display, reply, provider, topic, needsTopic, newsQuizCount, teacherKey} = entry;
  if(entry.coachReview && entry.request.intent!=="ask") return {request:{message:"Study insights",intent:"ask"},reply:"Open today's mission for a fresh review.",refresh:"source"};
  if(entry.coachReview) return {request:{message:"Review topic",intent:"ask"},reply:"Open Smart revision to practise again.",refresh:"source"};
  if(entry.scanResult) return {request:{message:"Image search",intent:"ask"},reply:"Reattach your image to search again.",refresh:"source"};
  if(entry.file) return {request:{message:"Attachment",intent:"ask"}, reply:"Reattach the file to ask again.",refresh:"source"};
  const refresh = entry.refresh ?? (entry.week ? "progress" : entry.study ? "search" : entry.progress ? "progress" :
    request.intent === "quiz" ? "quiz" : provider && !teacherKey ? "source" : undefined);
  return {
    request: { message:request.message, intent:request.intent, offset:request.offset, draft:request.draft, anchor:request.anchor, concepts:request.concepts },
    display, provider, teacherKey, topic, needsTopic, newsQuizCount, refresh,
    reply: refresh === "source" ? "Refresh the original search to explain this source again." :
      refresh === "search" ? "Library search" : refresh === "progress" ? "Progress review" : reply,
  };
}

function read(key: string): History {
  try {
    const data = JSON.parse(localStorage.getItem(key) || "null") as History | null;
    if (!data || !Array.isArray(data.threads)) return empty();
    const threads = data.threads.filter(t => typeof t?.id === "string" && Number.isFinite(t.updated) &&
      Array.isArray(t.entries) && t.entries.length && t.entries.every(e =>
        typeof e?.request?.message === "string" && typeof e.reply === "string" &&
        [e.provider,e.topic,e.teacherKey,e.display].every(v => v == null || typeof v === "string")))
      .slice(0,MAX_CHATS).map(t=>({...t,entries:t.entries.slice(-MAX_TURNS).map(snapshot)}));
    return {
      threads, active: threads.some(t=>t.id===data.active) ? data.active : "",
      style: Object.hasOwn(styles,data.style) ? data.style : "Conversational",
      language: ["Auto","English","Hinglish","Hindi"].includes(data.language) ? data.language : "Auto",
    };
  } catch { return empty(); }
}

export function useChatHistory(owner: string) {
  const key = "sp:study-chat:v1:" + owner;
  const [data, setData] = useState(() => owner ? read(key) : empty());
  const [unsaved, setUnsaved] = useState(false);
  const current = useRef(data);
  const sender = useRef({});
  const active = data.threads.find(t=>t.id===data.active);

  useEffect(() => {
    const sync = (event: Event) => {
      if (event instanceof StorageEvent) {
        if (event.key !== key && event.key !== null) return;
      } else {
        const detail = (event as CustomEvent).detail;
        if (detail.key !== key || detail.sender === sender.current) return;
      }
      current.current = getLocalProfile()?.id === owner ? read(key) : empty();
      setData(current.current);
      setUnsaved(false);
    };
    window.addEventListener(changed,sync);
    window.addEventListener("storage",sync);
    return () => {
      window.removeEventListener(changed,sync);
      window.removeEventListener("storage",sync);
    };
  },[key,owner]);

  function commit(next: History) {
    if (!owner || getLocalProfile()?.id !== owner) return;
    next.threads = next.threads.slice(0,MAX_CHATS);
    const safe = next.threads.map(t=>({...t, entries:t.entries.map(snapshot)}));
    // Keep the account's local footprint bounded, newest conversations first.
    let size = 0;
    const keep = safe.findIndex(t => (size += JSON.stringify(t).length) > 600000);
    if (keep > 0) next.threads = next.threads.slice(0,keep);
    current.current = next;
    setData(next);
    try {
      localStorage.setItem(key,JSON.stringify({...next,threads:safe.slice(0,next.threads.length)}));
      setUnsaved(false);
      window.dispatchEvent(new CustomEvent(changed,{detail:{key,sender:sender.current}}));
    } catch { setUnsaved(true); }
  }

  function append(entry: Entry) {
    const state = current.current;
    const prev = state.threads.find(t=>t.id===data.active);
    if (data.active && !prev) return; // deleted while a response was in flight
    const id = prev?.id || crypto.randomUUID();
    const entries = [...(prev?.entries ?? []),entry].slice(-MAX_TURNS);
    commit({...state, active:state.active === data.active ? id : state.active,
      threads:[{id,updated:Date.now(),entries},...state.threads.filter(t=>t.id!==id)]});
  }
  return {
    ...data, entries:active?.entries ?? [], append, unsaved,
    forgetProtected: () => commit({...current.current,
      threads:current.current.threads.map(t=>({...t,entries:t.entries.map(snapshot)}))}),
    select: (id: string) => commit({...current.current,active:id}),
    remove: (id: string) => commit({...current.current,
      active:current.current.active===id?"":current.current.active,
      threads:current.current.threads.filter(t=>t.id!==id)}),
    setStyle: (style:Style)=>commit({...current.current,style}),
    setLanguage: (language:Language)=>commit({...current.current,language}),
  };
}
