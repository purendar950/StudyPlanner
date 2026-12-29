import { useState } from "react";
import { ArrowLeft, CalendarDays, X } from "lucide-react";
import { dayLabel, type useCoach } from "./coach";

type Props={coach:ReturnType<typeof useCoach>; close:()=>void; practice:(name:string)=>void;};
export function CoachPanel({coach,close,practice}:Props){
  const [topic,setTopic]=useState("");
  const [confirm,setConfirm]=useState(false);
  const [all,setAll]=useState(!coach.due.length);
  const list=all?coach.topics:coach.due;
  return <section className="ask-feed coach-panel" aria-label="Study coach">
    <button onClick={close}><ArrowLeft size={16}/>Back to chat</button>
    <h3><CalendarDays size={19}/> Smart revision</h3>
    <small>Review after 1, 3, 7, 15 and 30 days. A mistake brings the topic back tomorrow. Dates use IST.</small>
    {coach.failed && <p role="alert">Browser storage unavailable. Changes may be lost.</p>}
    {coach.enabled && <>
      <form onSubmit={e=>{e.preventDefault();coach.remember(topic);setAll(true);setTopic("");}}>
        <input aria-label="Revision topic" maxLength={80} placeholder="Add a topic, e.g. discount" value={topic} onChange={e=>setTopic(e.target.value)}/>
        <button disabled={!topic.trim()}>Add topic</button>
      </form>
      <div className="ask-suggestions">
        <button aria-pressed={!all} onClick={()=>setAll(false)}>Due now · {coach.due.length}</button>
        <button aria-pressed={all} onClick={()=>setAll(true)}>All topics · {coach.topics.length}</button>
      </div>
      {list.length===0 && <p>{all?"Add a topic or start adaptive practice from a quiz preview.":"You’re caught up for today."}</p>}
      {list.map(t=><div key={t.name} className="coach-topic">
        <div><b>{t.name}</b>
          <small>{t.total?t.right+"/"+t.total+" correct":"New topic"} · {t.due<=coach.day?"Due now":"Next "+dayLabel(t.due)}</small>
        </div>
        <button onClick={()=>practice(t.name)}>Practice</button>
        <button aria-label={"Forget "+t.name} onClick={()=>coach.remove(t.name)}><X size={15}/></button>
      </div>)}
    </>}
    <h3>Coach memory</h3>
    <label><input type="checkbox" checked={coach.enabled} onChange={e=>coach.enable(e.target.checked)}/> Remember adaptive practice on this device</label>
    <small>Up to 80 topics, scores and review dates for this account. Turning this off pauses tracking and hides previous topics.</small>
    {coach.enabled && <label><input type="checkbox" checked={coach.share} onChange={e=>coach.shareWithTeacher(e.target.checked)}/> Share up to 3 topic scores with my AI for revision advice</label>}
    {confirm?<div className="ask-suggestions">
      <button onClick={()=>{coach.clear();setConfirm(false);}}>Delete all topic scores and dates</button>
      <button onClick={()=>setConfirm(false)}>Cancel</button>
    </div>:<button onClick={()=>setConfirm(true)}>Clear coach memory</button>}
  </section>;
}
