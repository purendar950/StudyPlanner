import { useMemo, useState } from "react";
import { Bookmark, Circle, CircleCheck, Flame, Zap } from "lucide-react";
import type { Question, Topic } from "./GeneralAwarenessClient";

function examName(label: string) {
  return label.split(/\s+(?:19|20)\d{2}\b/)[0].trim();
}

function useMarks(key: string) {
  const [marks, setMarks] = useState(() => {
    try { return new Set<string>(JSON.parse(localStorage.getItem(key) || "[]")); }
    catch { return new Set<string>(); }
  });
  function toggle(id: string) {
    const next = new Set(marks);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setMarks(next);
    try { localStorage.setItem(key, JSON.stringify([...next])); } catch { /* session only */ }
  }
  return [marks, toggle] as const;
}

const groups = ["All", "New", "Learnt", "Saved"] as const;
type Group = typeof groups[number];

export function OneLiners({ topic, onTest }: { topic: Topic; onTest: (questions: Question[]) => void }) {
  const [learnt, mark] = useMarks("sp_ga_learned_" + topic.id);
  const [saved, save] = useMarks("sp_ga_saved_" + topic.id);
  const [hidden, setHidden] = useState(false);
  const [revealed, setRevealed] = useState(new Set<string>());
  const [group, setGroup] = useState<Group>("All");
  const [exam, setExam] = useState("");
  const [year, setYear] = useState("");
  const [sort, setSort] = useState("Most asked");
  const [search, setSearch] = useState(() => {
    const match = typeof window !== "undefined" && /^#fact-(\d+)$/.exec(window.location.hash);
    return (match && topic.one_liners?.[Number(match[1])]?.q) || "";
  });
  const [coverage, setCoverage] = useState(100);
  const { exams, years, rows } = useMemo(() => {
    const byFact = new Map<string, Question[]>();
    const exams = new Set<string>();
    const years = new Set<number>();
    const ids = new Set(topic.one_liners?.map(o => o.gid));
    for (const q of topic.questions) {
      if (!q.gid || !ids.has(q.gid)) continue;
      const names = (q.e || []).map(examName).filter(Boolean);
      names.forEach(name => exams.add(name));
      if (q.y) years.add(q.y);
      if ((exam && !names.includes(exam)) || (year && q.y !== Number(year))) continue;
      if (!byFact.has(q.gid)) byFact.set(q.gid, []);
      byFact.get(q.gid)!.push(q);
    }
    const rows = (topic.one_liners || []).map((fact, index) => ({
      fact, id: fact.gid || "row-" + index, pyqs: byFact.get(fact.gid || "") || [],
    })).filter(row => (!exam && !year) || row.pyqs.length)
      .sort((a, b) => b.pyqs.length - a.pyqs.length);
    return { rows, exams: [...exams].sort(), years: [...years].sort((a,b) => b-a) };
  }, [topic, exam, year]);

  const total = rows.reduce((n, row) => n + row.pyqs.length, 0);
  let covered = 0;
  const selected = [];
  for (const row of rows) {
    if (coverage < 100 && total && covered * 100 >= total * coverage) break;
    selected.push(row);
    covered += row.pyqs.length;
  }
  const query = search.trim().toLowerCase();
  const matches = selected.filter(({ fact }) => (fact.q + " " + fact.a).toLowerCase().includes(query));
  const done = matches.filter(row => learnt.has(row.id)).length;
  const counts = { All: matches.length, New: matches.length - done, Learnt: done,
    Saved: matches.filter(row => saved.has(row.id)).length };
  const shown = matches.filter(({ id }) => group === "All" || (group === "Saved" ? saved.has(id)
    : group === "New" ? !learnt.has(id) : learnt.has(id)));
  if (sort === "Least asked") shown.reverse();
  if (sort === "A–Z") shown.sort((a,b) => a.fact.q.localeCompare(b.fact.q));
  const pool = shown.flatMap(row => row.pyqs);
  const limit = Math.min(10, pool.length);
  function reset() {
    setExam(""); setYear(""); setSearch(""); setCoverage(100); setGroup("All"); setSort("Most asked");
  }
  return <section aria-label="One-liner revision">
    <div className="ga-ol-head">
      <b>{topic.one_liners?.length || 0} one-liners</b>
      <button className="spca-btn" onClick={() => { setHidden(!hidden); setRevealed(new Set()); }}>
        {hidden ? "Show answers" : "Hide answers"}
      </button>
    </div>
    <div className="ga-options">
      <input type="search" aria-label="Search one-liners" placeholder="Search questions and answers" value={search} onChange={e => setSearch(e.target.value)} />
      <select aria-label="Exam" value={exam} onChange={e => setExam(e.target.value)}>
        <option value="">All exams</option>{exams.map(x => <option key={x}>{x}</option>)}
      </select>
      <select aria-label="Exam year" value={year} onChange={e => setYear(e.target.value)}>
        <option value="">All years</option>{years.map(x => <option key={x}>{x}</option>)}
      </select>
      <select aria-label="Sort" value={sort} onChange={e => setSort(e.target.value)}>
        {["Most asked", "Least asked", "A–Z"].map(x => <option key={x}>{x}</option>)}
      </select>
      <button className="spca-linkbtn" onClick={reset}>Reset</button>
    </div>
    {total > 0 && <label className="ga-range">Exam coverage · {covered}/{total} PYQs <b>{coverage}%</b>
      <input type="range" min="5" step="5" max="100" value={coverage} onChange={e => setCoverage(Number(e.target.value))} />
    </label>}
    <div className="ga-coverage">{done}/{matches.length} learnt
      <progress aria-label="Learning progress" max={matches.length || 1} value={done} />
    </div>
    <div className="ga-filters">{groups.map(g => <button key={g} className={"ga-chip" + (g === group ? " on" : "")}
      aria-pressed={group === g} onClick={() => setGroup(g)}>{g} {counts[g]}</button>)}</div>
    <div className="ga-ol-list">
      {!shown.length && <p>No matching one-liners. <button className="spca-linkbtn" onClick={reset}>Reset filters</button></p>}
      {shown.map(({ fact, id, pyqs }, index) => {
        const visible = !hidden || revealed.has(id);
        const learned = learnt.has(id);
        return <article key={id} className="ga-ol-card">
          <span className="ga-ol-no">{index + 1}.</span>
          <div className="ga-ol-body">
            <div className="ga-ol-q">{fact.q}</div>
            {hidden && <button className="spca-linkbtn" aria-expanded={visible} onClick={() => {
              const next = new Set(revealed);
              if (visible) next.delete(id); else next.add(id);
              setRevealed(next);
            }}>{visible ? "Hide answer" : "Reveal answer"}</button>}
            {visible && <div className="ga-ol-a">{fact.a}</div>}
            {visible && fact.note && <details className="ga-ol-note"><summary>Explanation</summary>{fact.note.replace(/\*\*/g, "")}</details>}
            {!!pyqs.length && <details className="ga-history">
              <summary className={"ga-freq" + (pyqs.length >= 10 ? " hot" : pyqs.length >= 5 ? " warm" : "")}
                aria-label={pyqs.length + " previous exam questions"}><Flame size={13}/>{pyqs.length}×</summary>
              <h4>Previous exam questions</h4>
              {pyqs.map(q => <div key={q.id}>
                <small>{[q.y, ...(q.e || [])].filter(Boolean).join(" · ")}</small>
                <p>{q.q}</p>{visible && <b>{q.o[q.a]}</b>}
              </div>)}
            </details>}
            <div className="ga-ol-tools">
              <button aria-label="Bookmark" aria-pressed={saved.has(id)} onClick={() => save(id)}>
                <Bookmark size={18} fill={saved.has(id) ? "currentColor" : "none"} />
              </button>
              <button aria-label="Mark learnt" aria-pressed={learned} onClick={() => mark(id)}>
                {learned ? <CircleCheck size={19}/> : <Circle size={19}/>}
              </button>
            </div>
          </div>
        </article>;
      })}
    </div>
    {!!shown.length && <div className="ga-test-bar"><button className="spca-btn gold ga-ol-test" disabled={!limit} onClick={() => onTest(pool)}>
      <Zap size={16}/>{limit ? `Test me on these · ${limit} question${limit === 1 ? "" : "s"}` : "No linked PYQs in this selection"}
    </button></div>}
  </section>;
}
