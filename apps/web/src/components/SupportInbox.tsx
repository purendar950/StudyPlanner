"use client";

import {useEffect,useRef,useState} from "react";
import {ArrowLeft, ArrowRight, CheckCheck, Flag, RefreshCw, Send} from "lucide-react";
import {apiJson} from "@/lib/api";
import {getLocalProfile} from "@/lib/supabase";
import type {SupportPage,SupportMessage} from "@/lib/support";
import {SupportPhoto} from "./SupportPhoto";
import "./support-inbox.css";

const api="/admin/telegram/support";
const labels={pending:"Pending",working:"In progress",resolved:"Resolved",urgent:"Urgent",blocked:"Blocked"};
type State=keyof typeof labels;
type Item={user_id:string;latest:number;last_student:number;seen:number;display_name:string;category:string;state:State;urgent:boolean;preview:string;updated_at:string};
type Queue={items:Item[];counts:Record<State,number>;total:number;mode:string};
type Thread=SupportPage & {case:Item;profile:{full_name:string;username:string};paid:boolean};
const stamp=(time:string)=>new Date(time).toLocaleString("en-IN",{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});
const post=(path:string,data?:unknown)=>apiJson(api+path,{method:"POST",body:data?JSON.stringify(data):undefined});

function Conversation({mid,update,close}:{mid:string;update:()=>void;close:()=>void}){
  const [thread,setThread]=useState<Thread>();
  const [messages,setMessages]=useState<SupportMessage[]>([]);
  const [more,setMore]=useState(false);
  const [draft,setDraft]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const feed=useRef<HTMLDivElement>(null);
  const request=useRef(0);
  const attempt=useRef({text:"",key:""});
  const viewed=useRef(0);
  const active=thread?.case;
  async function load(before?:string){
    const sequence=++request.current;
    try{
      const page=await apiJson<Thread>(api+"/thread/"+mid+(before?"?before="+before:""));
      if(request.current!==sequence)return;
      const el=feed.current;
      const bottom=!el || el.scrollHeight-el.clientHeight-el.scrollTop<70;
      const height=el?.scrollHeight||0;
      setThread(page);
      setMessages(prev=>{
        const all=new Map([...prev,...page.messages].map(m=>[m.id,m]));
        return Array.from(all.values()).sort((a,b)=>Number(a.id)-Number(b.id));
      });
      if(before || !el)setMore(page.hasMore);
      requestAnimationFrame(()=>{
        const box=feed.current;
        if(!box)return;
        if(before)box.scrollTop+=box.scrollHeight-height;
        else if(bottom)box.scrollTop=box.scrollHeight;
      });
      const c=page.case;
      if(!before && bottom && !document.hidden && c.seen<c.last_student && viewed.current!==c.last_student
        && page.messages.some(m=>Number(m.id)===c.last_student)){
        viewed.current=c.last_student;
        void post("/thread/"+c.last_student,{action:"seen",clientId:crypto.randomUUID()})
          .catch(()=>{viewed.current=0;});
      }
    }catch{if(request.current===sequence)setError("Couldn’t load this conversation. Refresh to try again.");}
  }
  useEffect(()=>{
    void load();
    const timer=setInterval(()=>{if(!document.hidden)void load();},15000);
    return ()=>{request.current++;clearInterval(timer);};
  },[mid]);
  async function act(action:string){
    if(!active || busy)return;
    if(action==="blocked" && !window.confirm("Pause incoming support messages from this student?"))return;
    const text=draft.trim();
    if(action==="reply" && !text)return;
    setBusy(true);setError("");
    if(action!=="reply" || attempt.current.text!==text)attempt.current={key:crypto.randomUUID(),text};
    try{
      await post("/thread/"+active.latest,{action,clientId:attempt.current.key,text:action==="reply"?text:""});
      if(action==="reply"){setDraft("");attempt.current={key:"",text:""};}
      update();
    }catch{setError("Couldn’t confirm that action. Check the latest messages before retrying.");}
    finally{await load();setBusy(false);}
  }
  const blocked=active?.state==="blocked";
  return <section className="si-thread">
    <header><button onClick={close} aria-label="Back to conversations"><ArrowLeft size={16}/></button>
      <strong>{thread?.profile.full_name||active?.display_name||"Student"}</strong>
      {thread && <small>{thread.paid?"Active pass":"Free"} · {thread.profile.username||active?.user_id.slice(0,8)}</small>}
      <button onClick={()=>{setError("");void load();}} aria-label="Refresh conversation"><RefreshCw size={15}/></button>
    </header>
    {active && <div className="si-actions">
      <small>{labels[active.state]}</small>
      {!blocked && <>
        <button disabled={busy} onClick={()=>void act(active.urgent?"normal":"urgent")}><Flag size={13}/>{active.urgent?"Clear urgent":"Urgent"}</button>
        {active.state==="pending" && <button disabled={busy} onClick={()=>void act("working")}>In progress</button>}
        <button disabled={busy} onClick={()=>void act(active.state==="resolved"?"pending":"resolved")}><CheckCheck size={14}/>{active.state==="resolved"?"Reopen":"Resolve"}</button>
      </>}
      <button disabled={busy} onClick={()=>void act(blocked?"pending":"blocked")}>{blocked?"Unblock":"Block spam"}</button>
    </div>}
    <div ref={feed} className="si-feed" role="log">
      {more && <button onClick={()=>void load(messages[0]?.id)}>Earlier messages</button>}
      {!thread && !error && <small>Opening conversation…</small>}
      {messages.map(m=><article key={m.id} data-by={m.sender}>
        <p>{m.text}</p>
        {m.photo && <SupportPhoto id={m.id}/>}
        <small>{m.sender==="admin"?"Admin":"Student"} · {stamp(m.createdAt)}{m.status!=="sent"?" · "+m.status:""}</small>
      </article>)}
    </div>
    {error && <small role="alert">{error}</small>}
    {active && !blocked && <form onSubmit={e=>{e.preventDefault();void act("reply");}}>
      <select aria-label="Quick reply" disabled={busy} value="" onChange={e=>setDraft(e.target.value)}>
        <option value="">Choose a quick reply…</option>
        <option>Thanks for reporting this. I’m checking it now.</option>
        <option>Please send your order ID. Never share a PIN, OTP or password.</option>
        <option>Please send the test name and question number.</option>
        <option>Please try again and tell me if the issue continues.</option>
      </select>
      <textarea rows={3} placeholder="Reply privately…" aria-label="Reply to student" disabled={busy} maxLength={3000} value={draft} onChange={e=>setDraft(e.target.value)}/>
      <button className="si-send" disabled={busy||!draft.trim()}><Send size={14}/> Send reply</button>
    </form>}
  </section>;
}

