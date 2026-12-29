"use client";

import {useEffect,useState} from "react";
import {apiFetch} from "@/lib/api";

export function SupportPhoto({id,owner}:{id:string;owner?:string}){
  const [url,setUrl]=useState("");
  const [state,setState]=useState("View screenshot");
  useEffect(()=>()=>{if(url)URL.revokeObjectURL(url);},[url]);
  async function load(){
    setState("Opening…");
    try{
      const res=await apiFetch((owner?"/notifications":"/admin/telegram")+"/support/photo/"+id,
        {headers:owner?{"X-Support-Account":owner}:{}});
      if(!res.ok || !res.headers.get("content-type")?.startsWith("image/jpeg"))throw Error();
      setUrl(URL.createObjectURL(await res.blob()));
      setState("View screenshot");
    }catch{setState("Retry screenshot");}
  }
  return url?<button type="button" aria-label="Close screenshot" onClick={()=>setUrl("")}>
    <img alt="Attached screenshot" src={url} style={{display:"block",maxWidth:"100%",maxHeight:"58vh",borderRadius:10}}/>
  </button>:<button type="button" disabled={state==="Opening…"} onClick={()=>void load()}>▧ {state}</button>;
}
