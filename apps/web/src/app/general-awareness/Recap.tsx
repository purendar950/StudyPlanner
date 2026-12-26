import { useMemo, useState } from "react";
import { ArrowLeft, Filter } from "lucide-react";
import type { Topic, OneLiner } from "./GeneralAwarenessClient";

import observed from "./recapObserved.json";
import curated from "./recapLessons.json";

// StudyPlanner editorial assignments. Source-supplied lesson IDs take precedence.
const assignments: Record<string, Record<string, string[]>> = curated;

// Visible Recap rows, keyed by topic, lesson and fact ID. Counts here
// describe Recap only. The practice pool always uses linked questions.
const recapRows: Record<string, Record<string, Record<string, number>>> = observed;

const common = new Set("the and what where when which who how was were are for from with that this these those its into during called known name first has had his their about".split(" "));
function terms(text: string) {
  return new Set((text.toLowerCase().match(/[\p{L}\d]+/gu) || [])
    .filter(w => !common.has(w) && (w.length > 2 || /\d/.test(w)))
    .map(w => w.length > 4 ? w.replace(/s$/, "") : w));
}

// The export omits lesson IDs on one-liners. Match individual passages so
// unrelated words scattered across a long lesson don't inflate its score.
export function recapGroups(topic: Topic) {
  const sections = topic.sections || [];
  const groups = [...sections.map(s => s.title), "Other facts"].map(title =>
    ({ title, facts: [] as OneLiner[] }));
  const mapped = new Map<string, number>();
  sections.forEach((section, i) => {
    for (const gid of assignments[topic.id]?.[section.id] || []) mapped.set(gid, i);
  });
  const counts = new Map<string, number>();
  const order = new Map<string, number>();
  sections.forEach((section, i) => {
    for (const [gid, asked] of Object.entries(recapRows[topic.id]?.[section.id] || {})) {
      if (counts.has(gid)) continue;
      order.set(gid, order.size);
      counts.set(gid, asked);
      mapped.set(gid, i);
    }
  });
  const review = assignments[topic.id]?.review;
  if (review?.length) {
    for (const gid of review) mapped.set(gid, groups.length);
    groups.push({ title: "Needs review", facts: [] });
  }
  const remaining: OneLiner[] = [];
  for (const fact of topic.one_liners || []) {
    const direct = sections.findIndex(s => s.id === fact.lesson_id || fact.lesson_ids?.includes(s.id));
    const lesson = direct >= 0 ? direct : mapped.get(fact.gid || "");
    if (lesson === undefined) remaining.push(fact);
    else {
      const asked = counts.get(fact.gid || "");
      groups[lesson].facts.push(asked === undefined ? fact : { ...fact, asked });
    }
  }
  if (remaining.length) assignByText(sections, remaining, groups);
  for (const group of groups) {
    group.facts.sort((a,b) => (b.asked || 0) - (a.asked || 0) ||
      (order.get(a.gid || "") ?? order.size) - (order.get(b.gid || "") ?? order.size));
  }
  return groups.filter(group => group.facts.length);
}

function assignByText(sections: NonNullable<Topic["sections"]>, remaining: OneLiner[], groups: { facts: OneLiner[] }[]) {
  const passages = sections.flatMap((s, index) =>
    [s.title, ...s.blocks.map(b => b.text || b.caption || "")].map(text => ({ index, words: terms(text) })));
  const index = new Map<string, number[]>();
  passages.forEach(({ words }, i) => words.forEach(word => {
    if (!index.has(word)) index.set(word, []);
    index.get(word)!.push(i);
  }));
  for (const fact of remaining) {
    const answer = terms(fact.a);
    const scores = new Map<number, number>();
    for (const word of new Set([...terms(fact.q), ...answer])) {
      const hits = index.get(word);
      if (!hits) continue;
      const weight = Math.log(1 + passages.length / hits.length) * (answer.has(word) ? 1.35 : 1);
      for (const i of hits) scores.set(i, (scores.get(i) || 0) + weight);
    }
    const best = sections.map(() => 0);
    scores.forEach((score, i) => {
      const lesson = passages[i].index;
      best[lesson] = Math.max(best[lesson], score);
    });
    const top = Math.max(0, ...best);
    const match = top >= 5 && best.filter(score => score >= top * .96).length === 1;
    groups[match ? best.indexOf(top) : sections.length].facts.push(fact);
  }
}

export function Recap({ topic, back, test }: {
  topic: Topic; back: () => void; test: (questions: Topic["questions"]) => void;
}) {
  const groups = useMemo(() => recapGroups(topic), [topic]);
  const [open, setOpen] = useState(false);
  const verified = useMemo(() => new Set(Object.values(recapRows[topic.id] || {}).flatMap(rows => Object.keys(rows))), [topic.id]);
  const complete = verified.size > 0 && verified.size === topic.counts?.lesson_facts &&
    topic.one_liners?.filter(f => verified.has(f.gid || "")).length === verified.size;
  const [min, setMin] = useState(complete ? -1 : 0);
  const [query, setQuery] = useState("");
  const visible = groups.map(group => ({ ...group, facts: group.facts.filter(f =>
    (min === -1 ? verified.has(f.gid || "") : (f.asked || 0) >= min) && (f.q + " " + f.a).toLowerCase().includes(query.trim().toLowerCase()))
  })).filter(g => g.facts.length);
  const ids = new Set(visible.flatMap(g => g.facts.map(f => f.gid)));
  const questions = topic.questions.filter(q => q.gid && ids.has(q.gid));
  return <div className="spca ga-recap">
    <header>
      <button aria-label="Back to topic" onClick={back}><ArrowLeft size={19}/></button>
      <h1>{topic.title} · Recap</h1>
      <button aria-label="Filter recap" aria-expanded={open} data-active={!!query || min !== (complete ? -1 : 0)} onClick={() => setOpen(!open)}><Filter size={18}/></button>
    </header>
    {open && <div className="ga-recap-options">
      <input aria-label="Search recap" type="search" placeholder="Search questions and answers" value={query} onChange={e => setQuery(e.target.value)}/>
      <select aria-label="Times asked" value={min} onChange={e => setMin(Number(e.target.value))}>
        {complete && <option value={-1}>Lesson facts</option>}
        <option value={0}>All facts</option>
        {[1,2,5,10].map(n => <option key={n} value={n}>Asked {n}× or more</option>)}
      </select>
    </div>}
    {visible.map(({ title, facts }, i) => <section key={i}>
      <table>
        <caption>{title}</caption>
        <thead><tr><th>Question</th><th>Answer</th><th>Asked</th></tr></thead>
        <tbody>{facts.map((f,j) => <tr key={f.gid || j}>
          <td>{f.q}</td><td>{f.a}</td><td>{f.asked ? f.asked + "×" : "—"}</td>
        </tr>)}</tbody>
      </table>
    </section>)}
    {!visible.length && <p>No matching facts. <button className="spca-linkbtn" onClick={() => { setQuery(""); setMin(0); }}>Reset filters</button></p>}
    {!!questions.length && <button className="spca-btn gold ga-ol-test" onClick={() => test(questions)}>
      Recap quiz · {Math.min(10, questions.length)} Q
    </button>}
  </div>;
}
