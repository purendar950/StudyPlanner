import { useEffect, useState } from "react";
import { getLocalProfile } from "@/lib/supabase";
import type { QuizQuestion } from "@/lib/types";

export type PracticeItem = Omit<QuizQuestion,"answer"|"solution_text"|"correct_score"|"negative_score"> & {
  level?:1|2|3|null; option_image_5?:string;
};
export type RecordItem = {name:string; right:number; total:number; stage:number; due:number; updated:number};
type Memory = {enabled:boolean; share:boolean; topics:RecordItem[]};
export const intervals=[1,3,7,15,30];
export const todayIST=()=>Math.floor((Date.now()+19800000)/86400000);
export const dayLabel=(day:number)=>new Date(day*86400000).toLocaleDateString("en-IN",{day:"numeric",month:"short",timeZone:"UTC"});
const empty=():Memory=>({enabled:true,share:false,topics:[]});

export function topicName(q:PracticeItem, fallback:string){
  const name=[q.topic,fallback,q.subject].find(t=>typeof t==="string" && t.trim() && t!=="Image practice");
  return (name || "Mixed practice").trim().replace(/\s+/g," ").slice(0,80);
}

function read(key:string):Memory {
  try {
    const data=JSON.parse(localStorage.getItem(key)||"null");
    if(data && Array.isArray(data.topics)){
      const topics=data.topics.filter((t:RecordItem)=>t && typeof t.name==="string" && t.name.length<=80 &&
        [t.right,t.total,t.stage,t.updated,t.due].every(n=>Number.isSafeInteger(n) && n>=0) &&
        t.right<=t.total && t.stage<intervals.length && t.due<100000).slice(0,80);
      return {enabled:data.enabled===true,share:data.share===true,topics};
    }
  } catch {}
  return empty();
}

// Advance only after a due review. Repeated correct answers in one session
// cannot fast-forward the schedule. A miss restarts the interval.
export function updateTopic(topics:RecordItem[],name:string,correct:boolean|null,day=todayIST()){
  const prev=topics.find(t=>t.name.toLowerCase()===name.toLowerCase());
  if(prev && correct===null)return topics;
  const next=prev?{...prev}:{name,right:0,total:0,stage:0,due:day+1,updated:day};
  if(correct!==null){
    next.total++;
    next.updated=day;
    if(correct){
      next.right++;
      if(next.due<=day){
        next.stage=Math.min(intervals.length-1,next.stage+1);
        next.due=day+intervals[next.stage];
      }
    }else{
      next.stage=0;next.due=day+1;
    }
  }
  return [next,...topics.filter(t=>t!==prev)].slice(0,80);
}

export function useCoach(owner:string){
  const key="sp:coach:v1:"+owner;
  const [data,setData]=useState<Memory>(empty);
  const [day,setDay]=useState(todayIST);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    function sync(){setDay(todayIST());setData(read(key));}
    sync();
    const timer=setInterval(()=>setDay(todayIST()),60000);
    window.addEventListener("storage",sync);
    window.addEventListener("spCoachChanged",sync);
    return ()=>{clearInterval(timer);window.removeEventListener("storage",sync);window.removeEventListener("spCoachChanged",sync);};
  },[key]);
  function commit(change:(current:Memory)=>Memory){
    if(!owner || getLocalProfile()?.id!==owner)return;
    const next=change(failed?data:read(key));
    setData(next);
    try{
      localStorage.setItem(key,JSON.stringify(next));setFailed(false);
      window.dispatchEvent(new Event("spCoachChanged"));
    }catch{setFailed(true);}
  }
  const topics=data.enabled?[...data.topics].sort((a,b)=>a.due-b.due || a.right/(a.total||1)-b.right/(b.total||1)):[];
  return {
    ...data,topics,failed,day,due:topics.filter(t=>t.due<=day),
    remember:(name:string,correct:boolean|null=null)=>commit(m=>m.enabled && name.trim()?
      {...m,topics:updateTopic(m.topics,name.trim().slice(0,80),correct)}:m),
    trackWeak:(names:string[])=>commit(m=>m.enabled?
      {...m,topics:names.reduce((list,name)=>updateTopic(list,name.trim().slice(0,80),null),m.topics)}:m),
    remove:(name:string)=>commit(m=>({...m,topics:m.topics.filter(t=>t.name!==name)})),
    enable:(enabled:boolean)=>commit(m=>({...m,enabled,share:enabled && m.share})),
    shareWithTeacher:(share:boolean)=>commit(m=>({...m,share})),
    clear:()=>commit(m=>({...m,topics:[],share:false})),
  };
}

export function nextItem(remaining:PracticeItem[],history:RecordItem[],last?:PracticeItem,correct?:boolean){
  const desired=last ? Math.min(3,Math.max(1,(last.level||2)+(correct?1:-1))) : 2;
  function rank(q:PracticeItem){
    const name=topicName(q,"").toLowerCase();
    const t=history.find(x=>x.name.toLowerCase()===name);
    const same=last && topicName(last,"").toLowerCase()===name;
    const affinity=same?(correct?-3:6):0;
    const difficulty=q.level?4-3*Math.abs(q.level-desired):1;
    const weakness=t?.total?2*(1-t.right/t.total):0;
    const due=t && t.due<=todayIST()?2:0;
    // Where peer data is sparse, revisit a similar stem after a miss.
    const overlap=last ? similarity(last,q)*(correct?-1:1) : 0;
    return affinity+difficulty+weakness+due+overlap;
  }
  return [...remaining].map(q=>({q,value:rank(q)})).sort((a,b)=>b.value-a.value)[0]?.q;
}

function similarity(a:PracticeItem,b:PracticeItem){
  function words(q:PracticeItem){
    const text=typeof q.question==="string"?q.question:q.question?.en || q.question?.hi || "";
    return new Set(text.toLowerCase().replace(/<[^>]*>/g," ").match(/[\p{L}\p{M}]{3,}/gu)||[]);
  }
  const left=words(a),right=words(b);
  return [...left].filter(w=>right.has(w)).length/Math.max(1,left.size,right.size);
}
