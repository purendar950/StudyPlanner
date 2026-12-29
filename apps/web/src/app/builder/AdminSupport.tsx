"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Headphones, ImagePlus, Search, X, RefreshCw, Send } from "lucide-react";
import { apiJson } from "@/lib/api";
import { getLocalProfile } from "@/lib/supabase";

import "./chat.css";
import {SupportPhoto} from "@/components/SupportPhoto";
import {categories,diagnostics,issueKind,preparePhoto,useSupportSignal,type SupportMessage as Message,type SupportPage as Page} from "@/lib/support";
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
  const draftKey="sp.help.draft."+owner;
  const [text,setText]=useState(()=>{
    try{return initial || sessionStorage.getItem(draftKey) || "";}catch{return initial;}
  });
  const [category,setCategory]=useState(()=>issueKind(initial)||categories.find(c=>initial.startsWith(c+" ·"))||"General");
  const [image,setImage]=useState("");
  const [preparing,setPreparing]=useState(false);
  const [info,setInfo]=useState<Page>();
  const [search,setSearch]=useState(false);
  const [term,setTerm]=useState("");
  const [details,setDetails]=useState("");
  const [atBottom,setAtBottom]=useState(true);
  const {revision}=useSupportSignal(visible);
  const file=useRef<HTMLInputElement>(null);
  const pendingUpdate=useRef(false);
  const limit=image?650:1500;
  const value=[text.trim(),details].filter(Boolean).join("\n");
  const matches=messages.filter(m=>m.text.toLowerCase().includes(term.trim().toLowerCase()));
  useEffect(()=>{
    try{
      if(text.trim())sessionStorage.setItem(draftKey,text);
      else sessionStorage.removeItem(draftKey);
    }catch{}
  },[draftKey,text]);

  async function attach(f?:File){
    if(!f)return;
    setPreparing(true);setDelivery("");
    try{setImage(await preparePhoto(f));}
    catch{setDelivery("Choose a JPG, PNG or WebP up to 5 MB. Try a smaller screenshot.");}
    finally{setPreparing(false);}
  }
  const [sending,setSending]=useState(false);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState("");
  const [delivery,setDelivery]=useState("");
  const feed=useRef<HTMLDivElement>(null);
  const bottom=useRef(true);
  const requesting=useRef<AbortController|null>(null);
  const sendingRef=useRef<AbortController|null>(null);
  const lastRequest=useRef<{text:string;clientId:string;category:string;image?:string}|undefined>(undefined);
  const current=()=>!!owner && getLocalProfile()?.id===owner;
  const headers={"X-Support-Account":owner};

  async function refresh(before?:string){
    if(!current())return;
    if(requesting.current){if(!before)pendingUpdate.current=true;return;}
    const ctrl=new AbortController();
    requesting.current=ctrl;
    const timer=setTimeout(()=>ctrl.abort(),20000);
    setLoading(true);
    try{
      const page=await apiJson<Page>(endpoint+(before?"?before="+encodeURIComponent(before):""),{signal:ctrl.signal,headers});
      if(!current() || ctrl.signal.aborted)return;
      const box=feed.current;
      const height=box?.scrollHeight || 0;
      setInfo(page);setAvailable(page.available);setError("");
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
      if(requesting.current===ctrl){requesting.current=null;setLoading(false);if(pendingUpdate.current){pendingUpdate.current=false;void refresh();}}
    }
  }

  useEffect(()=>{
    if(!visible || !owner)return;
    const update=()=>{if(!document.hidden)void refresh();};
    update();
    const timer=setInterval(update,30000);
    document.addEventListener("visibilitychange",update);
    return ()=>{
      clearInterval(timer);document.removeEventListener("visibilitychange",update);
      requesting.current?.abort();requesting.current=null;
    };
  },[owner,visible]);
  useEffect(()=>{if(visible && revision && !document.hidden)void refresh();},[revision]);
  useEffect(()=>{
    if(!visible || search || !atBottom || !info?.unread || !info.latest || !messages.some(m=>m.id===info.latest) || document.hidden || !current())return;
    const timer=setTimeout(()=>{
      if(!document.hidden && current())void apiJson(endpoint+"/read/"+info.latest,{method:"POST",headers}).catch(()=>{});
    },400);
    return ()=>clearTimeout(timer);
  },[info,visible,atBottom,search,messages]);
  useEffect(()=>()=>{sendingRef.current?.abort();},[]);
  useEffect(()=>{
    const el=feed.current;
    if(el && bottom.current)el.scrollTop=el.scrollHeight;
  },[messages,visible]);

  async function send(){
    if(!text.trim() || preparing || value.length>limit || sendingRef.current || !available || !current())return;
    const ctrl=new AbortController();
    sendingRef.current=ctrl;setSending(true);setDelivery("");
    const timer=setTimeout(()=>ctrl.abort(),45000);
    try{
      const last=lastRequest.current;
      if(!last || last.text!==value || last.category!==category || last.image!==(image||undefined))
        lastRequest.current={text:value,category,image:image||undefined,clientId:crypto.randomUUID()};
      const row=await apiJson<Message>(endpoint,{method:"POST",headers,signal:ctrl.signal,body:JSON.stringify(lastRequest.current)});
      if(!current())return;
      bottom.current=true;setAtBottom(true);setSearch(false);setTerm("");
      setMessages(prev=>combine(prev,[row]));
      if(row.status==="sent"){setText("");setDetails("");setImage("");lastRequest.current=undefined;}
      else if(row.status==="failed"){lastRequest.current=undefined;setDelivery("Delivery failed. Check the message and retry.");}
      else setDelivery("Delivery pending. Refresh to check before retrying.");
    }catch(err){
      if(!current())return;
      const status=(err as {status?:number}).status;
      setDelivery(status===429?"Too many messages. Try again in a minute.":status===503?"Admin support is temporarily unavailable.":"Delivery unconfirmed. Retry this message to check its status.");
    }finally{clearTimeout(timer);sendingRef.current=null;setSending(false);}
  }

  return <section className={"ask-grid support-room"+(full?" ask-full":"")} aria-label="Private admin support">
    <div><header className="ask-head">
      {back && <button onClick={back} aria-label="Back to AI chat"><ArrowLeft size={18}/></button>}
      <span className="ask-avatar"><Headphones size={20}/></span>
      <div className="ask-identity"><strong>Admin support</strong><small>{info?.presence||"Private"}{info?.state && info.state!=="new"?" · "+info.state:""}</small></div>
      <button aria-label="Search support" onClick={()=>{setSearch(!search);setTerm("");}}><Search size={17}/></button>
      <button aria-label="Refresh support" title="Refresh support" onClick={()=>void refresh()} disabled={loading}><RefreshCw size={17}/></button>
      {controls}
    </header>
    {search && <div className="support-search"><input autoFocus aria-label="Search messages" placeholder="Search loaded messages…" value={term} onChange={e=>setTerm(e.target.value)}/><small>{matches.length} found</small></div>}
    </div>
    <div className="ask-feed support-log" role="log" aria-label="Messages with admin" ref={feed}
      onScroll={e=>{const box=e.currentTarget;bottom.current=box.scrollHeight-box.scrollTop-box.clientHeight<60;setAtBottom(bottom.current);}}>
      {older && <button disabled={loading} className="support-earlier" onClick={()=>void refresh(messages[0]?.id)}>Earlier messages</button>}
      {!messages.length && !loading && <div className="support-intro">
        <Headphones size={26}/><strong>How can we help?</strong>
        <p>Send a message to the StudyPlanner admin. Replies appear here and in your notifications.</p>
        <small>Your display name and message go to the admin on Telegram. AI chat history stays separate. Never send passwords, OTPs or PINs.</small>
      </div>}
      {!messages.length && loading && <small>Opening conversation…</small>}
      {search && !matches.length && <p>No matches in loaded messages.</p>}
      {matches.map((m,i)=><div key={m.id}>
        {(!i || new Date(matches[i-1].createdAt).toDateString()!==new Date(m.createdAt).toDateString()) &&
          <small className="support-day">{new Date(m.createdAt).toLocaleDateString("en-IN",{day:"numeric",month:"long",year:"numeric"})}</small>}
        <div className="support-row" data-by={m.sender}>
        <div className={m.sender==="student"?"ask-user":"ask-bubble"}>
          {m.sender==="admin" && <b>StudyPlanner admin</b>}
          <p>{m.text}</p>
          {m.photo && <SupportPhoto owner={owner} id={m.id}/>}
        </div>
        <small>{stamp(m.createdAt)}{m.sender==="student" && (" · "+({sent: Number(info?.seen)>=Number(m.id)?"Seen":"Delivered",sending:"Pending",failed:"Not delivered"})[m.status])}</small>
      </div></div>)}
    </div>
    <form className="ask-compose support-compose" onSubmit={e=>{e.preventDefault();void send();}}>
      {error && <small role="alert">{error}</small>}
      {delivery && <small role="alert">{delivery}</small>}
      {available===undefined && !error && <small role="status">Opening support…</small>}
      {available===false && <small role="status">Admin support is currently unavailable.</small>}
      <aside className="support-tools">
        <select aria-label="Issue type" value={category} onChange={e=>setCategory(e.target.value)} disabled={sending}>
          {categories.map(c=><option key={c}>{c}</option>)}
        </select>
        <input hidden ref={file} type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{void attach(e.target.files?.[0]);e.target.value="";}}/>
        <button type="button" disabled={sending||preparing} onClick={()=>file.current?.click()}><ImagePlus size={16}/>{preparing?"Preparing…":"Screenshot"}</button>
        <button type="button" disabled={sending} onClick={()=>setDetails(details?"":diagnostics())}>{details?"Remove details":"+ Device & pass"}</button>
      </aside>
      {details && <small>{details}</small>}
      {image && <aside className="support-tools"><img height="52" alt="Screenshot preview" src={"data:image/jpeg;base64,"+image}/>
        <small>Shared with admin on Telegram. Hide any sensitive details.</small>
        <button type="button" disabled={sending} aria-label="Remove screenshot" onClick={()=>setImage("")}><X size={16}/></button></aside>}
      <div>
        <textarea value={text} aria-label="Message admin" rows={2} placeholder="Message the admin…" maxLength={1500}
          disabled={sending} onChange={e=>{setText(e.target.value);setDelivery("");}}
          onKeyDown={e=>{if(e.key==="Enter" && !e.shiftKey && !e.nativeEvent.isComposing){e.preventDefault();void send();}}}/>
        <button type="submit" className="ask-send" aria-label="Send to admin" disabled={sending||preparing||!available||!text.trim()||value.length>limit}><Send size={18}/></button>
      </div>
      {value.length>limit && <small role="alert">Shorten your message by {value.length-limit} characters.</small>}
      <small>{sending?"Sending…":"Private · Sent to admin on Telegram · "+value.length+" / "+limit}</small>
    </form>
  </section>;
}
