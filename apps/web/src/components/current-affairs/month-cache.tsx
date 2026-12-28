"use client";
import {useEffect, useMemo, useState} from "react";
import type {ArchivePlan} from "./archive-plan";
import type {RawMonthData} from "./monthly-utils";

const flights = new Map<string, Promise<RawMonthData>>();
const cache = new Map<string, {data:RawMonthData; until:number}>();
function loadMonth(key:string) {
  const cached=cache.get(key);
  if (cached && cached.until>Date.now()) return Promise.resolve(cached.data);
  const active=flights.get(key);
  if (active) return active;
  const request = fetch("/current-affairs/data/"+encodeURIComponent(key), {
    signal: typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(15000) : undefined
  }).then(async r=>{
    if(!r.ok) throw new Error("Month unavailable");
    const data:RawMonthData=await r.json();
    if(!Array.isArray(data.topics)) throw new Error("Invalid month");
    cache.set(key,{data,until:Date.now()+300000});
    if(cache.size>24) cache.delete(cache.keys().next().value!);
    return data;
  }).finally(()=>flights.delete(key));
  flights.set(key,request);
  return request;
}

export function useMonths(plan:ArchivePlan, keys:string[], delay=0) {
  const [loaded,setLoaded]=useState<Record<string,RawMonthData>>(()=>Object.fromEntries(plan.seed.map(m=>[m.key,m.data])));
  const [failure,setFailure]=useState("");
  const needed=plan.calendar.filter(m=>keys.includes(m.key)&&!loaded[m.key]).map(m=>m.key).join(",");
  useEffect(()=>{
    if(!needed || failure===needed) return;
    let cancelled=false;
    const timer=setTimeout(async()=>{
      const pending=needed.split(",");
      const data:Record<string,RawMonthData>={};
      try {
        // Limit simultaneous downloads on slow phones and stop stale searches.
        while(pending.length && !cancelled) {
          await Promise.all(pending.splice(0,4).map(async key=>{data[key]=await loadMonth(key)}));
        }
        if(!cancelled) {
          setLoaded(prev=>({...prev,...data}));
          setFailure("");
        }
      } catch {
        if(!cancelled) setFailure(needed);
      }
    },delay);
    return ()=>{cancelled=true;clearTimeout(timer)};
  },[needed,delay,failure]);
  const archive=useMemo(()=>plan.calendar.flatMap(({key,iso})=>loaded[key]?[{key,iso,data:loaded[key]}]:[]),[loaded,plan]);
  return {archive, loading:!!needed, failed:!!needed && failure===needed, retry:()=>setFailure("")};
}

export function MonthStatus({failed,retry}:{failed:boolean;retry:()=>void}) {
  if(failed) return <div role="alert">Couldn’t load this edition. <button type="button" className="spca-btn" onClick={retry}>Retry</button></div>;
  return <div role="status" className="ca-month-wait">Loading current affairs…<i/><i/><i/><i/></div>;
}
