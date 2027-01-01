"use client";

import { useEffect, useState } from "react";
import { loadStudyBank } from "@/lib/study-bank";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { InterfacePickerModal } from "@/components/InterfacePickerModal";
import { PageSkeleton } from "@/components/PageSkeleton";
import { MockListSkeleton } from "./MockListSkeleton";
import { MockCards, testMinutes, type BestTest } from "./MockCards";
import { spStore } from "@/lib/sp-store";
import { getLocalProfile } from "@/lib/supabase";
import { readSetAttempt, type LaunchOptions } from "@/lib/maths-best";
import { ChevronRight, ListChecks } from "lucide-react";
import type { AssembledQuiz, QuizQuestion } from "@/lib/types";
import "@/components/current-affairs/monthly.css";
import "../maths-pyqs/maths-pyqs.css";

type BestChapterInfo = { name: string; slug: string; tests: number; questions: number };
type BestIndex = { title: string; subtitle: string; chapters: BestChapterInfo[] };
type BankTest = Omit<BestTest, "set" | "attempt">;
type BestQ = { id: string; q: string; o: string[]; a: number; s?: string; chap?: string; sub?: string };
type BestChapter = { name: string; slug: string; tests: BankTest[]; questions: Record<string, BestQ> };

function countLabel(count: number, label: string) {
  return `${count} ${label}${count === 1 ? "" : "s"}`;
}

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function pendingTitle(slug: string) {
  switch (slug) {
    case "profit-loss": return "Profit & Loss";
    case "time-work": return "Time & Work";
    case "ratio-proportion": return "Ratio & Proportion";
    case "height-distance": return "Height & Distance";
    case "hcf-lcm": return "HCF & LCM";
    case "d-i": return "Data Interpretation";
    default: return slug.replace(/-/g, " ").replace(/\b[a-z]/g, c => c.toUpperCase());
  }
}

type Selection = { test: BestTest; section: string; questions: BestQ[] };

function buildQuiz({ test, section, questions }: Selection): AssembledQuiz {
  const list: QuizQuestion[] = questions.map((q, idx) => ({
    id: `mb_${idx + 1}`, quid: q.id, subject: "Quantitative Aptitude", topic: section,
    question: { en: q.q, hi: "" },
    option_1: { en: q.o[0] || "", hi: "" }, option_2: { en: q.o[1] || "", hi: "" },
    option_3: { en: q.o[2] || "", hi: "" }, option_4: { en: q.o[3] || "", hi: "" },
    answer: String(q.a + 1),
    solution_text: { en: q.s || "", hi: "" },
    correct_score: 2, negative_score: 0.5,
  }));
  return { meta: { id: "saved-custom", title: test.name, mathsBestSet: test.set, attemptsKey: "maths-best", type: "paid",
    duration_seconds: testMinutes(list.length) * 60,
    section_order: [section], qualifying_sections: [], optional_subject: "" },
    sections: { [section]: list } };
}

