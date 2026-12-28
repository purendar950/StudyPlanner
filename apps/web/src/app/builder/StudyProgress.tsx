import { ArrowUpRight } from "lucide-react";
import type { Progress } from "./teacher";

type Props = { progress: Progress; busy: boolean; preparePlan: (name: string) => void };

export function StudyProgress({ progress, busy, preparePlan }: Props) {
  const { attempts, accuracy, sections, right, wrong } = progress;
  if (!attempts) return <p>I don’t see any completed tests yet. Try a short quiz, then ask me how you did.</p>;
  return <div className="ask-progress">
    <p>Across your last {attempts} completed {attempts===1?"test":"tests"}, you had{" "}
      <strong>{accuracy===null?"no scored answers":accuracy+"% accuracy"}</strong>{accuracy!==null && <> with {right} correct and {wrong} wrong</>}.</p>
    {sections.length > 0 && <>
      <p>{sections[0].wrong && sections[0].right + sections[0].wrong >= 3
        ? <>I’d start with <b>{sections[0].name}</b>. Want a revision plan?</>
        : "Here’s how you did by section."}</p>
      {sections.map(s => <div key={s.name} className="ask-section">
        <div><b>{s.name} · {s.accuracy}%</b>
          <small>{s.right} correct · {s.wrong} wrong · {s.skipped} skipped{s.right+s.wrong < 3 ? " · Small sample" : ""}</small>
        </div>
        <button type="button" disabled={busy} onClick={()=>preparePlan(s.name)}>Plan revision</button>
      </div>)}
    </>}
    <a href="/mistakes">Review mistakes <ArrowUpRight size={14}/></a>
  </div>;
}
