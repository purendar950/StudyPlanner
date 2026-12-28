import { ArrowUpRight } from "lucide-react";

export type Source = { kind: string; title: string; url: string; text: string; answer?: string; solution?: string };
export type Study = { kind: "study"; topic: string; exact?: boolean; cards: Source[] };
export const isPersonal = (source: Source) => ["note","course","transcript"].includes(source.kind);

type Props = { study: Study; busy: boolean; explain: (source: Source, language: string) => void };

export function ChatSources({study, busy, explain}: Props) {
  const [first, ...others] = study.cards;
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
  return <>
    {!study.exact && first.answer && <p>I found a related question in your library.</p>}
    {result(first,study.exact)}
    {others.length>0 && <details><summary>More from your library ({others.length})</summary>
      {others.map((s,i)=><div key={i}>{result(s)}</div>)}
    </details>}
  </>;
}
