import { ArrowLeft, ArrowRight, RotateCcw } from "lucide-react";
import type { PracticeRun } from "@/lib/english-review";
import type { Bank, Question } from "./topic-bank";
import { Passage, QuestionCard, type SavedProps } from "./TopicReader";

export function PracticeSession({ bank, run, update, retry, back, review, saved, toggle }: SavedProps & {
  bank: Bank; run: PracticeRun; update: (run: PracticeRun) => void;
  retry: (list: Question[]) => void; back: () => void; review: () => void;
}) {
  const questions = run.keys.map(key => bank.byKey.get(key)).filter((q): q is Question => !!q);
  const q = questions[run.at];
  const wrong = questions.filter(item => run.picks[item.key] >= 0 && run.picks[item.key] !== item.a);
  const right = questions.filter(item => run.picks[item.key] === item.a).length;
  const skipped = questions.filter(item => !(run.picks[item.key] >= 0));
  function move(at: number, pick?: number) {
    const picks = pick === undefined ? run.picks : { ...run.picks, [q.key]: pick };
    update({ ...run, picks, at });
    if (run.at !== at) document.getElementById("ep-session")?.scrollIntoView?.({ block: "start" });
  }
  return <section id="ep-session" className="ep-reader">
    <div className="ep-toolbar">
      <button className="ep-button" onClick={back}><ArrowLeft size={15}/> Practice sets</button>
      <strong>{run.title}</strong>
    </div>
    {!q ? <div className="ep-panel">
      <h2>{right} / {questions.length} correct</h2>
      <p>{wrong.length} wrong · {skipped.length} skipped</p>
      <div className="ep-row">
        {(wrong.length + skipped.length > 0) && <button className="ep-button primary" onClick={() => retry([...wrong, ...skipped])}>
          <RotateCcw size={16}/> Retry missed
        </button>}
        <button className="ep-button" onClick={review}>Topic review</button>
      </div>
    </div> : <>
      <div className="ep-run-meta"><b>Question {run.at + 1} of {questions.length}</b><span>{right} correct · {wrong.length} wrong</span></div>
      <progress className="ep-progress" value={Object.keys(run.picks).length} max={questions.length}/>
      <div className={bank.passages ? "ep-practice ep-split" : "ep-practice"}>
        <Passage question={q} jumbled={bank.id === "pj"}/>
        <div className="ep-questions">
          <QuestionCard key={q.key} q={q} number={run.at + 1} pick={run.picks[q.key] === -1 ? undefined : run.picks[q.key]}
            answer={pick => move(run.at, pick)} saved={saved} toggle={toggle}/>
          <div className="ep-between">
            <button className="ep-button" disabled={!run.at} onClick={() => move(run.at - 1)}><ArrowLeft size={16}/> Previous</button>
            <button className="ep-button primary" onClick={() => move(run.at + 1, run.picks[q.key] ?? -1)}>
              {!(run.picks[q.key] >= 0) ? (run.at === questions.length - 1 ? "Skip & finish" : "Skip")
                : run.at === questions.length - 1 ? "Finish" : "Next"} <ArrowRight size={16}/>
            </button>
          </div>
        </div>
      </div>
    </>}
  </section>;
}
