import { useEffect, useState } from "react";
import { ArrowLeft, ChartNoAxesColumn, ClipboardList, Target, RotateCcw, Play } from "lucide-react";
import { apiJson } from "@/lib/api";
import { getLocalProfile } from "@/lib/supabase";
import type { useCoach } from "./coach";

const tabs = [
  ["mission","Today's mission",Target],["errors","Mistakes",RotateCcw],
  ["trends","Exam trends",ChartNoAxesColumn],["mock","Mock analysis",ClipboardList],
] as const;
export type View = typeof tabs[number][0];
const exams: Record<string,string> = {
  cgl:"SSC CGL",chsl:"SSC CHSL",mts:"SSC MTS",cpo:"SSC CPO",gd:"SSC GD",steno:"SSC Steno",
  "selection-post":"SSC Selection Post",je:"SSC JE","delhi-police":"Delhi Police","dp-head-constable":"DP Head Constable",
  ntpcg:"RRB NTPC Graduate","ntpc-ug":"RRB NTPC UG","group-d":"RRB Group D",alp:"RRB ALP","rrb-je":"RRB JE",
  "rrb-technician-gr1":"RRB Technician Gr-I","rrb-technician-gr3":"RRB Technician Gr-III",
  "rrb-section-controller":"RRB Section Controller","upp-cop":"UP Police Computer Operator",
};
export function examFrom(text:string){
  const s=text.toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
  return Object.keys(exams).sort((a,b)=>exams[b].length-exams[a].length).find(k=>
    (" "+s+" ").includes(" "+exams[k].toLowerCase().replace(/[^a-z0-9]+/g," ")+" ") || k.replaceAll("-"," ")===s)
    || (/ntpc.*(?:ug|undergraduate)/.test(s)?"ntpc-ug":/ntpc/.test(s)?"ntpcg":/group d/.test(s)?"group-d":
    /rrb je/.test(s)?"rrb-je":s.match(/\b(cgl|chsl|mts|cpo|gd|steno|alp)\b/)?.[1]);
}
export type Goal={topic:string;count:number;exam?:string;year?:string;library?:"mistakes"};
type Area={name:string;accuracy:number|null;right:number;wrong:number;skipped:number;missedTests:number};
export type TestReport={title:string;date:string;number:number;right:number;wrong:number;accuracy:number|null;
  elapsed:number;timed:number;avg:number|null;slow:number;sections:Area[];topics:Area[]};
type Insights={tests:TestReport[];tagged:number;mistakes:Area[];affected:number};
type Trends={years:string[];total:number;tagged:number;topics:{name:string;count:number;years:Record<string,number>}[]};
type Props={
  owner:string; initial:View; initialYear:string; exam:string; setExam:(s:string)=>void; minutes:number; setMinutes:(n:number)=>void;
  coach:ReturnType<typeof useCoach>; close:()=>void; review:(topic:string)=>void; practise:(g:Goal)=>void;
  analyse:(t:TestReport)=>void; aiLabel:string; done:string[]; toggle:(id:string)=>void;
};
const percent=(v:number|null)=>v==null?"—":v+"%";
function when(date:string){
  return date && Number.isFinite(Date.parse(date))?new Date(date).toLocaleString("en-IN",{timeZone:"Asia/Kolkata",day:"numeric",month:"short",hour:"numeric",minute:"2-digit"}):"";
}

