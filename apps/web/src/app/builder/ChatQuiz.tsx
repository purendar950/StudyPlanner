import { Play, X } from "lucide-react";
import type { TestInterfaceMode, TestRunMode } from "@/lib/types";

export type Draft = {
  topic: string; subject?: string; count: number; exam: string; year: string; minutes: number;
  skip: boolean; run: TestRunMode;
};
export type Preview = {
  kind: "quiz"; draft: Draft; available: number; questions: { text: string; source: string }[];
  manifest: { meta: { title: string } } | null; correct: number; penalty: number; seconds: number;
  coverage: { papers: number; catalog: number };
};
const examName = (id: string) => ({ntpcg:"NTPC Graduate","ntpc-ug":"NTPC UG",railway:"Railway"} as Record<string,string>)[id] || id.toUpperCase();

export function quizReply(result: Preview) {
  const n = result.questions.length;
  const d = result.draft;
  const scope = [examName(d.exam),d.year,d.subject!=="ALL" && d.subject,d.topic,d.skip && "excluding attempted questions"].filter(Boolean).join(" · ");
  if (!n) return "No matches for "+scope+". Try changing the topic, exam or year.";
  return (n < d.count ? "I found only "+n+" of "+d.count+" requested questions." : "Your "+n+"-question quiz is ready.")+" "+scope+".";
}

type Props = {
  quiz: Preview; busy: boolean; iface: TestInterfaceMode; setIface: (v: TestInterfaceMode) => void;
  run: TestRunMode; setRun: (v: TestRunMode) => void;
  start: () => void; remove: () => void; edit: (v: string) => void;
};

export function ChatQuiz({quiz, busy, iface, setIface, run, setRun, start, remove, edit}: Props) {
  const n = quiz.questions.length;
  return <div className="ask-quiz" role="group" aria-label="Quiz preview">
    <div className="ask-quiz-line">
      <small>{quiz.available.toLocaleString("en-IN")} matches</small>
      <button disabled={busy} aria-label="Clear quiz" onClick={remove}><X size={15}/></button>
    </div>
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
        <ol>{quiz.questions.map((q,i)=><li key={i}>{q.text || "Diagram question"}<small>{q.source}</small></li>)}</ol>
        <small>{quiz.coverage.papers.toLocaleString("en-IN")} of {quiz.coverage.catalog.toLocaleString("en-IN")} exam papers indexed, plus topic banks.</small>
      </details>
      <button disabled={busy || !quiz.manifest} className="ask-start" onClick={start}><Play size={15}/>Start {n} {n===1?"question":"questions"}</button>
    </>}
    <div className="ask-suggestions">
      {[...(n && quiz.draft.count !== 5 ? ["Make it 5"] : []), ...(n && quiz.draft.minutes !== 8 ? ["8 minutes"] : []),
        quiz.draft.skip?"Include attempted":"Skip attempted", ...(quiz.draft.year ? ["All years"] : [])].map(s=>
          <button type="button" key={s} disabled={busy} onClick={()=>edit(s)}>{s}</button>)}
    </div>
  </div>;
}
