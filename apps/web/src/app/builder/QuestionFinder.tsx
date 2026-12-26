import { useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Bookmark, Check, ChevronDown, Play, Search, Sparkles } from "lucide-react";
import { apiJson } from "@/lib/api";
import { callAiChat, getActiveBuiltinId, getActiveProvider, loadAiConfig } from "@/lib/ai-client";
import type { QuizQuestion } from "@/lib/types";
import { MathText, pickImg, pickLang, pickQuestionHtml } from "@/components/MathText";

type Exam = { id: string; label: string };
type Mode = "similar" | "exact";
type Hit = QuizQuestion & {
  matchType: "exact" | "similar";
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
    search: { exams: string[]; years: string[]; offset: number; previousOffset: number; nextOffset: number | null; batchSize: number; missingPacks: number };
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
          Q{index} <span>{hit.matchType === "exact" ? "Exact wording" : "Similar"}</span>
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
  const aiEnabled = mode === "similar" && useAi;

  function select(ids: string[]) {
    setSelection(ids);
    setSavedId("");
  }
  function reset() {
    setResult(null);
    select([]);
    setError("");
  }
  async function search(offset?: number) {
    if (busy || query.trim().length < 2) return;
    setError("");
    onBusy(true);
    try {
      let concepts = offset === undefined ? [] : terms;
      if (offset === undefined && aiEnabled) {
        setStatus("Finding related wording…");
        concepts = await expandSearch(query.trim());
      }
      setStatus("Searching papers…");
      const res = await apiJson<SearchResult>("/builder/find", {
        method: "POST", body: JSON.stringify({ query: query.trim(), mode, exam, year, concepts, offset: offset || 0 }),
      });
      setTerms(concepts);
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
        <h2><Search size={21}/>Find a question</h2>
        <p>Paste a fragment or describe the problem in English or Hindi.</p>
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
              {(["similar","exact"] as const).map(m => <button key={m} type="button" disabled={busy}
                aria-pressed={mode === m} onClick={() => { reset(); setMode(m); }}>
                {m === "exact" ? "Exact wording" : "Similar type"}
              </button>)}
            </div>
            <button className="pyq-action" type="submit" disabled={busy || query.trim().length < 2}>
              <Search size={16}/>{busy && !result ? "Searching…" : "Search PYQs"}
            </button>
          </div>
        </div>
        <div className="pyq-samples">
          {samples[mode].map(sample => <button type="button" key={sample} disabled={busy} onClick={() => {
            reset(); setQuery(sample); field.current?.focus();
          }}>{sample}</button>)}
        </div>
      </section>
      <section className="sp-card pyq-box pyq-find-scope">
        <h2>Search filters</h2>
        <label>Exam<select disabled={busy} value={exam} onChange={e => { reset(); setExam(e.target.value); }}>
          <option value="">All exams</option>{exams.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}
        </select></label>
        <label>Year<select disabled={busy} value={year} onChange={e => { reset(); setYear(e.target.value); }}>
          <option value="">All years</option>{years.map(x => <option key={x}>{x}</option>)}
        </select></label>
        {mode === "similar" ? <div>
          <label className="pyq-check"><input type="checkbox" disabled={busy} checked={useAi} onChange={e => {
            reset(); setUseAi(e.target.checked);
          }}/><Sparkles size={15}/>AI search</label>
          <small>{useAi ? `Sends your description to ${aiLabel} for related phrases.` : "Search with keywords only."}</small>
        </div> : <small>Matches consecutive words in a question. AI is off.</small>}
      </section>
    </form>
    <div ref={results} className="pyq-find-results" aria-busy={busy}>
      {error && <div role="alert" className="pyq-error">{error}</div>}
      {status && <p role="status">{status}</p>}
      {result && report && page && <>
        <div className="pyq-between">
          <h2>{hits.length === 0 ? "No matches in this batch" : hits.length === 1 ? "1 matching question" : `${hits.length} matching questions`}</h2>
          {hits.length > 0 && <div className="pyq-years">
            <button type="button" aria-pressed={lang === "en"} onClick={() => setLang("en")}>English</button>
            <button type="button" aria-pressed={lang === "hi"} onClick={() => setLang("hi")}>हिन्दी</button>
          </div>}
        </div>
        <p>
          {[...page.exams.map(nameFor), ...page.years].map(t => t + " · ")}
          {page.batchSize ? `Papers ${page.offset + 1}–${page.offset + page.batchSize} of ${report.totalTestsMatched.toLocaleString("en-IN")} candidates` : "No candidate papers in this selection"}
          {page.batchSize > 0 && ` · ${report.totalTestsScanned} loaded`}
          {report.totalPoolMatched > hits.length && ` · Showing the best ${hits.length} of ${report.totalPoolMatched} matches`}
          {page.missingPacks > 0 && ` · ${page.missingPacks} question packs unavailable`}
          {report.lockedTestsCount > 0 && " · Pass restrictions apply"}
        </p>
        {aiEnabled && <p>{terms.length ? "Related phrases · " + terms.join(" · ") : "AI suggested no usable phrases. Searched with keywords."}</p>}
        {!hits.length && <p>Try a shorter phrase or change the exam or year.</p>}
        {hits.length > 0 && <div className="pyq-between pyq-find-actions">
          <button type="button" className="pyq-link" disabled={busy} onClick={() => select(selection.length === hits.length ? [] : hits.map(h => h.id))}>
            {selection.length === hits.length ? "Clear selection" : "Select all"}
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
        {hits.map((q,i) => <QuestionCard key={`${page.offset}-${q.id}`} hit={q} lang={lang} index={i+1} exam={nameFor(q.sourceExam)}
          checked={selection.includes(q.id)} onToggle={() => {
            if (!busy) select(selection.includes(q.id) ? selection.filter(x => x !== q.id) : [...selection,q.id]);
          }}/>)}
        {(page.offset > 0 || page.nextOffset !== null) && <div className="pyq-between pyq-find-pager">
          <small>Changing batches clears your selection. Save a test to keep it.</small>
          <div className="pyq-links">
            {page.offset > 0 && <button type="button" className="sp-btn" disabled={busy} onClick={() => search(page.previousOffset)}>
              <ArrowLeft size={15}/>Previous papers
            </button>}
            {page.nextOffset !== null && <button type="button" className="sp-btn" disabled={busy} onClick={() => search(page.nextOffset!)}>
              Search next papers<ArrowRight size={15}/>
            </button>}
          </div>
        </div>}
      </>}
    </div>
  </div>;
}
