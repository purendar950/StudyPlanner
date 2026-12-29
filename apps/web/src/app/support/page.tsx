"use client";

import { useEffect, useState } from "react";
import { getLocalProfile } from "@/lib/supabase";
import { AdminSupport } from "../builder/AdminSupport";
import "../builder/chat.css";

export default function SupportPage(){
  const [owner,setOwner]=useState("");
  useEffect(()=>{
    const update=()=>setOwner(getLocalProfile()?.id||"");
    update();
    window.addEventListener("spProfileUpdated",update);
    window.addEventListener("storage",update);
    return ()=>{
      window.removeEventListener("spProfileUpdated",update);
      window.removeEventListener("storage",update);
    };
  },[]);
  return <div className="support-page">{owner?<AdminSupport key={owner} owner={owner} visible/>:<p>Sign in to view your support messages.</p>}</div>;
}
