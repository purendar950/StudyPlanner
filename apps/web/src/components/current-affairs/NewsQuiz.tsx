"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { Play, X } from "lucide-react";
import { InterfacePickerModal } from "@/components/InterfacePickerModal";
import type { TestInterfaceMode, TestRunMode } from "@/lib/types";
import type { NewsScope } from "./news-quiz";
import "./news-quiz.css";

type Props = NewsScope & {
  label: string;
  initialMonth?: string;
  initialCount?: number;
  expanded?: boolean;
  selection?: string[];
  onMonths?: (months: string[]) => void;
};

const monthName = (iso:string) => new Date(iso+"-01T00:00:00Z")
  .toLocaleDateString("en-GB",{month:"short",timeZone:"UTC"});

function period(keys:string[]) {
  const years = new Set(keys.map(k=>k.slice(0,4)));
  if (years.size === 1) {
    if (keys.length === 12) return keys[0].slice(0,4);
    return keys.map(monthName).join(", ") + " " + keys[0].slice(0,4);
  }
  return keys.map(k=>monthName(k)+" "+k.slice(0,4)).join(", ");
}

export function NewsQuiz({months, label, section, articleIds, initialMonth, initialCount, expanded=false, selection, onMonths}: Props) {
  const [open,setOpen] = useState(expanded);
  const [local,setPicked] = useState<string[]>(initialMonth ? [initialMonth] : []);
  const picked = selection ?? local;
  const [size,setSize] = useState(initialCount);
  const [picker,setPicker] = useState(false);
  const [loading,setLoading] = useState(false);
  const [error,setError] = useState("");
  if (!months.length) return null;
  const active = picked.length ? months.filter(m=>picked.includes(m.month)) : months;
  const available = active.reduce((total,m)=>total+m.count,0);
  const count = size===undefined ? (available<=50 ? available : 20) : Math.min(size || available,available);
  const title = label+" · "+period(active.map(m=>m.month))+" · "+count+" Q";
  const years = Array.from(new Set(months.map(m=>m.month.slice(0,4))));
  const sizes = Array.from(new Set([10,20,50,100,size || 0])).filter(n=>n>0 && n<available).sort((a,b)=>a-b);

  function select(keys:string[]) {
    const next = keys.length === months.length ? [] : keys;
    setPicked(next);
    setError("");
    onMonths?.(next);
  }

  async function launch(opts:{iface:TestInterfaceMode; runMode:TestRunMode; mins:number}) {
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      // Keep the archive out of the floating chat bundle until a student starts.
      const {assembleNewsQuiz} = await import("./news-quiz");
      const quiz = assembleNewsQuiz({months:active,section,articleIds},title,count);
      const seconds = opts.mins && opts.runMode !== "practice_notimer" ? opts.mins*60 : quiz.meta.duration_seconds;
      quiz.meta.duration_seconds = seconds;
      try {
        sessionStorage.setItem("sp_saved_custom_quiz",JSON.stringify(quiz));
        sessionStorage.setItem("sp_test_preview",JSON.stringify({id:"saved-custom",section:"Current Affairs",
          title,qs:count,marks:count*2,mins:opts.runMode==="practice_notimer"?0:seconds/60}));
      } catch {
        throw Error("Couldn’t store this quiz. Try fewer questions or allow browser storage.");
      }
      const params = new URLSearchParams({id:"saved-custom",ak:"current-affairs",section:"Current Affairs",
        mode:"reattempt",run:opts.runMode,interface:opts.iface});
      if (opts.mins && opts.runMode!=="practice_notimer") params.set("mins",String(opts.mins));
      window.location.assign("/test?"+params);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t start this quiz. Please try again.");
      setLoading(false);
      setPicker(false);
    }
  }

  return <div className="news-quiz">
    {!open ? <button className="nq-action" type="button" onClick={()=>setOpen(true)}>
      <Play size={14}/> {months.length>1 ? "Quiz · choose months" : "Start quiz"}
    </button> : <section className="nq-panel" aria-label="Monthly quiz">
      <div className="nq-row">
        <strong>{label} quiz</strong>
        {!expanded && <button type="button" aria-label="Close quiz options" onClick={()=>setOpen(false)}><X size={16}/></button>}
      </div>
      {months.length>1 && <>
        <div className="nq-row">
          <span>Select months</span>
          <button type="button" aria-pressed={!picked.length} onClick={()=>select([])}>All months</button>
        </div>
        {years.map(year=><div key={year} className="nq-year">
          <span>{year}</span>
          <div className="nq-months" role="group" aria-label={"Quiz months "+year}>
            {months.filter(m=>m.month.startsWith(year)).map(({month,count})=>{
              const selected = picked.includes(month);
              return <button key={month} type="button" aria-pressed={selected} aria-label={monthName(month)+" "+year+" · "+count+" questions"}
                onClick={()=>select(selected ? picked.filter(k=>k!==month) : [...picked,month])}>
                {monthName(month)} <span>{count}</span>
              </button>;
            })}
          </div>
        </div>)}
      </>}
      <div className="nq-summary" aria-live="polite">
        {active.length===1 ? period([active[0].month]) : active.length+" months"} · {available} practice {available===1?"question":"questions"} from one-liners
      </div>
      <div className="nq-row nq-launch">
        <select value={count} aria-label="Number of quiz questions" onChange={e=>setSize(Number(e.target.value)===available?0:Number(e.target.value))}>
          {sizes.map(n=><option value={n} key={n}>{n} questions</option>)}
          <option value={available}>All {available}</option>
        </select>
        <button type="button" className="nq-action" disabled={loading || !count} onClick={()=>setPicker(true)}>
          <Play size={14}/>{loading?"Preparing…":"Start quiz · "+count+" Q"}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>}
    {picker && createPortal(<InterfacePickerModal open title={title} defaultMinutes={Math.ceil(count*0.6)}
      onClose={()=>{if (!loading) setPicker(false);}} onConfirm={launch} />, document.body)}
  </div>;
}
