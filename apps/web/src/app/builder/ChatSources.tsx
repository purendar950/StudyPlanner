import { ArrowUpRight } from "lucide-react";
import { getTopicMeta } from "@/components/current-affairs/monthly-utils";

export type Source = { kind: string; title: string; url: string; text: string; answer?: string; solution?: string };
type News = {
  section: string; filtered: boolean; latest: string | null;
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
  const fullYear = first.slice(0,4) === last.slice(0,4) && first.endsWith("-01") && last.endsWith("-12");
  const dates = fullYear ? first.slice(0,4) : first===last ? monthLabel(first) : monthLabel(first)+" to "+monthLabel(last);
  return "/current-affairs/monthly?" + new URLSearchParams({q:label+" "+dates});
}

type Props = { study: Study; busy: boolean; page: (offset:number, label:string) => void; explain: (source: Source, language: string) => void };

export function ChatSources({study, busy, explain, page}: Props) {
  const [first, ...others] = study.cards;
  if (!first && study.news) return <p>No current affairs matched this topic and date range. Try another month or remove a keyword.</p>;
  if (!first) return <p>I couldn’t verify this in your library. Try a shorter phrase or check the spelling.</p>;
  function result(s: Source, exact = false) {
    return <div className="ask-source">
      {(!exact || !s.answer) && <p>{s.text}</p>}
      {s.answer && <strong>{s.answer}</strong>}
      {s.solution && <details><summary>Show solution</summary><p>{s.solution}</p></details>}
      <small>{s.title}</small>
      <div className="ask-links">
        {s.url && <a href={s.url} target="_blank" rel="noopener noreferrer">Open source <ArrowUpRight size={13}/></a>}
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
    </div>;
  }
  return <>
    {!study.exact && first.answer && <p>I found a related question in your library.</p>}
    {result(first,study.exact)}
    {others.length>0 && <details><summary>More from your library ({others.length})</summary>
      {others.map((s,i)=><div key={i}>{result(s)}</div>)}
    </details>}
  </>;
}
