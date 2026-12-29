"use client";

import {useEffect,useState} from "react";
import {getLocalProfile,getSupabase} from "./supabase";

export type SupportMessage={id:string;sender:"student"|"admin";text:string;status:"sent"|"sending"|"failed";createdAt:string;photo?:boolean};
export type SupportPage={messages:SupportMessage[];available:boolean;hasMore:boolean;unread?:number;latest?:string;seen?:string;state?:string;presence?:string};
export const categories=["General","Payment","Test","Question","Account"];

export function issueKind(text:string){
  if(!/failed|issue|problem|error|can['’]?t|unable|not (?:active|activated|loading|open|working|start|received|updated)|still pending|deducted|कट गए|नहीं|nahi|दिक्कत/i.test(text))return "";
  if(/payment|charged|upi|paise|भुगतान|पैसे|पेमेंट|(?:my |pro |मेरा )pass|पास एक्टिव/i.test(text))return "Payment";
  if(/(?:mock|test|quiz|टेस्ट|क्विज़).{0,40}(?:load|start|open|launch|खुल|चालू|शुरू)|(?:start|open|launch|load).{0,25}(?:test|quiz|mock)/i.test(text))return "Test";
  if(/(?:my account|log ?in|sign ?in|लॉगिन)/i.test(text))return "Account";
  return "";
}

export function diagnostics(){
  const p=getLocalProfile(), ua=navigator.userAgent;
  const os=/Android/.test(ua)?"Android":/iPhone|iPad/.test(ua)?"iOS":/Windows/.test(ua)?"Windows":/Macintosh/.test(ua)?"Mac":"Other";
  const browser=/Edg/.test(ua)?"Edge":/Firefox/.test(ua)?"Firefox":/Chrome|CriOS/.test(ua)?"Chrome":/Safari/.test(ua)?"Safari":"Other";
  return [os+" · "+browser,p?.target_exam,p?.is_paid?"Active pass":"Free account"].filter(Boolean).join(" · ");
}

// Subscribe only to a student's own unread count. Full messages always require the API.
export function useSupportSignal(active=true){
  const [uid,setUid]=useState("");
  const [signal,setSignal]=useState({uid:"",unread:0,revision:0});
  useEffect(()=>{
    const sync=()=>setUid(getLocalProfile()?.id||"");
    sync();
    window.addEventListener("spProfileUpdated",sync);
    window.addEventListener("storage",sync);
    return ()=>{window.removeEventListener("spProfileUpdated",sync);window.removeEventListener("storage",sync);};
  },[]);
  useEffect(()=>{
    if(!active || !uid)return;
    const db=getSupabase();
    if(!db)return;
    let stopped=false,seq=0;
    function publish(unread:number){
      if(stopped || uid!==getLocalProfile()?.id)return;
      seq++;
      setSignal(prev=>({uid,unread,revision:prev.revision+1}));
    }
    async function sync(){
      if(document.hidden || !db)return;
      const v=seq;
      const {data,error}=await db.from("support_signals").select("unread").eq("user_id",uid).maybeSingle();
      if(!error && seq===v)publish(data?.unread||0);
    }
    const channel=db.channel("help-"+uid+"-"+crypto.randomUUID())
      .on("postgres_changes",{event:"*",schema:"public",table:"support_signals",filter:"user_id=eq."+uid},
        e=>{if("unread" in e.new)publish(Number(e.new.unread));})
      .subscribe(s=>{if(s==="SUBSCRIBED")void sync();});
    void sync();
    const timer=setInterval(sync,90000);
    document.addEventListener("visibilitychange",sync);
    return ()=>{stopped=true;clearInterval(timer);document.removeEventListener("visibilitychange",sync);void db.removeChannel(channel);};
  },[uid,active]);
  return uid && signal.uid===uid?signal:{unread:0,revision:0};
}

export async function preparePhoto(file:File){
  if(!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size>5*1024*1024)throw Error();
  const bitmap=await createImageBitmap(file);
  try{
    const scale=Math.min(1,1800/Math.max(bitmap.width,bitmap.height));
    const canvas=document.createElement("canvas");
    canvas.width=Math.round(bitmap.width*scale);
    canvas.height=Math.round(bitmap.height*scale);
    const ctx=canvas.getContext("2d");
    if(!ctx || !canvas.width || !canvas.height)throw Error();
    ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    const photo=canvas.toDataURL("image/jpeg",0.81).split(",")[1];
    if(!photo || photo.length>2000000)throw Error();
    return photo;
  }finally{bitmap.close();}
}
