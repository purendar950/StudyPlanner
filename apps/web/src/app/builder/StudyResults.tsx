import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen } from "lucide-react";

const names: Record<string, string> = {
  lesson: "GK lesson", fact: "GK one-liner", news: "Current Affairs",
  formula: "Formula", word: "Vocabulary", course: "Lecture",
  note: "My notes", transcript: "Transcript",
};

export type StudyPage = {
  items: { kind: string; title: string; text: string; url: string }[];
  total: number;
  offset: number;
  nextOffset: number | null;
  message?: string;
};

export function StudyResults({ data, standalone, busy, onPage }: {
  data: StudyPage;
  standalone: boolean;
  busy: boolean;
  onPage: (offset: number) => void;
}) {
  if (data.message) return <p role="status">{data.message}</p>;
  if (!data.total) return standalone ? <p>No matching materials in this source. Try fewer words or a different source.</p> : null;
  return <section aria-label="Study materials" className="sp-card pyq-box pyq-study">
    <div className="pyq-between">
      <h2><BookOpen size={19}/>Study materials</h2>
      <small>{data.offset+1}–{data.offset+data.items.length} of {data.total.toLocaleString("en-IN")}</small>
    </div>
    <div className="pyq-study-grid">
      {data.items.map((item,i) => <details key={item.url+"-"+(data.offset+i)}>
        <summary>
          <span>{names[item.kind] || "Study material"}</span>
          <strong>{item.title}</strong>
          <small>{item.text}</small>
        </summary>
        <p>{item.text}</p>
        <a className="pyq-link" href={item.url}>Open source <ArrowUpRight size={14}/></a>
      </details>)}
    </div>
    {(data.offset > 0 || data.nextOffset !== null) && <div className="pyq-between">
      <button type="button" className="pyq-link" disabled={busy || !data.offset} onClick={()=>onPage(Math.max(0,data.offset-6))}>
        <ArrowLeft size={14}/> Previous materials
      </button>
      <button type="button" className="pyq-link" disabled={busy || data.nextOffset === null} onClick={()=>onPage(data.nextOffset ?? 0)}>
        More materials <ArrowRight size={14}/>
      </button>
    </div>}
  </section>;
}
