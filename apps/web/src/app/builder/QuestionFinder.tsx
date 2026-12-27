import { useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Bookmark, Check, ChevronDown, Play, Search, Sparkles } from "lucide-react";
import { apiJson } from "@/lib/api";
import { callAiChat, getActiveBuiltinId, getActiveProvider, loadAiConfig } from "@/lib/ai-client";
import type { QuizQuestion } from "@/lib/types";
import { MathText, pickImg, pickLang, pickQuestionHtml } from "@/components/MathText";

import { StudyResults, type StudyPage } from "./StudyResults";

type Exam = { id: string; label: string };
type Mode = "similar" | "exact" | "pattern";
type Hit = QuizQuestion & {
  matchType: "exact" | "similar";
  repeatCount?: number;
  sourceTitle: string;
  sourceExam: string;
  sourceYear: string;
  option_image_5?: string;
};
interface SearchResult {
  quiz: { meta: { title: string }; sections: { Matches: Hit[] } };
  manifest: Record<string, unknown>;
  report: {
    totalTestsScanned: number;
    totalTestsMatched: number;
    lockedTestsCount: number;
    totalPoolMatched: number;
    search: { materials?: StudyPage; globalIndex?: boolean; total?: number; coverage?: { rows: number; papers: number; catalog: number }; exams: string[]; years: string[]; offset: number; previousOffset: number; nextOffset: number | null; batchSize: number; missingPacks: number };
  };
}

// Older packs contain escaped HTML. MathText sanitizes the resulting markup.
function unpack(html: string) {
  return html.replace(/&(?:amp;)?(lt|gt|nbsp);/gi, (_, entity) => {
    const key = entity.toLowerCase();
    return key === "lt" ? "<" : key === "gt" ? ">" : " ";
  });
}

const samples = {
  pattern: ["Find 20% of 500", "A shopkeeper offers a discount of 15%"],
  similar: ["A train crosses a platform", "Two successive discounts", "लाभ और हानि"],
  exact: ["price of sugar", "written by", "भारत का संविधान"],
};

