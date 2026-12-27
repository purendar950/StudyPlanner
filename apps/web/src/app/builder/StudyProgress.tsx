import { ArrowUpRight, BookOpenCheck } from "lucide-react";
import type { Progress } from "./teacher";

type Props = { progress: Progress; busy: boolean; preparePlan: (name: string) => void };

export function StudyProgress({ progress, busy, preparePlan }: Props) {
  const { attempts, accuracy, sections, right, wrong } = progress;
  if (!attempts) return <p>Finish a practice test to see your accuracy and which sections to revise. You can still ask for a lesson on any topic.</p>;
  return <div className="ask-progress">
    <div className="ask-score">
      <strong>{accuracy === null ? "No answers" : accuracy + "% accuracy"}</strong>
      <span>{right} correct · {wrong} wrong</span>
    </div>
    <small>Last {attempts} completed {attempts === 1 ? "attempt" : "attempts"} · Scored answers only</small>
    {sections.length > 0 && <>
      <h3>Sections to review</h3>
      {sections.map(s => <div className="ask-section" key={s.name}>
        <div className="pyq-between"><b>{s.name}</b><strong>{s.accuracy}%</strong></div>
        <progress aria-label={s.name+" accuracy"} value={s.accuracy} max={100}/>
        <div className="pyq-between">
          <small>{s.right} correct · {s.wrong} wrong · {s.skipped} skipped{s.right+s.wrong < 3 ? " · Small sample" : ""}</small>
          <button type="button" className="pyq-link" disabled={busy} onClick={()=>preparePlan(s.name)}>
            <BookOpenCheck size={14}/>Plan revision
          </button>
        </div>
      </div>)}
      <small>Plan revision puts only the section name into an editable prompt. You choose when to send it.</small>
    </>}
    <a href="/mistakes" className="pyq-link">Review mistakes <ArrowUpRight size={14}/></a>
  </div>;
}