export function StudyDesk({initial,initialYear,owner,close,exam,setExam,minutes,setMinutes,coach,review,practise,analyse,aiLabel,done,toggle}:Props){
  const [tab,setTab]=useState(initial);
  const [year,setYear]=useState(initialYear);
  const [attempt,setAttempt]=useState(0);
  const [retry,setRetry]=useState(0);
  const [result,setResult]=useState<{path:string;data?:Insights|Trends;error?:string}>();
  const trend=tab==="trends";
  const path=trend?"/builder/chat/trends?exam="+encodeURIComponent(exam)+"&year="+year:"/builder/chat/insights";
  useEffect(()=>{
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),30000);
    let active=true;
    setResult(undefined);
    apiJson<Insights|Trends>(path,{signal:controller.signal}).then(data=>{
      if(!active || owner!==getLocalProfile()?.id)return;
      if(!data || !(trend?"years" in data:"tests" in data))throw Error("Study data is unavailable.");
      setResult({path,data});
    }).catch(err=>{
      if(active)setResult({path,error:controller.signal.aborted?"Loading took too long. Try again.":err.message||"Could not load study data."});
    }).finally(()=>clearTimeout(timer));
    return ()=>{active=false;clearTimeout(timer);controller.abort();};
  },[path,owner,retry,trend]);
  const current=result?.path===path?result:undefined;
  const info=current?.data && "tests" in current.data?current.data:undefined;
  const stats=current?.data && "years" in current.data?current.data:undefined;
  const test=info?.tests[attempt] || info?.tests[0];
  const weak=info?.mistakes.find(t=>t.right+t.wrong>=3);
  const cards:{title:string;reason:string;goal:Goal}[]=[];
  function add(topic:string,reason:string,goal:Partial<Goal>={}){
    if(cards.some(c=>c.goal.topic.toLowerCase()===topic.toLowerCase()))return;
    cards.push({title:topic||exams[exam],reason,goal:{topic,count:5,...goal}});
  }
  for(const item of coach.due.slice(0,1))add(item.name,"Due for revision today");
  if(weak)add(weak.name,weak.wrong+" wrong across "+weak.missedTests+(weak.missedTests===1?" test":" tests"));
  if(info?.mistakes.length)cards.push({title:"Mistake review",reason:"Retry unresolved questions",goal:{topic:"",count:5,library:"mistakes"}});
  cards.push({title:exams[exam],reason:"Mixed practice for your target exam",goal:{exam,topic:"",count:5}});
  const tasks=cards.slice(0,minutes/15).map((c,i,a)=>{
    const duration=Math.floor(minutes/a.length)+(i<minutes%a.length?1:0);
    const goal={...c.goal,count:Math.min(20,Math.max(5,Math.floor(duration*2/3)))};
    return {...c,goal,duration,id:JSON.stringify([coach.day,goal])};
  });
  const completed=tasks.filter(t=>done.includes(t.id)).length;
  const practiseTopic=(topic:string)=><button onClick={()=>practise({topic,count:5})}>Practise 5</button>;
  return <section className="ask-feed coach-panel study-desk" aria-label="Study insights">
    <button onClick={close}><ArrowLeft size={16}/>Back to chat</button>
    <div className="desk-tabs">{tabs.map(([id,title,Icon])=>
      <button key={id} aria-pressed={tab===id} onClick={()=>{setAttempt(0);setTab(id);}}><Icon size={15}/>{title}</button>)}</div>
    {(trend||tab==="mission") && <div className="desk-select">
      <select aria-label="Target exam" value={exam} onChange={e=>{setYear("");setExam(e.target.value);}}>
        {Object.entries(exams).map(([id,name])=><option key={id} value={id}>{name}</option>)}
      </select>
      {trend?<select aria-label="Exam year" value={year} onChange={e=>setYear(e.target.value)}>
        <option value="">All years</option>{Array.from(new Set([...(stats?.years||[]),...(year?[year]:[])])).map(y=><option key={y}>{y}</option>)}
      </select>:<select aria-label="Study time" value={minutes} onChange={e=>setMinutes(+e.target.value)}>
        {[15,30,45,60].map(m=><option key={m} value={m}>{m} min</option>)}
      </select>}
    </div>}
    {!current && <p role="status">{trend?"Counting indexed questions…":"Checking completed tests…"}</p>}
    {current?.error && <div role="alert">{current.error} <button onClick={()=>setRetry(x=>x+1)}>Retry</button></div>}
    {tab==="mission" && info && <>
      <div className="desk-hero"><b>{completed===tasks.length?"Mission complete":"Today's mission"}</b>
        <small>{completed} of {tasks.length} done · {minutes} minutes including review</small>
        <progress max={tasks.length} value={completed}/>
      </div>
      {tasks.map(({title,reason,goal,duration,id})=><div className="desk-card" key={id}>
        <label><input type="checkbox" checked={done.includes(id)} onChange={()=>toggle(id)}/>{title}</label>
        <small>{reason} · {duration} min</small>
        <button className="ask-start" onClick={()=>practise(goal)}><Play size={14}/>Preview up to {goal.count} questions</button>
      </div>)}
      <small>Check off completed tasks here for this session. Your exam choice applies to mixed practice. Personal review uses all your exams.</small>
    </>}
    {info && tab!=="mission" && !info.tests.length && <p>No completed tests yet. <button onClick={()=>setTab("mission")}>Start today's mission</button></p>}
    {tab==="errors" && info && !!info.tests.length && <>
      <div className="desk-hero"><b>{info.affected} topics with mistakes</b>
        <small>Topics recorded in {info.tagged} of your last {info.tests.length} completed tests. Includes mistakes you may have resolved.</small></div>
      {!info.mistakes.length && <p>{info.tagged?"No mistakes found in the recorded topics.":"No topic tags were saved for these tests. Try the full mistake log."}</p>}
      {info.mistakes.map(t=><div className="desk-card" key={t.name}>
        <b>{t.name} · {percent(t.accuracy)}</b>
        <small>{t.wrong} wrong · {t.right} correct · missed in {t.missedTests} {t.missedTests===1?"test":"tests"}</small>
        <p>{t.missedTests>1?"Repeated across tests. Review one error, then try a new example.":t.right+t.wrong<3?"Small sample. Try a few more questions.":"Check the solution and retry without hints."}</p>
        <div><button onClick={()=>review(t.name)}>Review open mistake</button>{practiseTopic(t.name)}</div>
      </div>)}
      <a href="/mistakes">Open full mistake log</a>
    </>}
    {stats && <>
      <div className="desk-hero"><b>{stats.total.toLocaleString("en-IN")} indexed questions</b>
        <small>{stats.tagged} with topic tags · {year||"All dated years"} · available to your account</small>
      </div>
      {!stats.topics.length && <p>No dated, tagged questions here. Try a different exam or year.</p>}
      {stats.topics.map(t=><div key={t.name} className="desk-card">
        <b>{t.name} · {t.count}</b><progress value={t.count} max={stats.total}/>
        <small>{Object.entries(t.years).reverse().map(([y,n])=>y+" · "+n).join("   /   ")}</small>
        <button onClick={()=>practise({topic:t.name,exam,year,count:10})}>Practise this topic</button>
      </div>)}
      <small>Top 12 topics in indexed papers and banks. Each question ID counts once per topic per year. Coverage varies by year. Practice searches may also match wording.</small>
    </>}
    {tab==="mock" && test && info && <>
      <select aria-label="Completed test" value={info.tests[attempt]?attempt:0} onChange={e=>setAttempt(+e.target.value)}>
        {info.tests.map((t,i)=><option key={i} value={i}>{i+1}. {t.title} · {when(t.date)}</option>)}
      </select>
      <div className="desk-hero"><b>{percent(test.accuracy)} accuracy · {test.right} correct · {test.wrong} wrong</b>
        <small>{test.elapsed?Math.floor(test.elapsed/60)+"m "+test.elapsed%60+"s total":"Duration unavailable"} · {test.avg==null?"No answer timings":test.avg+"s average on "+test.timed+" timed answers"}</small>
        {!!test.slow && <small>{test.slow} answers took at least 45s. Try marking long questions for a second pass.</small>}
      </div>
      {test.sections.map(s=><div key={s.name}><b>{s.name} · {percent(s.accuracy)}</b>
        <small>{s.right} correct · {s.wrong} wrong · {s.skipped} skipped</small></div>)}
      {test.topics.filter(t=>t.wrong).slice(0,3).map(t=><div key={t.name} className="desk-card">
        <b>{t.name} · {t.wrong} wrong</b>{practiseTopic(t.name)}</div>)}
      <button className="ask-start" disabled={!test.right && !test.wrong} onClick={()=>analyse(test)}>Get AI feedback</button>
      <small>Sends accuracy, timing summary and up to three topic and section summaries to {aiLabel}. Your answers and private notes stay out.</small>
    </>}
  </section>;
}