async function expandSearch(query: string) {
  // Only the student's description goes to the provider. The question bank stays on the server.
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const config = loadAiConfig();
    const provider = getActiveProvider(config) ?? getActiveBuiltinId(config);
    const response = await Promise.race([
      callAiChat([
        { role: "system", content:
          "Convert the student's exam question description to a JSON array of up to 5 short search phrases. " +
          "Give precise paraphrases in English and Hindi that retain the specific relationship, entities and numbers. " +
          "Omit exam names, years of exams, broad subjects and answers. Return only the JSON array." },
        { role: "user", content: query },
      ], provider),
      new Promise<null>(resolve => { timeout = setTimeout(() => resolve(null), 8000); }),
    ]);
    const terms: unknown = JSON.parse(response?.reply.match(/\[[\s\S]*\]/)?.[0] || "[]");
    if (!Array.isArray(terms)) return [];
    const phrases = terms.filter((t): t is string => typeof t === "string" && t.trim().length > 1 && t.length <= 80);
    return [...new Set(phrases.map(t => t.trim()))].slice(0, 5);
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

function QuestionCard({ hit, index, exam, lang, checked, onToggle }: {
  hit: Hit; index: number; exam: string; lang: "en" | "hi"; checked: boolean; onToggle: () => void;
}) {
  const { html, tag } = pickQuestionHtml(hit.question, lang);
  const image = pickImg(hit.question_image, lang);
  const options = ([1, 2, 3, 4, 5] as const).map(n => ({
    n, text: pickLang(hit[`option_${n}`], lang), image: pickImg(hit[`option_image_${n}`], lang),
  })).filter(o => o.text || o.image);
  return (
    <article className="sp-card pyq-hit" data-selected={checked}>
      <div className="pyq-between">
        <label className="pyq-check">
          <input type="checkbox" checked={checked} onChange={onToggle} aria-label={`Select question ${index}`}/>
          Q{index} {(hit.repeatCount || 0)>1 && <span title="Matching entries including this question">×{hit.repeatCount}</span>} <span>{hit.matchType === "exact" ? "Exact wording" : "Similar"}</span>
        </label>
        <small>{[exam, hit.sourceYear !== "all" && hit.sourceYear, typeof hit.topic === "string" && hit.topic !== "Matches" && hit.topic].filter(Boolean).join(" · ")}</small>
      </div>
      <MathText html={unpack(html)} className="pyq-stem"/>
      {image && <img src={image} loading="lazy" alt={`Diagram for question ${index}`}/>}
      {options.length > 0 && <details>
        <summary>View options <ChevronDown size={14}/></summary>
        <ol type="A">{options.map(o => <li key={o.n}>
          <MathText html={unpack(o.text)}/>{o.image && <img src={o.image} alt={`Option ${o.n}`} loading="lazy"/>}
        </li>)}</ol>
      </details>}
      <div className="pyq-source">Source · {tag || hit.sourceTitle || hit.quiz_id}</div>
    </article>
  );
}

export function QuestionFinder({ exams, years, aiLabel, onSaved, onBusy }: {
  exams: Exam[]; years: string[]; aiLabel: string; onSaved: () => void; onBusy: (busy: boolean) => void;
}) {
  const [mode, setMode] = useState<Mode>("similar");
  const [query, setQuery] = useState("");
  const [source, setSource] = useState("");
  const [groupPatterns,setGroupPatterns] = useState(false);
  const [repeatedFirst,setRepeatedFirst] = useState(false);
  const [pageSize,setPageSize] = useState(25);
  const [exam, setExam] = useState("");
  const [year, setYear] = useState("");
  const [lang, setLang] = useState<"en" | "hi">("en");
  const [useAi, setUseAi] = useState(true);
  const [terms, setTerms] = useState<string[]>([]);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [selection, setSelection] = useState<string[]>([]);
  const [savedId, setSavedId] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const hits = result?.quiz.sections.Matches || [];
  const report = result?.report;
  const page = report?.search;
  const busy = !!status;
  const nameFor = (id: string) => exams.find(e => e.id === id)?.label || id;
  const [materials,setMaterials] = useState<StudyPage | null>(null);
  const studyOnly = source.startsWith("study:");
  const library = source.startsWith("my:") ? source.slice(3) : "";
  const aiEnabled = !studyOnly && !library && mode === "similar" && useAi;

  function select(ids: string[]) {
    setSelection(ids);
    setSavedId("");
  }
  function reset() {
    setMaterials(null);
    setResult(null);
    select([]);
    setError("");
  }
  async function getMaterials(offset: number) {
    setStatus("Searching study materials…");
    const response = await apiJson<StudyPage>("/builder/materials", {
      method: "POST", body: JSON.stringify({ query:query.trim(), exact:mode==="exact",
        kind:studyOnly ? source.slice(6) : "", offset }),
    });
    setMaterials(response);
    requestAnimationFrame(() => results.current?.scrollIntoView?.({block:"start"}));
  }
  async function search(offset?: number, materialsOnly = false) {
    if (busy || query.trim().length < 2) return;
    setError("");
    onBusy(true);
    try {
      if (studyOnly || materialsOnly) {
        await getMaterials(offset ?? 0);
        return;
      }
      let concepts = offset === undefined ? [] : terms;
      if (offset === undefined && aiEnabled) {
        setStatus("Finding related wording…");
        concepts = await expandSearch(query.trim());
      }
      setStatus("Searching your question banks…");
      const res = await apiJson<SearchResult>("/builder/find", {
        method: "POST", body: JSON.stringify({ query: query.trim(), mode, exam, year, concepts, globalSearch: source !== "legacy", source: source === "legacy" || library ? "" : source, library, includeMaterials: !source && offset===undefined, groupPatterns, repeatedFirst, pageSize, offset: offset || 0 }),
      });
      setTerms(concepts);
      if (offset===undefined) setMaterials(res.report.search.materials ?? null);
      setResult(res);
      select(res.quiz.sections.Matches.map(q => q.id));
      if (offset === undefined) setLang(/[\u0900-\u097f]/.test(query) ? "hi" : "en");
      requestAnimationFrame(() => results.current?.scrollIntoView?.({ block: "start" }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not search these papers. Try again.");
    } finally {
      setStatus("");
      onBusy(false);
    }
  }
  async function practice(pin: boolean) {
    if (!result || !selection.length || busy) return;
    setStatus(pin ? "Saving…" : "Opening practice…");
    onBusy(true);
    setError("");
    try {
      let id = savedId;
      if (!id) {
        const saved = await apiJson<{ id: string }>("/builder/save", {
          method: "POST", body: JSON.stringify({
            title: result.quiz.meta.title, manifest: result.manifest, selectedIds: selection,
            totalQuestions: selection.length, isPinned: pin, blueprint: { finder: { query, mode, exam, year } },
          }),
        });
        id = saved.id;
        setSavedId(id);
        onSaved();
      }
      if (!pin) window.location.assign(`/test?id=${encodeURIComponent(id)}&run=practice_notimer&interface=tcs`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save these questions.");
    } finally {
      setStatus("");
      onBusy(false);
    }
  }

  return <div className="pyq-finder">
    <form className="pyq-find-grid" onSubmit={e => { e.preventDefault(); void search(); }}>
      <section className="sp-card pyq-composer">
        <h2><Search size={21}/>Search the library</h2>
        <p>Find PYQs, formulas, lessons and more in English or Hindi.</p>
        <div className="pyq-find-prompt">
          <textarea ref={field} aria-label="Search question text" rows={2} maxLength={600} disabled={busy}
            placeholder={mode === "exact" ? "Paste a few words in the original order…" : "Find questions where a train crosses a platform…"}
            value={query} onChange={e => { reset(); setQuery(e.target.value); }}
            onKeyDown={e => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault(); e.currentTarget.form?.requestSubmit();
              }
            }}/>
          <div className="pyq-between">
            <div className="pyq-years">
              {(["similar","exact","pattern"] as const).map(m => <button key={m} type="button" disabled={busy}
                aria-pressed={mode === m} onClick={() => { reset(); setMode(m); if (m==="pattern" && (source==="legacy" || studyOnly)) setSource(""); }}>
                {m === "exact" ? "Exact wording" : m === "pattern" ? "Same template" : "Similar type"}
              </button>)}
            </div>
            <button className="pyq-action" type="submit" disabled={busy || query.trim().length < 2}>
              <Search size={16}/>{busy && !result ? "Searching…" : studyOnly ? "Search materials" : "Search PYQs"}
            </button>
          </div>
        </div>
        {mode === "pattern" && <p>Paste the complete question. Numbers can change while the words and operations stay in order.</p>}
        <div className="pyq-samples">
          {samples[mode].map(sample => <button type="button" key={sample} disabled={busy} onClick={() => {
            reset(); setQuery(sample); field.current?.focus();
          }}>{sample}</button>)}
        </div>
      </section>
      <section className="sp-card pyq-box pyq-find-scope">
        <h2>Search filters</h2>
        <label>Source<select disabled={busy} value={source} onChange={e=>{reset();setSource(e.target.value);if(e.target.value.startsWith("study:")){setExam("");setYear("")}}}>
          <option value="">All indexed sources</option><option value="papers">Exam papers</option>
          <option value="ssc">SSC Maths</option><option value="railway">Railway Maths</option>
          <option value="english">English PYQs</option><option value="ga">General Awareness</option>
          {mode!=="pattern" && <optgroup label="Study materials">
            <option value="study:">All study materials</option>
            <option value="study:formula">Maths formulas &amp; methods</option>
            <option value="study:lesson">GK lessons</option><option value="study:fact">GK one-liners</option>
            <option value="study:word">Vocabulary</option><option value="study:news">Current Affairs</option>
          </optgroup>}
          <optgroup label="My library">
            {mode!=="pattern" && <option value="study:personal">My courses &amp; notes</option>}
            <option value="my:saved">My saved PYQs</option>
            <option value="my:attempted">My attempted PYQs</option>
            <option value="my:mistakes">My mistakes</option>
          </optgroup>
          {mode!=="pattern" && <option value="legacy">Other papers · batch search</option>}
        </select></label>
        {!studyOnly && <>
        <label>Exam<select disabled={busy} value={exam} onChange={e => { reset(); setExam(e.target.value); }}>
          <option value="">All exams</option>{exams.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}
        </select></label>
        <label>Year<select disabled={busy} value={year} onChange={e => { reset(); setYear(e.target.value); }}>
          <option value="">All years</option>{years.map(x => <option key={x}>{x}</option>)}
        </select></label>
        {source!=="legacy" && <label>Results per page<select value={pageSize} disabled={busy} onChange={e=>{reset();setPageSize(Number(e.target.value))}}>
          {[25,50,100].map(n=><option key={n}>{n}</option>)}</select></label>}
        </>}
        {studyOnly || library ? <small>{source==="study:personal"
          ? "Search lecture titles, chapters, saved notes and recently cached transcripts."
          : library ? "Search your accessible indexed PYQs. AI expansion is off for your library."
          : "Open a result to read the excerpt and visit its source."}</small>
          : mode === "similar" ? <div>
          <label className="pyq-check"><input type="checkbox" disabled={busy} checked={useAi} onChange={e => {
            reset(); setUseAi(e.target.checked);
          }}/><Sparkles size={15}/>AI search</label>
          <small>{useAi ? `Sends your description to ${aiLabel} for related phrases.` : "Search with keywords only."}</small>
        </div> : <small>AI expansion is off for this search.</small>}
      </section>
    </form>
    {!studyOnly && source!=="legacy" && <section className="pyq-index-controls">
      <div className="pyq-years">{["Unique questions","Group patterns"].map((label,i)=>
        <button type="button" key={label} disabled={busy} aria-pressed={groupPatterns===Boolean(i)} onClick={()=>{reset();setGroupPatterns(Boolean(i))}}>{label}</button>)}</div>
      <label className="pyq-check"><input type="checkbox" checked={repeatedFirst} disabled={busy} onChange={e=>{reset();setRepeatedFirst(e.target.checked)}}/>Most repeated first</label>
    </section>}
    <div ref={results} className="pyq-find-results" aria-busy={busy}>
      {error && <div role="alert" className="pyq-error">{error}</div>}
      {status && <p role="status">{status}</p>}
      {materials && <StudyResults data={materials} standalone={studyOnly} busy={busy}
        onPage={n=>void search(n,true)}/>}
      {result && report && page && <>
        {page.coverage && <div className="pyq-index-status">
          <strong>{page.coverage.rows.toLocaleString("en-IN")} indexed question entries</strong>
          <span>{page.coverage.papers.toLocaleString("en-IN")} of {page.coverage.catalog.toLocaleString("en-IN")} catalogue papers indexed · Pass filters apply</span>
          {page.coverage.papers<page.coverage.catalog && <button className="pyq-link" disabled={busy} onClick={()=>{reset();setSource("legacy");if(mode==="pattern")setMode("similar")}}>Switch to paper-by-paper search</button>}
        </div>}
        <div className="pyq-between">
          <h2>{hits.length === 0 ? "No matching PYQs" : hits.length === 1 ? "1 matching question" : `${hits.length} matching questions`}</h2>
          {hits.length > 0 && <div className="pyq-years">
            <button type="button" aria-pressed={lang === "en"} onClick={() => setLang("en")}>English</button>
            <button type="button" aria-pressed={lang === "hi"} onClick={() => setLang("hi")}>हिन्दी</button>
          </div>}
        </div>
        <p>
          {[...page.exams.map(nameFor), ...page.years].map(t => t + " · ")}
          {page.globalIndex ? (page.total ? `Showing ${page.offset+1}–${page.offset+hits.length} of ${page.total.toLocaleString("en-IN")} ${groupPatterns?"patterns":"questions"}` : "No indexed matches") : page.batchSize ? `Papers ${page.offset + 1}–${page.offset + page.batchSize} of ${report.totalTestsMatched.toLocaleString("en-IN")} candidates` : "No candidate papers in this selection"}
          {!page.globalIndex && page.batchSize > 0 && ` · ${report.totalTestsScanned} loaded`}
          {!page.globalIndex && report.totalPoolMatched > hits.length && ` · Showing the best ${hits.length} of ${report.totalPoolMatched} matches`}
          {page.missingPacks > 0 && ` · ${page.missingPacks} question packs unavailable`}
          {report.lockedTestsCount > 0 && " · Pass restrictions apply"}
        </p>
        {aiEnabled && <p>{terms.length ? "Related phrases · " + terms.join(" · ") : "AI suggested no usable phrases. Searched with keywords."}</p>}
        {!hits.length && <p>Try a shorter phrase or change the exam or year.</p>}
        {hits.length > 0 && <div className="pyq-between pyq-find-actions">
          <button type="button" className="pyq-link" disabled={busy} onClick={() => select(selection.length === hits.length ? [] : hits.map(h => h.id))}>
            {selection.length === hits.length ? "Clear selection" : page.globalIndex ? "Select this page" : "Select all"}
          </button>
          <div className="pyq-links">
            <button type="button" className="sp-btn" disabled={busy || !selection.length || !!savedId} onClick={() => practice(true)}>
              {savedId ? <><Check size={15}/>Saved</> : <><Bookmark size={15}/>Save test</>}
            </button>
            <button type="button" className="pyq-action" disabled={busy || !selection.length} onClick={() => practice(false)}>
              <Play size={16}/>Practice ({selection.length})
            </button>
          </div>
        </div>}
        {hits.map((q,i) => <QuestionCard key={`${page.offset}-${q.id}`} hit={q} lang={lang} index={i+1+(page.globalIndex?page.offset:0)} exam={nameFor(q.sourceExam)}
          checked={selection.includes(q.id)} onToggle={() => {
            if (!busy) select(selection.includes(q.id) ? selection.filter(x => x !== q.id) : [...selection,q.id]);
          }}/>)}
        {(page.offset > 0 || page.nextOffset !== null) && <div className="pyq-between pyq-find-pager">
          {page.globalIndex && page.total && <label>Result page <input type="number" min={1} max={Math.ceil(page.total/pageSize)} key={page.offset} defaultValue={1+Math.floor(page.offset/pageSize)} disabled={busy}
            style={{width:80}} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();e.currentTarget.blur()}}}
            onBlur={e=>{const n=e.currentTarget.valueAsNumber; if(Number.isInteger(n)&&n>=1&&n<=Math.ceil((page.total||0)/pageSize)&&(n-1)*pageSize!==page.offset) search((n-1)*pageSize);else e.currentTarget.value=String(1+Math.floor(page.offset/pageSize))}}/> of {Math.ceil(page.total/pageSize)}</label>}
          <small>Save this selection before changing pages.</small>
          <div className="pyq-links">
            {page.offset > 0 && <button type="button" className="sp-btn" disabled={busy} onClick={() => search(page.previousOffset)}>
              <ArrowLeft size={15}/>{page.globalIndex?"Previous results":"Previous papers"}
            </button>}
            {page.nextOffset !== null && <button type="button" className="sp-btn" disabled={busy} onClick={() => search(page.nextOffset!)}>
              {page.globalIndex?"Next results":"Search next papers"}<ArrowRight size={15}/>
            </button>}
          </div>
        </div>}
      </>}
    </div>
  </div>;
}
