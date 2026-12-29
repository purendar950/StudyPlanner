"use client";

import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import dynamic from "next/dynamic";
import {getLocalProfile} from "@/lib/supabase";
const Room=dynamic(()=>import("@/app/builder/AdminSupport").then(m=>m.AdminSupport),{ssr:false});

export function ContactSupport({draft,label="Contact admin",className="sp-btn"}:{draft:string;label?:string;className?:string}){
  const [owner,setOwner]=useState("");
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    if(!owner)return;
    dialog.current?.showModal();
    const check=()=>{if(getLocalProfile()?.id!==owner)setOwner("");};
    window.addEventListener("spProfileUpdated",check);
    window.addEventListener("storage",check);
    return ()=>{window.removeEventListener("spProfileUpdated",check);window.removeEventListener("storage",check);};
  },[owner]);
  return <>
    <button type="button" className={className} onClick={()=>setOwner(getLocalProfile()?.id||"guest")}>{label}</button>
    {owner && createPortal(<dialog ref={dialog} onClose={()=>setOwner("")} aria-label="Contact support"
      style={{padding:0,color:"var(--text)",background:"var(--surface)",width:"min(540px,95vw)",height:"min(700px,86dvh)",borderRadius:18,border:"1px solid var(--border)",margin:"auto"}}>
      {owner==="guest"?<p>Sign in to use support. <button onClick={()=>setOwner("")}>Close</button></p>:
       <Room visible owner={owner} initial={draft} controls={<button onClick={()=>dialog.current?.close()} aria-label="Close support">✕</button>}/>}
    </dialog>,document.body)}
  </>;
}
