import { ArrowUpRight } from "lucide-react";
import type { Progress } from "./teacher";

type Props = { progress: Progress; busy: boolean; preparePlan: (name: string) => void };

export function StudyProgress({ progress, busy, preparePlan }: Props) {
  const { attempts, accuracy, sections, topics = [], topicAttempts, right, wrong } = progress;
  if (!attempts) return <p>I don’t see any completed tests yet. Try a short quiz, then ask me how you did.</p>;
  const first = topics[0] ?? sections[0];
  function areas(items: Progress["sections"]) {
    return items.map(s => <div key={s.name} className="ask-section">
      <div><b>{s.name} · {s.accuracy}%</b>
        <small>{s.right} correct · {s.wrong} wrong · {s.skipped} skipped{s.right+s.wrong < 3 ? " · Small sample" : ""}</small>
      </div>
      <button type="button" disabled={busy} onClick={()=>preparePlan(s.name)}>Plan revision</button>
    </div>);
  }
  return <div className="ask-progress">
    <p>Across your last {attempts} completed {attempts===1?"test":"tests"}, you had{" "}
      <strong>{accuracy===null?"no scored answers":accuracy+"% accuracy"}</strong>{accuracy!==null && <> with {right} correct and {wrong} wrong</>}.</p>
    {progress.change!=null && <p>{progress.change>0?"+":""}{progress.change} percentage points · latest {progress.recentAttempts} vs earlier {attempts-(progress.recentAttempts||0)} tests</p>}
    {!!progress.slow && <small>{progress.slow} responses took 45 seconds or more</small>}
    {first && first.wrong > 0 && first.right + first.wrong >= 3 &&
      <p>I’d start with <b>{first.name}</b>. Want a revision plan?</p>}
    {topics.length > 0 && <>
      <p>Topic accuracy{topicAttempts != null && topicAttempts < attempts ? " · available for "+topicAttempts+" of "+attempts+" tests" : ""}</p>
      {areas(topics)}
    </>}
    {sections.length > 0 && <><p>Section accuracy</p>{areas(sections)}</>}
    <a href="/mistakes">Review mistakes <ArrowUpRight size={14}/></a>
  </div>;
}
