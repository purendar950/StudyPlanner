import { useEffect, useRef, useState } from "react";
import { Check, Copy, Pencil, RefreshCw, Volume2, VolumeX } from "lucide-react";
import { apiJson } from "@/lib/api";
import { getLocalProfile } from "@/lib/supabase";
import type { Language, Progress } from "./teacher";

export type Week = { plans: {id:string; title:string}[]; tasks: {title:string; date:string}[] };

export async function revisionWeek(input:string, stats:Progress, signal:AbortSignal):Promise<Week> {
  const plans = await apiJson<Week["plans"]>("/planner/plans",{signal});
  const subject = input.match(/\b(?:for|on)\s+(.+)$/i)?.[1]?.slice(0,80);
  const weak = (stats.topics?.length ? stats.topics : stats.sections)
    .filter(area=>area.wrong && area.right+area.wrong>=3).map(area=>area.name);
  const topics = subject ? [subject] : weak.length ? weak : ["Mixed practice"];
  const today = Date.now()+330*60000;
  const tasks = ["Recall key rules", "Solve 10 untimed PYQs", "Explain each mistake", "Retry without hints",
    "Solve a timed set", "Review slow questions", "Retest and compare accuracy"].map((action,i)=>({
      title:topics[i%topics.length]+" · "+action,date:new Date(today+i*86400000).toISOString().slice(0,10)
    }));
  return {plans,tasks};
}

export function Schedule({week, owner}:{week:Week;owner:string}) {
  const [plan,setPlan] = useState(week.plans[0]?.id || "");
  const [count,setCount] = useState(0);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState(false);
  const active = useRef(false);
  async function save(){
    if(!plan || active.current) return;
    active.current=true; setBusy(true); setError(false);
    try {
      for(let i=count;i<week.tasks.length;i++){
        if(getLocalProfile()?.id!==owner) throw Error();
        await apiJson("/planner/items",{method:"POST",body:JSON.stringify({...week.tasks[i],planId:plan,durationMin:20})});
        setCount(i+1);
      }
    } catch { setError(true); }
    finally {active.current=false;setBusy(false);}
  }
  return <div className="ask-week">
    <b>7 days · 20 min a day</b>
    {week.tasks.map((t,i)=><p key={t.date}><small>{i<count?"✓ ":""}{t.date}</small>{t.title}</p>)}
    {error && <p role="alert">{count} of 7 added. Check Planner before retrying.</p>}
    {count===7 || !week.plans.length ? <a href="/planner">{count===7?"Open Planner":"Create a plan in Planner first"}</a> : <>
      <select aria-label="Destination plan" value={plan} disabled={busy || count>0} onChange={e=>setPlan(e.target.value)}>
        {week.plans.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}
      </select>
      <button className="ask-start" disabled={busy} onClick={save}>{busy?"Adding…":count?"Add remaining days":"Add 7 days to Planner"}</button>
    </>}
  </div>;
}

export function ReplyActions({reply, language, edit, retry}:{reply:string;language:Language; edit?:()=>void; retry?:()=>void}){
  const [copied,setCopied] = useState("");
  const [reading,setReading] = useState(false);
  const [speechError,setSpeechError] = useState(false);
  function speak(){
    window.speechSynthesis.cancel();
    if(reading){setReading(false);return;}
    const voice=new SpeechSynthesisUtterance(reply);
    voice.lang=language==="Hindi" || language==="Hinglish" || /[\u0900-\u097f]/.test(reply)?"hi-IN":"en-IN";
    voice.onend=()=>setReading(false);
    voice.onerror=()=>{setReading(false);setSpeechError(true);};
    setReading(true);setSpeechError(false);window.speechSynthesis.speak(voice);
  }
  useEffect(()=>()=>{if(reading) window.speechSynthesis?.cancel();},[reading]);
  return <div className="ask-tools">
    {reply && <button title="Copy reply" aria-label="Copy reply" onClick={async()=>{
      try {await navigator.clipboard.writeText(reply);setCopied("yes");} catch {setCopied("unavailable");}
    }}>{copied==="yes"?<Check size={14}/>:<Copy size={14}/>}</button>}
    {reply && typeof window!=="undefined" && window.speechSynthesis && <button title="Read aloud" aria-label={reading?"Stop reading":"Read aloud"} onClick={speak}>
      {reading?<VolumeX size={15}/>:<Volume2 size={15}/>}</button>}
    {edit && <button title="Edit message" aria-label="Edit message" onClick={edit}><Pencil size={14}/></button>}
    {retry && <button title="Retry" aria-label="Retry" onClick={retry}><RefreshCw size={14}/></button>}
    {copied==="unavailable" && <small>Clipboard unavailable</small>}
    {speechError && <small>Voice unavailable</small>}
  </div>;
}

type Recognition = { lang:string; start:()=>void; abort:()=>void; onend:()=>void; onerror:()=>void;
  onresult:(e:{results:{transcript:string}[][]})=>void };
type VoiceWindow = Window & { SpeechRecognition?:new()=>Recognition; webkitSpeechRecognition?:new()=>Recognition };
export function useDictation(language:Language, enabled:boolean, write:(s:string)=>void, fail:(s:string)=>void){
  const ref = useRef<Recognition|null>(null);
  const [listening,setListening]=useState(false);
  function stop(){
    const current=ref.current;ref.current=null;current?.abort();setListening(false);
  }
  useEffect(()=>{if(!enabled)stop();return stop;},[enabled]);
  function toggle(){
    if(ref.current){stop();return;}
    const w=window as VoiceWindow;
    const Speech=w.SpeechRecognition || w.webkitSpeechRecognition;
    if(!Speech){fail("Voice input is unavailable in this browser. Try your keyboard microphone.");return;}
    const mic=new Speech();
    mic.lang=language==="English"?"en-IN":language==="Auto" && !navigator.language.startsWith("hi")?"en-IN":"hi-IN";
    mic.onresult=e=>{if(ref.current===mic) write(e.results[0][0].transcript);};
    mic.onend=()=>{if(ref.current===mic){ref.current=null;setListening(false);}};
    mic.onerror=()=>{if(ref.current===mic){fail("Voice input failed. Check microphone permissions.");stop();}};
    ref.current=mic;
    try{setListening(true);mic.start();}catch{stop();fail("Microphone unavailable.");}
  }
  return {toggle,listening,stop};
}
