import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, BookOpen, Bookmark, Check, ChevronRight, Flame, Volume2 } from "lucide-react";
import {
  getVocabItemState, loadVocabDatasetCached, loadVocabProg, toggleVocabItemState,
  type VocabWordsPayload, type VocabWordItem,
} from "@/lib/vocab-engine";
import { chunks, fmt, type Question } from "./topic-bank";
import type { StartRun } from "./TopicLists";
import { Pager } from "./TopicReader";

const tracks = { top: "Most asked", all: "All words", revise: "Revise" };

export function VocabularyStudy({ topic, questions, start }: { topic: string; questions: Question[]; start: StartRun }) {
  const [words, setWords] = useState<VocabWordItem[]>([]);
  const [progress, update] = useState(loadVocabProg);
  const [track, choose] = useState<keyof typeof tracks | null>(null);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [message, report] = useState("");
  const [audio, setAudio] = useState(false);
  useEffect(() => {
    let active = true;
    setAudio("speechSynthesis" in window && "SpeechSynthesisUtterance" in window);
    loadVocabDatasetCached<VocabWordsPayload>("words", "/vocab/vocab-words.json")
      .then(data => { if (active) setWords(data.topics[topic === "sa" ? "synant" : topic] || []); })
      .catch(() => { if (active) report("Word cards are unavailable. You can still study the PYQs below."); });
    return () => { active = false; };
  }, [topic]);

  const ranked = useMemo(() => words.filter(w => w.r).sort((a, b) => b.r! - a.r!).slice(0, topic === "sa" ? 100 : 200), [words, topic]);
  const revision = useMemo(() => words.filter(w => progress.revise[w.id]), [words, progress.revise]);
  const all = track === "revise" ? revision : track === "top" ? ranked : words;
  const pages = useMemo(() => chunks(query.trim() ? all.filter(w => [w.w, w.em, w.hm].some(v =>
    v?.toLowerCase().includes(query.trim().toLowerCase()))) : all, 25), [all, query]);
  const current = Math.min(page, Math.max(0, pages.length - 1));
  const chapterPractice = useMemo(() => {
    if (!track) return [];
    const normalize = (text: string) => text.toLowerCase().replace(/[^a-z]+/g, " ").trim();
    const terms = (pages[current] || []).map(w => normalize(w.w)).filter(term => term.length > 2);
    if (!terms.length) return [];
    const pattern = new RegExp("\\b(?:" + terms.join("|") + ")\\b");
    const matches = [];
    for (const q of questions) {
      const focus = topic === "ows" ? q.o[q.a] : topic === "spelling" ? q.q + " " + q.o[q.a] : q.q;
      if (pattern.test(normalize(focus))) matches.push(q);
      if (matches.length === 20) break;
    }
    return matches;
  }, [track, current, topic, questions, pages]);
  function open(t: typeof track) { choose(t); setQuery(""); setPage(0); }

  if (!words.length) return <p className="spca-sub" role="status">{message || "Loading word cards…"}</p>;
  if (!track) return <section>
    <h2 className="mmh-rc-hdr ep-list-title">Learn · Vocab Matrix</h2>
    <div className="ep-word-tracks">
      {([["top", ranked, Flame], ["all", words, BookOpen], ["revise", revision, Bookmark]] as const).map(([id, list, Icon]) =>
        <button key={id} className="mmh-nav-card" disabled={!list.length} onClick={() => open(id)}>
          <Icon size={19}/>
          <span className="mmh-nc-body">
            <b className="mmh-nc-title">{tracks[id]}</b>
            <span className="mmh-nc-meta">{fmt(list.length)} entries · {Math.ceil(list.length / 25)} chapters</span>
          </span>
          <ChevronRight size={16}/>
        </button>)}
    </div>
  </section>;

  return <section id="ep-words" className="ep-reader">
    <div className="ep-toolbar">
      <button className="ep-button" onClick={() => open(null)}><ArrowLeft size={15}/> Word lists</button>
      <input type="search" value={query} onChange={e => { setQuery(e.target.value); setPage(0); }}
        aria-label="Find a word" placeholder="Find a word or meaning…"/>
    </div>
    <h2 className="mmh-rc-hdr ep-list-title">{tracks[track]}{pages.length ? " · Chapter " + (current + 1) + " of " + pages.length : ""}</h2>
    {!!chapterPractice.length && <button className="ep-button primary" onClick={() => start(chapterPractice, tracks[track] + " · Chapter " + (current + 1))}>
      Practice these words · {chapterPractice.length} PYQs
    </button>}
    <Pager page={current} pages={pages.length} go={setPage}/>
    {message && <p role="status">{message}</p>}
    {!pages.length && <p className="spca-sub">No words in this list.</p>}
    {(pages[current] || []).map(w => (
      <article key={w.id} className="ep-word">
        <div>
          <div className="ep-row">
            <strong>{w.w}</strong>
            {!!w.r && <small>{w.r}×</small>}
            {audio && <button className="ep-save" aria-label={"Listen to " + w.w} onClick={() => {
              const speech = new SpeechSynthesisUtterance(w.w);
              speech.lang = "en-IN";
              speechSynthesis.cancel();
              speech.onerror = e => { if (e.error !== "canceled" && e.error !== "interrupted") report("Audio unavailable on this device."); };
              speechSynthesis.speak(speech);
            }}><Volume2 size={16}/></button>}
          </div>
          {w.em && <p>{w.em}</p>}
          {w.hm && <p lang="hi">{w.hm}</p>}
          {w.senses?.map(([s, hi], i) => <p key={i}>{[s, hi].filter(Boolean).join(" · ")}</p>)}
          {!!w.inc?.length && <p>Common misspellings · {w.inc.join(", ")}</p>}
          {!!w.sw?.length && <p>Related words · {w.sw.map(row => row[0]).join(", ")}</p>}
        </div>
        <div className="ep-row">
          {(["revise", "known"] as const).map(state => <button key={state} className="ep-button"
            aria-pressed={getVocabItemState(w.id, progress) === state}
            onClick={() => update(toggleVocabItemState(w.id, state, progress))}>
            {state === "known" ? <><Check size={14}/> Known</> : <><Bookmark size={14}/> Revise</>}
          </button>)}
        </div>
      </article>
    ))}
    <Pager page={current} pages={pages.length} go={p => {
      setPage(p);
      document.getElementById("ep-words")?.scrollIntoView?.();
    }}/>
  </section>;
}
