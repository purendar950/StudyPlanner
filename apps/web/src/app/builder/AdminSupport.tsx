"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Headphones, RefreshCw, Send } from "lucide-react";
import { apiJson } from "@/lib/api";
import { getLocalProfile } from "@/lib/supabase";

type Message={id:string; sender:"student"|"admin"; text:string; status:"sent"|"sending"|"failed"; createdAt:string};
type Page={messages:Message[]; available:boolean; hasMore:boolean};
const endpoint="/notifications/support";
const stamp=(v:string)=>new Date(v).toLocaleString("en-IN",{day:"numeric",month:"short",hour:"numeric",minute:"2-digit"});

function combine(prev:Message[],rows:Message[]){
  const map=new Map(prev.map(row=>[row.id,row]));
  for(const row of rows){
    if(row.status!=="sending" || !map.has(row.id))map.set(row.id,row);
  }
  return Array.from(map.values()).sort((a,b)=>a.id.length-b.id.length || a.id.localeCompare(b.id));
}

type Props={owner:string;visible:boolean;back?:()=>void;controls?:React.ReactNode;full?:boolean;initial?:string};
export function AdminSupport({owner,visible,back,controls,full,initial=""}:Props){
  const [messages,setMessages]=useState<Message[]>([]);
  const [available,setAvailable]=useState<boolean>();
  const [older,setOlder]=useState(false);
  const paging=useRef(false);
  const [text,setText]=useState(initial);
  const [sending,setSending]=useState(false);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");
  const [delivery,setDelivery]=useState("");
  const feed=useRef<HTMLDivElement>(null);
  const bottom=useRef(true);
  const requesting=useRef<AbortController|null>(null);
  const sendingRef=useRef<AbortController|null>(null);
  const lastRequest=useRef<{text:string;clientId:string}|undefined>(undefined);
  const current=()=>!!owner && getLocalProfile()?.id===owner;
  const headers={"X-Support-Account":owner};

  async function refresh(before?:string){
    if(requesting.current || !current())return;
    const ctrl=new AbortController();
    requesting.current=ctrl;
    const timer=setTimeout(()=>ctrl.abort(),20000);
    setLoading(true);
    try{
      const page=await apiJson<Page>(endpoint+(before?"?before="+encodeURIComponent(before):""),{signal:ctrl.signal,headers});
      if(!current() || ctrl.signal.aborted)return;
      const box=feed.current;
      const height=box?.scrollHeight || 0;
      setAvailable(page.available);setError("");
      setMessages(prev=>combine(prev,page.messages));
      if(before || !paging.current)setOlder(page.hasMore);
      if(before)paging.current=true;
      if(before && box){
        bottom.current=false;
        requestAnimationFrame(()=>{box.scrollTop+=box.scrollHeight-height;});
      }
    }catch{
      if(requesting.current===ctrl && current())setError("Couldn’t refresh support. Try again.");
    }finally{
      clearTimeout(timer);
      if(requesting.current===ctrl){requesting.current=null;setLoading(false);}
    }
  }

  useEffect(()=>{
    if(!visible || !owner)return;
    const update=()=>{if(!document.hidden)void refresh();};
    update();
    const timer=setInterval(update,12000);
    document.addEventListener("visibilitychange",update);
    return ()=>{
      clearInterval(timer);document.removeEventListener("visibilitychange",update);
      requesting.current?.abort();requesting.current=null;
    };
  },[owner,visible]);
  useEffect(()=>()=>{sendingRef.current?.abort();},[]);
  useEffect(()=>{
    const el=feed.current;
    if(el && bottom.current)el.scrollTop=el.scrollHeight;
  },[messages,visible]);

  async function send(){
    const value=text.trim();
    if(!value || value.length>1500 || sendingRef.current || !available || !current())return;
    const ctrl=new AbortController();
    sendingRef.current=ctrl;setSending(true);setDelivery("");
    const timer=setTimeout(()=>ctrl.abort(),45000);
    try{
      if(lastRequest.current?.text!==value)lastRequest.current={text:value,clientId:crypto.randomUUID()};
      const row=await apiJson<Message>(endpoint,{method:"POST",headers,signal:ctrl.signal,body:JSON.stringify(lastRequest.current)});
      if(!current())return;
      bottom.current=true;
      setMessages(prev=>combine(prev,[row]));
      if(row.status==="sent"){setText("");lastRequest.current=undefined;}
      else if(row.status==="failed"){lastRequest.current=undefined;setDelivery("Delivery failed. Check the message and retry.");}
      else setDelivery("Delivery pending. Refresh to check before retrying.");
    }catch(err){
      if(!current())return;
      const status=(err as {status?:number}).status;
      setDelivery(status===429?"Too many messages. Try again in a minute.":status===503?"Admin support is temporarily unavailable.":"Delivery unconfirmed. Retry this message to check its status.");
    }finally{clearTimeout(timer);sendingRef.current=null;setSending(false);}
  }

  return <section className={"ask-grid support-room"+(full?" ask-full":"")} aria-label="Private admin support">
    <header className="ask-head">
      {back && <button onClick={back} aria-label="Back to AI chat"><ArrowLeft size={18}/></button>}
      <span className="ask-avatar"><Headphones size={20}/></span>
      <div className="ask-identity"><strong>Admin support</strong><small>Private conversation</small></div>
      <button aria-label="Refresh support" title="Refresh support" onClick={()=>void refresh()} disabled={loading}><RefreshCw size={17}/></button>
      {controls}
    </header>
    <div className="ask-feed support-log" role="log" aria-label="Messages with admin" ref={feed}
      onScroll={e=>{const box=e.currentTarget;bottom.current=box.scrollHeight-box.scrollTop-box.clientHeight<60;}}>
      {older && <button disabled={loading} className="support-earlier" onClick={()=>void refresh(messages[0]?.id)}>Earlier messages</button>}
      {!messages.length && <div className="support-intro">
        <Headphones size={26}/><strong>How can we help?</strong>
        <p>Send a message to the StudyPlanner admin. Replies appear here and in your notifications.</p>
        <small>Your display name and message go to the admin on Telegram. AI chat history stays separate. Never send passwords, OTPs or PINs.</small>
      </div>}
      {messages.map(m=><div key={m.id} className="support-row" data-by={m.sender}>
        <div className={m.sender==="student"?"ask-user":"ask-bubble"}>
          {m.sender==="admin" && <b>StudyPlanner admin</b>}
          <p>{m.text}</p>
        </div>
        <small>{stamp(m.createdAt)}{m.sender==="student" && (" · "+({sent:"Sent",sending:"Pending",failed:"Not delivered"})[m.status])}</small>
      </div>)}
    </div>
    <form className="ask-compose support-compose" onSubmit={e=>{e.preventDefault();void send();}}>
      {error && <small role="alert">{error}</small>}
      {delivery && <small role="alert">{delivery}</small>}
      {available===undefined && !error && <small role="status">Opening support…</small>}
      {available===false && <small role="status">Admin support is currently unavailable.</small>}
      <div>
        <textarea value={text} aria-label="Message admin" rows={2} placeholder="Message the admin…" maxLength={1500}
          disabled={sending} onChange={e=>{setText(e.target.value);setDelivery("");}}
          onKeyDown={e=>{if(e.key==="Enter" && !e.shiftKey && !e.nativeEvent.isComposing){e.preventDefault();void send();}}}/>
        <button type="submit" className="ask-send" aria-label="Send to admin" disabled={sending||!available||!text.trim()||text.length>1500}><Send size={18}/></button>
      </div>
      <small>{sending?"Sending…":"Text only · "+text.length+" / 1,500"}</small>
    </form>
  </section>;
}