export function SupportInbox(){
  const [owner]=useState(()=>getLocalProfile()?.id);
  const [allowed,setAllowed]=useState(true);
  const [filter,setFilter]=useState("all");
  const [offset,setOffset]=useState(0);
  const [data,setData]=useState<Queue>();
  const [error,setError]=useState("");
  const [mid,setMid]=useState(()=>new URLSearchParams(window.location.search).get("message")?.match(/^\d+$/)?.[0]||"");
  const [pulse,setPulse]=useState(0);
  const [online,setOnline]=useState(false);
  const refresh=()=>setPulse(n=>n+1);
  useEffect(()=>{
    const check=()=>{if(getLocalProfile()?.id!==owner){setAllowed(false);setOnline(false);}};
    window.addEventListener("spProfileUpdated",check);
    window.addEventListener("storage",check);
    return ()=>{window.removeEventListener("spProfileUpdated",check);window.removeEventListener("storage",check);};
  },[owner]);
  useEffect(()=>{
    if(!allowed)return;
    let stale=false;
    const load=()=>{if(!document.hidden)void apiJson<Queue>(api+"?state="+filter+"&offset="+offset)
      .then(d=>{if(!stale){setData(d);setError("");}})
      .catch(()=>{if(!stale)setError("Unable to refresh support. Try again.");});};
    load();
    const timer=setInterval(load,30000);
    document.addEventListener("visibilitychange",load);
    return ()=>{stale=true;clearInterval(timer);document.removeEventListener("visibilitychange",load);};
  },[pulse,filter,offset,allowed]);
  useEffect(()=>{
    if(!online)return;
    const timer=setInterval(()=>{if(!document.hidden)void post("/presence/Online").catch(()=>setOnline(false));},60000);
    return ()=>clearInterval(timer);
  },[online]);
  async function presence(mode:string){
    try{await post("/presence/"+mode);setOnline(mode==="Online");refresh();}
    catch{setError("Could not set availability.");}
  }
  function choose(state:string){setFilter(state);setOffset(0);setMid("");}
  if(!allowed)return <p>Account changed. Reload to access support.</p>;
  return <div className="si" data-open={!!mid}>
    <div className="si-summary">
      {(Object.keys(labels) as State[]).map(k=><button key={k} aria-pressed={filter===k} onClick={()=>choose(filter===k?"all":k)}>
        <small>{labels[k]}</small><strong>{data?.counts[k]??"–"}</strong></button>)}
    </div>
    <div className="si-toolbar">
      <button onClick={()=>choose("all")} aria-pressed={filter==="all"}>All conversations</button>
      <label>Availability <select aria-label="Availability" value={data?.mode||"Offline"} onChange={e=>void presence(e.target.value)}>
        {["Online","Away","Offline"].map(k=><option key={k}>{k}</option>)}
      </select></label>
      <button aria-label="Refresh inbox" onClick={refresh}><RefreshCw size={16}/></button>
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="si-columns">
      <section className="si-list">
        {!data && !error && <p>Loading inbox…</p>}
        {data?.items.length===0 && <p>No conversations in this view.</p>}
        {data?.items.map(row=><button key={row.user_id} onClick={()=>setMid(String(row.last_student))}>
          <strong>{row.urgent && "⚑ "}{row.display_name}</strong>
          <small>{row.category} · {labels[row.state]} · {stamp(row.updated_at)}</small>
          <span>{row.preview}</span>
        </button>)}
        {data && (data.total>25 || offset>0) && <footer>
          <button disabled={!offset} onClick={()=>setOffset(offset-25)}><ArrowLeft size={16}/></button>
          {offset+1}–{Math.min(data.total,offset+25)} of {data.total}
          <button disabled={data.total<=offset+25} onClick={()=>setOffset(offset+25)}><ArrowRight size={16}/></button>
        </footer>}
      </section>
      {mid?<Conversation key={mid} mid={mid} update={refresh} close={()=>setMid("")}/>:<div className="si-empty">Choose a conversation to read and reply.</div>}
    </div>
  </div>;
}
