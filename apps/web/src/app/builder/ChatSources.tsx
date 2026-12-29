import { ArrowUpRight } from "lucide-react";
import { NewsQuiz } from "@/components/current-affairs/NewsQuiz";
import { getTopicMeta } from "@/components/current-affairs/monthly-utils";

export type Source = { kind: string; quid?:string; subject?:string; topic?:string; choices?:string[]; selected?:string; choice?:string; repeatCount?:number; title: string; url: string; text: string; answer?: string; solution?: string };
type News = {
  section: string; filtered: boolean; articleIds?: string[]; latest: string | null;
  months: {month:string; count:number; offset:number}[];
};
export type Study = { kind: "study"; topic: string; exact?: boolean; cards: Source[];
  news?: News; total?: number; offset?: number; nextOffset?: number | null;
};
export const isPersonal = (source: Source) => ["note","course","transcript"].includes(source.kind);

const monthLabel = (iso:string) => new Date(iso+"-01T00:00:00Z")
  .toLocaleDateString("en-GB",{month:"short",year:"numeric",timeZone:"UTC"});

function archiveLink(news: News, label: string) {
  const first = news.months[0].month;
  const last = news.months[news.months.length-1].month;
  const year = first.slice(0,4);
  const sameYear = last.startsWith(year);
  let dates = monthLabel(first);
  if (sameYear && news.months.length===12) dates = year;
  else if (sameYear && news.months.length !== Number(last.slice(5))-Number(first.slice(5))+1) {
    dates = news.months.map(m=>monthLabel(m.month).split(" ")[0]).join(", ")+" "+year;
  } else if (first!==last) dates += " to "+monthLabel(last);
  return "/current-affairs/monthly?" + new URLSearchParams({q:label+" "+dates});
}

type Props = { action?:(s:Source,mode:"save"|"similar")=>void; study: Study; quizCount?: number; busy: boolean; page: (offset:number, label:string) => void; explain: (source: Source, language: string) => void };

export function ChatSources({action,study, busy, explain, page, quizCount}: Props) {
  const [first, ...others] = study.cards;
  if (!first && study.topic==="Mistake review") return <p>No eligible indexed mistake to explain yet. <a href="/mistakes">Review your attempts</a></p>;
  if (!first && study.news) return <p>No current affairs matched this topic and date range. Try another month or remove a keyword.</p>;
  if (!first) return <p>I couldn’t verify this in your library. Try a shorter phrase or check the spelling.</p>;
  function result(s: Source, exact = false) {
    return <div className="ask-source">
      {(!exact || !s.answer) && <p>{s.text}</p>}
      {s.selected && s.choices && <p>You picked {s.selected} · {s.choices["ABCDE".indexOf(s.selected)]}</p>}
      {s.answer && <strong>{s.selected && "Correct · "+s.choice+" · "}{s.answer}</strong>}
      {s.solution && <details><summary>Show solution</summary><p>{s.solution}</p></details>}
      {s.choices?.some(Boolean) && <details><summary>Options</summary>{s.choices.map((c,i)=>c && <p key={i}>{"ABCDE"[i]}. {c}</p>)}</details>}
      <small>{s.title}{(s.repeatCount||0)>1 && " · ×"+s.repeatCount}</small>
      <div className="ask-links">
        {s.url && <a href={s.url} target="_blank" rel="noopener noreferrer">Open source <ArrowUpRight size={13}/></a>}
        {action && !isPersonal(s) && s.quid && <>
          <button disabled={busy} onClick={()=>action(s,"save")}>Save question</button>
          <button disabled={busy} onClick={()=>action(s,"similar")}>5 similar</button>
        </>}
        {!isPersonal(s) && <>
          <button type="button" disabled={busy} onClick={()=>explain(s,"English")}>Explain</button>
          <button type="button" disabled={busy} onClick={()=>explain(s,"Hindi")}>हिन्दी में समझाएँ</button>
        </>}
      </div>
    </div>;
  }
  if (study.news?.months.length) {
    const {news,offset=0,total=0,nextOffset} = study;
    const label = news.section ? getTopicMeta(news.section).shortName : "Current affairs";
    const current = news.months.filter(m=>m.offset<=offset).at(-1);
    return <div className="ask-news">
      <strong>{total} {label} {total===1?"update":"updates"}</strong>
      <small>{news.months.length} {news.months.length===1?"month":"months"}
        {news.latest && " · Latest news on "+new Date(news.latest+"T00:00:00Z").toLocaleDateString("en-GB",
          {day:"numeric",month:"short",year:"numeric",timeZone:"UTC"})}</small>
      {!news.filtered && <a href={archiveLink(news,label)} target="_blank" rel="noopener noreferrer">
        Read all {total} one-liners <ArrowUpRight size={14}/></a>}
      <NewsQuiz label={label} months={news.months} section={news.section} articleIds={news.articleIds}
        initialMonth={offset>0 && quizCount===undefined ? current?.month : undefined}
        expanded={quizCount!==undefined} initialCount={quizCount}/>
      {quizCount===undefined && <>
      {news.months.length>1 && <select aria-label="Jump to news month" disabled={busy} value={current?.offset}
        onChange={e=>{
          const m=news.months.find(month=>month.offset===Number(e.target.value));
          if (m) page(m.offset, "Show "+monthLabel(m.month));
        }}>
        {news.months.map(m=><option key={m.month} value={m.offset}>{monthLabel(m.month)} · {m.count} updates</option>)}
      </select>}
      <small>Showing {offset+1}–{offset+study.cards.length} of {total}</small>
      {study.cards.map(s=><div key={s.url}>{result(s)}</div>)}
      <div className="ask-suggestions">
        {offset>0 && <button disabled={busy} onClick={()=>page(Math.max(0,offset-6),"Previous updates")}>Previous</button>}
        {nextOffset!=null && <button disabled={busy} onClick={()=>page(nextOffset,"Next updates")}>Next updates</button>}
      </div>
      </>}
    </div>;
  }
  return <>
    {!study.exact && !first.selected && first.answer && <p>I found a related question in your library.</p>}
    {result(first,study.exact)}
    {others.length>0 && <details><summary>More from your library ({others.length})</summary>
      {others.map((s,i)=><div key={i}>{result(s)}</div>)}
    </details>}
  </>;
}
