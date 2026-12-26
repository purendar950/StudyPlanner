import { useState } from "react";
import { X } from "lucide-react";

export function TopicField({ topics, suggestions, onDraftEdit, onChange, id }: {
  onDraftEdit: () => void; topics: string[]; suggestions: string[]; onChange: (topics: string[]) => void; id: string;
}) {
  const [draft, setDraft] = useState("");
  function commit(value: string) {
    const next = [...topics];
    for (const entry of value.split(",").map(t => t.trim())) {
      if (entry && !next.some(t => t.toLowerCase() === entry.toLowerCase())) next.push(entry);
    }
    if (next.length !== topics.length) onChange(next);
    setDraft("");
  }
  return <div className="pyq-topic-field">
    {topics.map((t, i) => <button key={i} type="button" aria-label={`Remove ${t}`}
      onClick={() => onChange(topics.filter((_, n) => n !== i))}>{t}<X size={13}/></button>)}
    <input list={id} aria-label="Add topic" placeholder={topics.length ? "Add topic" : "Any topic"}
      value={draft} onChange={e => {
        // Invalidate the previous preview while typing. Removing it on blur
        // can move the Build button between pointerdown and click.
        if (!draft) onDraftEdit();
        const value = e.target.value;
        if (value.includes(",") || (e.nativeEvent as InputEvent).inputType === "insertReplacementText") commit(value);
        else setDraft(value);
      }} onKeyDown={e => {
        if (e.key === "Enter") { e.preventDefault(); commit(draft); }
        if (e.key === "Escape") setDraft("");
      }} onBlur={() => commit(draft)} />
    <datalist id={id}>{suggestions.map(t => <option value={t} key={t} />)}</datalist>
  </div>;
}
