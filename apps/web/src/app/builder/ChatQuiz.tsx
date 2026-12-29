import { MathText } from "@/components/MathText";
import { Play, X } from "lucide-react";
import type { TestInterfaceMode, TestRunMode } from "@/lib/types";

export type Draft = {
  topic: string; subject?: string; count: number; exam: string; year: string; minutes: number;
  exams?:string[]; years?:string[]; tier?:string; difficulty?:string; unique?:boolean; repeated?:boolean;
  diagram?:boolean; library?:string; anchor?:string; skip: boolean; run: TestRunMode;
};
export type Preview = {
  kind: "quiz"; draft: Draft; available: number; questions: { text: string; source: string; image?:string; repeatCount?:number; diagram?:boolean }[];
  dailySample?:boolean; scanMode?:"pattern"|"similar"; concepts?:string[]; matchedTopic?:string; level?:string; unrated?:number;
  manifest: { meta: { title: string } } | null; correct: number; penalty: number; seconds: number;
  coverage: { papers: number; catalog: number };
};
const examName = (id: string) => ({ntpcg:"NTPC Graduate","ntpc-ug":"NTPC UG",railway:"Railway"} as Record<string,string>)[id] || id.toUpperCase();

export function quizReply(result: Preview) {
  const n = result.questions.length;
  const d = result.draft;
  if(result.scanMode){
    const match=result.scanMode==="pattern"?"same wording pattern":"related keywords";
    return n?n+" indexed questions with the "+match+". Check the preview before starting.":"No match for the "+match+". Check the text or try related keywords.";
  }
  const scope = [[d.exam,...d.exams||[]].filter(Boolean).map(examName).join(" + "),[d.year,...d.years||[]].filter(Boolean).join(", "),
    d.tier && "Tier "+d.tier,d.library,d.anchor && "Similar pattern",d.unique && "Unique patterns",d.repeated && "Most repeated",
    d.diagram && "Diagrams",result.level && result.level!=="all" && result.level,d.subject!=="ALL" && d.subject,result.matchedTopic || d.topic,d.skip && "excluding attempted questions"].filter(Boolean).join(" · ");
  if (!n) return "No matches for "+scope+"."+(d.library?" Check your saved questions or completed attempts.":d.anchor?" Try a topic quiz instead.":" Try changing the topic, exam or year.");
  return (n < d.count ? "I found only "+n+" of "+d.count+" requested questions." : "Your "+n+"-question quiz is ready.")+" "+scope+".";
}

type Props = {
  quiz: Preview; busy: boolean; iface: TestInterfaceMode; setIface: (v: TestInterfaceMode) => void;
  run: TestRunMode; setRun: (v: TestRunMode) => void;
  reviewing:boolean; tracking:boolean; practice:()=>void; adjustScan:()=>void; save:()=>void; saved:boolean; expand:()=>void; start: () => void; remove: () => void; edit: (v: string) => void;
};

export function ChatQuiz({reviewing,tracking,practice,adjustScan,save,saved,expand,quiz, busy, iface, setIface, run, setRun, start, remove, edit}: Props) {
  const n = quiz.questions.length;
  return <div className="ask-quiz" role="group" aria-label="Quiz preview">
    <div className="ask-quiz-line">
      <small>{quiz.available.toLocaleString("en-IN")} matches{quiz.dailySample?" in today’s sample":""}</small>
      <button disabled={busy} aria-label="Clear quiz" onClick={remove}><X size={15}/></button>
    </div>
    {!!quiz.concepts?.length && <small>Related terms · {quiz.concepts.join(" · ")}</small>}
    {!!quiz.unrated && <small>Peer ratings checked for up to 160 papers. {quiz.level==="all"?"No rated match at your level. Showing mixed practice.":"Unrated questions excluded."}</small>}
    {n>0 && <>
      <div className="ask-quiz-line">
        <b>{run==="practice_notimer"?"No timer":(quiz.seconds/60)+" min"} · +{quiz.correct} / −{quiz.penalty}</b>
        <small>{iface==="tcs"?"TCS iON":"EDIQUITY"}</small>
      </div>
      <details>
        <summary>Preview questions &amp; settings</summary>
        <div className="ask-fields">
          <select aria-label="Quiz mode" value={run} disabled={busy} onChange={e=>setRun(e.target.value as TestRunMode)}>
            <option value="practice_notimer">Untimed practice</option><option value="practice">Timed practice</option><option value="cbt">Strict CBT</option>
          </select>
          <select aria-label="Quiz interface" value={iface} disabled={busy} onChange={e=>setIface(e.target.value as TestInterfaceMode)}>
            <option value="tcs">TCS iON</option><option value="ediquity">EDIQUITY</option>
          </select>
        </div>
        <ol>{quiz.questions.map((q,i)=><li key={i}><MathText html={q.text || "Diagram question"}/>
          {q.image && /^(https:\/\/|\/(?!\/))/.test(q.image) && <img loading="lazy" referrerPolicy="no-referrer" src={q.image} alt={"Diagram for question "+(i+1)} style={{maxWidth:"100%",maxHeight:240}}/>}
          <small>{q.source}{q.diagram && " · Diagram in test"}{(q.repeatCount||0)>1 && " · ×"+q.repeatCount}</small></li>)}</ol>
        <small>{quiz.coverage.papers.toLocaleString("en-IN")} of {quiz.coverage.catalog.toLocaleString("en-IN")} exam papers indexed, plus topic banks.</small>
      </details>
      <button disabled={busy || !quiz.manifest} className="ask-start" onClick={start}><Play size={15}/>Start {n} {n===1?"question":"questions"}</button>
    </>}
    {n>0 && <small>Adaptive practice saves the quiz and checks one answer at a time. {tracking?"Topic scores and review dates stay on this device.":"Coach memory is paused."}</small>}
    <div className="ask-suggestions">
      {n>0 && <button disabled={busy || !quiz.manifest} onClick={practice}>{saved?"Adaptive practice":"Save & practise adaptively"}</button>}
      {quiz.scanMode && <button disabled={busy} onClick={adjustScan}>Edit scanned question</button>}
      {n>0 && <button disabled={busy || saved || !quiz.manifest} onClick={save}>{saved?"Quiz saved":"Save quiz"}</button>}
      {!reviewing && !quiz.scanMode && quiz.draft.topic && !quiz.draft.anchor && !quiz.draft.library && !quiz.concepts?.length && <button disabled={busy} onClick={expand}>Find related by meaning</button>}
      {quiz.level && quiz.level!=="all" && <button disabled={busy} onClick={()=>edit("All levels")}>All levels</button>}
      {!reviewing && !quiz.scanMode && [...(n && quiz.draft.count !== 5 ? ["Make it 5"] : []), ...(n && quiz.draft.minutes !== 8 ? ["8 minutes"] : []),
        quiz.draft.skip?"Include attempted":"Skip attempted", ...(quiz.draft.year ? ["All years"] : [])].map(s=>
          <button type="button" key={s} disabled={busy} onClick={()=>edit(s)}>{s}</button>)}
    </div>
  </div>;
}
