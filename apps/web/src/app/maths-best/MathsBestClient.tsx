"use client";

import { useEffect, useState } from "react";
import { loadStudyBank } from "@/lib/study-bank";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { InterfacePickerModal } from "@/components/InterfacePickerModal";
import { BookOpen, ChevronRight, ListChecks } from "lucide-react";
import type { AssembledQuiz, QuizQuestion } from "@/lib/types";
import "@/components/current-affairs/monthly.css";
import "../maths-pyqs/maths-pyqs.css";

type BestChapterInfo = { name: string; slug: string; tests: number; questions: number };
type BestIndex = { title: string; subtitle: string; chapters: BestChapterInfo[] };
type BestTest = { id: string; name: string; sub?: string; count: number; ids: string[] };
type BestQ = { id: string; q: string; o: string[]; a: number; s?: string; chap?: string; sub?: string };
type BestChapter = { name: string; slug: string; tests: BestTest[]; questions: Record<string, BestQ> };

function countLabel(count: number, label: string) {
  return `${count} ${label}${count === 1 ? "" : "s"}`;
}

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function buildQuiz(title: string, section: string, questions: BestQ[]): AssembledQuiz {
  const list: QuizQuestion[] = questions.map((q, idx) => ({
    id: `mb_${idx + 1}`, quid: q.id, subject: "Quantitative Aptitude", topic: section,
    question: { en: q.q, hi: "" },
    option_1: { en: q.o[0] || "", hi: "" }, option_2: { en: q.o[1] || "", hi: "" },
    option_3: { en: q.o[2] || "", hi: "" }, option_4: { en: q.o[3] || "", hi: "" },
    answer: String(q.a + 1),
    solution_text: { en: q.s || "", hi: "" },
    correct_score: 2, negative_score: 0.5,
  }));
  return { meta: { id: "saved-custom", title, attemptsKey: "maths-best", type: "free",
    duration_seconds: Math.max(5, Math.round(list.length * 0.72)) * 60,
    section_order: [section], qualifying_sections: [], optional_subject: "" },
    sections: { [section]: list } };
}

export function MathsBestClient({ chapterName }: { chapterName?: string } = {}) {
  const router = useRouter();
  const [index, setIndex] = useState<BestIndex | null>(null);
  const [chapter, setChapter] = useState<BestChapter | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [picker, setPicker] = useState<{ title: string; section: string; questions: BestQ[] } | null>(null);
  const [launchError, setLaunchError] = useState("");
  const slug = chapterName ? slugify(chapterName) : "";

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(""); setPicker(null);
    const run = chapterName
      ? loadStudyBank<BestChapter>("ssc/best/" + slug, controller.signal).then(d => { setChapter(d); setIndex(null); })
      : loadStudyBank<BestIndex>("ssc/best/index", controller.signal).then(d => { setIndex(d); setChapter(null); });
    run.catch(e => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Failed to load."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [chapterName, slug]);

  function askTest(title: string, section: string, ids: string[]) {
    if (!chapter) return;
    const seen = new Set<string>();
    const questions = ids.filter(id => { if (seen.has(id) || !chapter.questions[id]) return false; seen.add(id); return true; })
      .map(id => chapter.questions[id]);
    if (!questions.length) return;
    setLaunchError("");
    setPicker({ title, section, questions });
  }

  const pickerModal = <>
    {launchError && <p className="mp-err" role="alert">{launchError}</p>}
    <InterfacePickerModal open={Boolean(picker)} title={picker?.title || ""}
      defaultMinutes={picker ? Math.max(5, Math.round(picker.questions.length * 0.72)) : 15}
      onClose={() => setPicker(null)}
      onConfirm={opts => {
        if (!picker) return;
        const payload = JSON.stringify(buildQuiz(picker.title, picker.section, picker.questions));
        try { sessionStorage.setItem("sp_saved_custom_quiz", payload); }
        catch { setPicker(null); setLaunchError("Couldn’t save this test in browser storage. Free up space or enable site storage and try again."); return; }
        try { sessionStorage.setItem("sp_test_preview", JSON.stringify({ id: "saved-custom", section: picker.section, title: picker.title, qs: picker.questions.length, marks: picker.questions.length * 2, mins: opts.mins || 0 })); } catch {}
        setPicker(null);
        const q = new URLSearchParams({ id: "saved-custom", run: opts.runMode, ak: "maths-best" });
        if (opts.iface === "tcs") q.set("interface", "tcs");
        if (opts.mins > 0) q.set("mins", String(opts.mins));
        router.push("/test?" + q.toString());
      }}
    />
  </>;

  if (!chapterName) {
    return <div className="spca">
      <header className="spca-head">
        <div><h1>SSC Maths Best Questions</h1><p className="spca-sub">{index?.subtitle || "CM 6.0 · Best TCS Questions Chapterwise Mocks"} · Answers and solutions included</p></div>
      </header>
      {loading && <p className="spca-sub">Loading chapters…</p>}
      {error && <p className="mp-err">{error}</p>}
      <nav className="mmh-nav-list mp-cards" aria-label="Maths chapters">
        {(index?.chapters || []).map(c => <Link key={c.slug} href={"/maths-best/" + c.slug} className="mmh-nav-card">
          <span className="mmh-ico-wrap mmh-ico-violet"><ListChecks size={19} /></span>
          <span className="mmh-nc-body"><span className="mmh-nc-title">{c.name.replace(/,(?=[A-Za-z])/g, ", ")}</span>
            <span className="mmh-nc-meta">{countLabel(c.tests, "mock set")} · {countLabel(c.questions, "question")}</span></span>
          <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
        </Link>)}
      </nav>
    </div>;
  }

  const tests = chapter?.tests || [];
  const qcount = tests.reduce((n, t) => n + t.count, 0);
  return <div className="spca">
    <nav className="spca-crumb"><Link href="/maths-best" className="spca-linkbtn">SSC Maths Best Questions</Link> › <b>{chapter?.name || chapterName}</b></nav>
    <header className="spca-head">
      <div><h1>{chapter?.name || chapterName}</h1><p className="spca-sub">{countLabel(tests.length, "mock set")} · {countLabel(qcount, "question")} · answers &amp; solutions included</p></div>
    </header>
    {loading && <p className="spca-sub">Loading questions…</p>}
    {error && <p className="mp-err">{error}</p>}
    <div className="mmh-nav-list mp-cards">
      {tests.map(t => (
        <button key={t.id} type="button" className="mmh-nav-card"
          onClick={() => askTest(t.name, chapter?.name || chapterName, t.ids)}>
          <span className="mmh-ico-wrap mmh-ico-emerald"><BookOpen size={19} /></span>
          <span className="mmh-nc-body">
            <span className="mmh-nc-title">{t.name}</span>
            <span className="mmh-nc-meta">{t.sub ? t.sub + " · " : ""}{countLabel(t.count, "question")} · {Math.max(5, Math.round(t.count * 0.72))} min</span>
          </span>
          <span className="mmh-nc-chev"><ChevronRight size={18} /></span>
        </button>
      ))}
    </div>
    {pickerModal}
  </div>;
}