export function MathsBestClient({ chapterName }: { chapterName?: string } = {}) {
  const router = useRouter();
  const [index, setIndex] = useState<BestIndex | null>(null);
  const [chapter, setChapter] = useState<(Omit<BestChapter, "tests"> & { tests: BestTest[] }) | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [picker, setPicker] = useState<Selection | null>(null);
  const [launchError, setLaunchError] = useState("");
  const slug = chapterName ? slugify(chapterName) : "";

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(""); setPicker(null); setLaunchError(""); setChapter(null); setIndex(null);
    const run = chapterName
      ? Promise.all([loadStudyBank<BestChapter>("ssc/best/" + slug, controller.signal), spStore.ready]).then(([data]) => {
          if (controller.signal.aborted) return;
          const user = getLocalProfile()?.username || "Guest";
          const tests = data.tests.map(t => {
            const set = slug + ":" + t.id;
            const ids = [...new Set(t.ids)].filter(id => data.questions[id]);
            return { ...t, set, ids, count: ids.length, attempt: readSetAttempt(user, set) };
          });
          setChapter({ ...data, tests });
        })
      : loadStudyBank<BestIndex>("ssc/best/index", controller.signal).then(d => { if (!controller.signal.aborted) setIndex(d); });
    run.catch(e => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Failed to load."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [chapterName, slug, attempt]);

  function launch(selection: Selection, opts: LaunchOptions, action: "start" | "resume" | "analysis") {
    const { test, questions } = selection;
    const q = new URLSearchParams({ id: "saved-custom", run: opts.runMode, ak: "maths-best", mathsSet: test.set });
    if (opts.iface === "tcs") q.set("interface", "tcs");
    if (opts.mins > 0) q.set("mins", String(opts.mins));
    if (action === "analysis") q.set("view", "analysis");
    else if (action === "resume") q.set("resume", "1");
    else if (test.attempt) q.set("mode", "reattempt");
    setPicker(null);
    try {
      sessionStorage.setItem("sp_saved_custom_quiz", JSON.stringify(buildQuiz(selection)));
    } catch {
      setLaunchError("Couldn’t save this test in browser storage. Free up space or enable site storage and try again.");
      return;
    }
    try {
      sessionStorage.setItem("sp_test_preview", JSON.stringify({
        id: "saved-custom", mathsBestSet: test.set, title: test.name, qs: questions.length, marks: questions.length * 2,
        mins: opts.mins || testMinutes(questions.length),
      }));
    } catch { /* The preview is optional. */ }
    router.push("/test?" + q.toString());
  }

  function select(test: BestTest, review = false) {
    if (!chapter) return;
    if (!test.count) { setLaunchError("This mock has no available questions."); return; }
    setLaunchError("");
    const selection = { test, section: chapter.name, questions: test.ids.map(id => chapter.questions[id]) };
    if (review) launch(selection, { iface: "ediquity", runMode: "cbt", mins: 0 }, "analysis");
    else if (test.attempt && "resume" in test.attempt) launch(selection, test.attempt.resume, "resume");
    else setPicker(selection);
  }

  const failure = error && <p className="mp-err" role="alert">
    {error} <button type="button" className="sp-btn" onClick={() => setAttempt(n => n + 1)}>Retry</button>
  </p>;

  if (!chapterName) {
    return <div className="spca">
      <header className="spca-head">
        <div>
          <h1>SSC Maths Best Questions</h1>
          {index && <p className="spca-sub">{index.subtitle || "CM 6.0 · Best TCS Questions Chapterwise Mocks"} · Answers and solutions included</p>}
        </div>
      </header>
      {loading && <PageSkeleton inline title="chapters" />}
      {failure}
      {index && <nav className="mmh-nav-list mp-cards" aria-label="Maths chapters">
        {index.chapters.map(c => <Link key={c.slug} href={"/maths-best/" + c.slug} className="mmh-nav-card">
          <span className="mmh-ico-wrap mmh-ico-violet"><ListChecks size={19} /></span>
          <span className="mmh-nc-body"><span className="mmh-nc-title">{c.name.replace(/,(?=[A-Za-z])/g, ", ")}</span>
            <span className="mmh-nc-meta">{countLabel(c.tests, "mock set")} · {countLabel(c.questions, "question")}</span></span>
          <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
        </Link>)}
      </nav>}
    </div>;
  }

  const title = chapter?.name || pendingTitle(slug);
  const tests = chapter?.tests || [];
  const qcount = tests.reduce((n, t) => n + t.count, 0);
  return <div className="spca">
    <nav className="spca-crumb"><Link href="/maths-best" className="spca-linkbtn">SSC Maths Best Questions</Link> › <b>{title}</b></nav>
    <header className="spca-head">
      <div><h1>{title}</h1>
        {chapter && <p className="spca-sub">{countLabel(tests.length, "mock set")} · {countLabel(qcount, "question")} · answers &amp; solutions included</p>}
      </div>
    </header>
    {loading && <MockListSkeleton />}
    {failure}
    {launchError && <p className="mp-err" role="alert">{launchError}</p>}
    {chapter && (tests.length
      ? <MockCards tests={tests} onStart={test => select(test)} onReview={test => select(test, true)} />
      : <p className="spca-sub">No mocks available for this chapter yet.</p>)}
    <InterfacePickerModal open={Boolean(picker)} title={picker?.test.name || ""}
      defaultMinutes={picker ? testMinutes(picker.questions.length) : 15}
      onClose={() => setPicker(null)}
      onConfirm={opts => { if (picker) launch(picker, opts, "start"); }}
    />
  </div>;
}
