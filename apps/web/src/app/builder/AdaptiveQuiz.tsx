import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { apiJson } from "@/lib/api";
import { getLocalProfile } from "@/lib/supabase";
import type { LangText } from "@/lib/types";
import { MathText, pickLang, pickImg } from "@/components/MathText";
import { type PracticeItem, type useCoach, nextItem, topicName } from "./coach";

type Props = {
  owner:string; id:string; topic:string; reviewTopic?:string; items:PracticeItem[]; hindi:boolean;
  coach:ReturnType<typeof useCoach>; close:()=>void; blocked:(message:string)=>void;
};
type Solution={answer:string;solution_text:LangText;solution_image?:string};
const letters="ABCDE";
function Diagram({url}:{url:string}){
  return /^(https:\/\/|\/(?!\/))/.test(url)?<img loading="lazy" referrerPolicy="no-referrer" alt="Question diagram" src={url}/>:null;
}

export function AdaptiveQuiz({owner,id,topic,reviewTopic,items,hindi,coach,close,blocked}:Props){
  const [remaining,setRemaining]=useState(items);
  const [item,setItem]=useState(()=>nextItem(items,coach.topics));
  const [result,setResult]=useState<{choice:string; solution:Solution}>();
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  const [score,setScore]=useState(0);
  const [skipped,setSkipped]=useState(0);
  const [reason,setReason]=useState("Your answers guide the next question.");
  const task=useRef<AbortController|null>(null);
  const feed=useRef<HTMLDivElement>(null);
  const feedback=useRef<HTMLDivElement>(null);
  const lang=hindi?"hi":"en";
  useEffect(()=>()=>task.current?.abort(),[]);
  useEffect(()=>{if(feed.current)feed.current.scrollTop=0;},[item]);
  useEffect(()=>{if(result)feedback.current?.scrollIntoView?.({block:"nearest"});},[result]);
  const title=reviewTopic || topicName(item,topic);
  const right=!!result && result.choice===result.solution.answer;
  const done=items.length-remaining.length;
  async function check(choice:string){
    if(task.current || result || getLocalProfile()?.id!==owner)return;
    const ctrl=new AbortController();
    task.current=ctrl;setPending(true);setError("");
    try {
      const solution=await apiJson<Solution>("/builder/chat/practice/"+encodeURIComponent(id)+"/check",{
        method:"POST",signal:ctrl.signal,body:JSON.stringify({lid:item.id,quid:item.quid,runMode:"practice_notimer"})
      });
      if(ctrl.signal.aborted || getLocalProfile()?.id!==owner)return;
      if(!/^[1-5]$/.test(solution.answer))throw Error("The answer key is unavailable for this question.");
      const correct=choice===solution.answer;
      setResult({choice,solution});
      setRemaining(rows=>rows.filter(q=>q.id!==item.id));
      if(correct)setScore(n=>n+1);
      coach.remember(title,correct);
    }catch(e){
      if(ctrl.signal.aborted)return;
      const message=e instanceof Error?e.message:"Unable to check. Please try again.";
      if([401,402,403,404].includes((e as {status?:number}).status||0))blocked(message);
      else setError(message);
    }finally{task.current=null;setPending(false);}
  }
  function advance(){
    if(!remaining.length)return close();
    const next=nextItem(remaining,coach.topics,item,right);
    const same=!!reviewTopic || topicName(next,topic)===title;
    setReason(!right && same?"Another try on the same topic.":right && !same?"Switching topics to test recall.":
      next.level && item.level && next.level!==item.level?"Difficulty adjusted using peer results.":"Continuing with available practice questions.");
    setItem(next);setResult(undefined);setError("");
  }
  return <section ref={feed} className="ask-feed coach-panel coach-practice" aria-label="Adaptive practice">
    <button onClick={close}><ArrowLeft size={16}/>End practice</button>
    <div className="ask-quiz-line"><b>Question {Math.min(items.length,done+(result?0:1))} of {items.length}</b>
      <small>{score} correct · {done-skipped} answered{skipped?" · "+skipped+" skipped":""}</small></div>
    <progress value={done} max={items.length}/>
    <small>{title} · {item.level?["","Easy","Medium","Hard"][item.level]+" by peer accuracy":"Unrated"}</small>
    <small>{reason}</small>
    <MathText html={pickLang(item.question,lang)}/>
    <Diagram url={pickImg(item.question_image,lang)}/>
    {([1,2,3,4,5] as const).map(i=>{
      const text=pickLang(item[("option_"+i) as keyof PracticeItem] as LangText,lang);
      const img=pickImg(item[("option_image_"+i) as keyof PracticeItem] as string,lang);
      if(!text && !img)return null;
      return <button key={i} className="coach-option" disabled={!!result || pending}
        data-state={result?.solution.answer===String(i)?"correct":result?.choice===String(i)?"wrong":""}
        onClick={()=>void check(String(i))}>
        <b>{letters[i-1]}</b><span><MathText html={text}/><Diagram url={img}/></span></button>;
    })}
    {pending && <p role="status">Checking your answer…</p>}
    {error && <div role="alert">{error} <button onClick={()=>{
      const rest=remaining.filter(q=>q.id!==item.id);
      if(!rest.length)return close();
      setSkipped(n=>n+1);setRemaining(rest);setItem(nextItem(rest,coach.topics));setError("");setReason("Skipped without scoring.");
    }}>Skip this question</button></div>}
    {result && <div ref={feedback} className="coach-feedback" aria-live="polite">
      <b>{right?"Correct":"You chose "+letters[Number(result.choice)-1]+". Correct answer · "+letters[Number(result.solution.answer)-1]}</b>
      <MathText html={pickLang(result.solution.solution_text,lang)}/>
      <Diagram url={pickImg(result.solution.solution_image,lang)}/>
      {!remaining.length && <p>Practice complete · {score}/{items.length-skipped} correct</p>}
      <button className="ask-start" onClick={advance}>{remaining.length?"Next question":"Back to chat"} <ArrowRight size={15}/></button>
    </div>}
    <small>{coach.failed?"Memory unavailable.":coach.enabled?"Topic scores stay on this device.":"Coach memory paused."} This practice is unranked.</small>
  </section>;
}
