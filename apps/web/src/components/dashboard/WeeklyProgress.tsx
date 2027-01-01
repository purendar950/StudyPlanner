import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, CalendarDays, ClipboardCheck, Clock3, Flame, Play, RotateCcw, Target } from "lucide-react";
import { loadDashboardActivity, type DashboardActivity } from "@/lib/dashboard-activity";
import { getDashboardResume } from "@/lib/dashboard-resume";
import { DashboardDialog } from "./DashboardDialog";
import { Glyph } from "./Catalog";

export function WeeklyProgress({ userId, target, targetUrl, openTarget, browse }: {
  userId: string; target: string; targetUrl?: string; openTarget: () => void; browse: () => void;
}) {
  const [data, setData] = useState<DashboardActivity>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [day, setDay] = useState("");
  useEffect(() => {
    let current: AbortController | undefined;
    async function refresh() {
      current?.abort();
      const request = current = new AbortController();
      const timer = window.setTimeout(() => {
        request.abort();
        setFailed(true);
      }, 20000);
      request.signal.addEventListener("abort", () => window.clearTimeout(timer), { once: true });
      setFailed(false);
      try {
        const result = await loadDashboardActivity(userId, request.signal);
        if (!request.signal.aborted) setData(result);
      } catch {
        if (!request.signal.aborted) setFailed(true);
      } finally {
        window.clearTimeout(timer);
      }
    }
    void refresh();
    const onShow = () => { if (!document.hidden) void refresh(); };
    const onRestore = (e: PageTransitionEvent) => { if (e.persisted) void refresh(); };
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("pageshow", onRestore);
    return () => {
      current?.abort();
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("pageshow", onRestore);
    };
  }, [userId, attempt]);

  if (!data && !failed) return <div className="dash-split dash-wait sp-loading" role="status" aria-label="Loading study progress">
    <div className="dash-panel"><i /><i /><i /></div><div className="dash-panel"><i /><i /><i /></div>
  </div>;

  const paused = data && !failed ? getDashboardResume(data.paused) : null;
  const peak = Math.max(1, ...data?.days.map(d => d.questions) ?? []);
  const accuracy = data?.accuracy == null ? "—" : data.accuracy + "%";
  const start = targetUrl
    ? <Link className="dash-primary" href={targetUrl}>Explore tests <ArrowRight size={15} /></Link>
    : <button className="dash-primary" onClick={browse}>Browse exams <ArrowRight size={15} /></button>;

  return <div className="dash-split">
    <section className="dash-panel dash-hero">
      {paused ? <div className="dash-hero-inner">
        <div className="dash-eyebrow"><i /> In progress</div>
        <h2 title={paused.title}>{paused.title}</h2>
        <div className="dash-meta">
          <span>{paused.subtitle}</span>
          {paused.secondsLeft != null && <span><Clock3 size={14} /> {Math.ceil(paused.secondsLeft / 60)} min left</span>}
        </div>
        {paused.total > 0 && <div className="dash-track">
          <div style={{width: Math.min(100, paused.answered / paused.total * 100) + "%"}} />
        </div>}
        <p>{paused.answered} {paused.total > 0 && "of " + paused.total} questions answered</p>
        <Link href={paused.href} className="dash-primary"><Play size={14} fill="currentColor" /> Resume test</Link>
      </div> : <div className="dash-hero-inner dash-intro">
        <div className="dash-eyebrow"><Target size={15} /> {target ? "Your target" : "Practice"}</div>
        <h2>{target || "Choose your exam"}</h2>
        <p>{targetUrl ? "Choose a mock test to start practising." : "Explore mock tests and previous papers."}</p>
        {start}
      </div>}
    </section>
    {failed || !data ? <section className="dash-panel dash-start">
      <h2>Weekly activity</h2><p role="alert">Couldn’t load your progress.</p>
      <button className="dash-subtle" onClick={() => setAttempt(n => n + 1)}><RotateCcw size={15} /> Retry</button>
    </section> : data.questions || data.streak || paused ?
      <section className="dash-panel dash-activity">
        <div className="dash-row">
          <h2>Weekly activity</h2>
          <button className="dash-streak" onClick={() => setDay("all")} title="Practice streak">
            <Flame size={15} /> {data.streak} {data.streak === 1 ? "day" : "days"}
          </button>
        </div>
        <div className="dash-totals">
          <strong>{data.questions.toLocaleString("en-IN")} <span>questions</span></strong><i />
          <strong>{accuracy} <span>accuracy</span></strong>
        </div>
        <div className="dash-chart">
          {data.days.map(d => <button key={d.date} aria-label={d.date + ", " + d.questions + " questions"} onClick={() => setDay(d.date)} title={d.questions + " questions"}>
            <span style={{ height: d.questions ? Math.max(d.questions / peak * 100, 3) + "%" : 0 }} /><small>{d.label}</small>
          </button>)}
        </div>
        {day && <DashboardDialog title="Weekly activity" close={() => setDay("")}>
          <p>Completed tests over the last seven days (IST). Accuracy is based on answered questions, including retakes.</p>
          {data.days.map(d => <div className={"dash-line" + (d.date === day ? " dash-highlight" : "")} key={d.date}>
            {new Date(d.date + "T00:00:00").toLocaleDateString("en-IN", {weekday:"long", day:"numeric", month:"short"})}
            <b>{d.questions} questions</b>
          </div>)}
          <Link href="/attempts" className="dash-subtle">My attempts <ArrowRight size={16} /></Link>
        </DashboardDialog>}
      </section> : <section className="dash-panel dash-start">
        <h2>Get started</h2>
        <button className="dash-line" onClick={openTarget}><Glyph icon={Target} tone="mint" /> {target ? "Your target exam" : "Choose your exam"} <ArrowRight size={16} /></button>
        <button className="dash-line" onClick={browse}><Glyph icon={ClipboardCheck} tone="lilac" /> Browse mock tests <ArrowRight size={16} /></button>
        <Link className="dash-line" href="/planner"><Glyph icon={CalendarDays} tone="blue" /> Plan a study session <ArrowRight size={16} /></Link>
      </section>}
  </div>;
}
