"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import oct from "@/data/current-affairs/monthly/october-2026.json";
import "./monthly.css";

type Item = { date: string; summary: string; url: string };
type Topic = { id: string; name: string; count: number; desc: string; items: Item[] };

const MONTHS = [
  { key: "december-2026", label: "December 2026", read: 2, total: 201, ready: false },
  { key: "november-2026", label: "November 2026", read: 1, total: 233, ready: false },
  { key: "october-2026", label: "October 2026", read: 3, total: oct.total, ready: true },
];

const SUBNAV = ["CA Home", "Today", "Daily", "Quizzes", "Monthly", "PDFs", "Special Notes", "Saved"];

const DAYS: { n: number; w: string; gold?: boolean; today?: boolean }[] = [
  { n: 8, w: "Dec", gold: true }, { n: 9, w: "Wed" }, { n: 10, w: "Thu" }, { n: 11, w: "Fri" },
  { n: 12, w: "Sat" }, { n: 13, w: "Sun" }, { n: 14, w: "Mon" }, { n: 15, w: "Tue" },
  { n: 16, w: "Wed" }, { n: 17, w: "Thu" }, { n: 18, w: "Fri" }, { n: 19, w: "Sat" },
  { n: 20, w: "Sun" }, { n: 21, w: "Mon" }, { n: 22, w: "Tue" }, { n: 23, w: "Wed" },
  { n: 24, w: "Thu" }, { n: 25, w: "Today", today: true },
];

function rich(s: string) {
  let out = s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/(\d+(?:\.\d+)?%)/g, "<b>$1</b>")
    .replace(/\b(\d+)(st|nd|rd|th)\b/g, "<b>$1$2</b>");
  const m = out.match(/^([^,:(]{18,70})(,| \()/);
  if (m) out = out.replace(m[1], "<b>" + m[1] + "</b>");
  return out;
}
function oneLine(s: string) {
  const m = s.match(/^[^.;]{25,175}[.;]/);
  return m ? m[0].trim() : s.slice(0, 150) + "…";
}
function fireOf(s: string) { return s.length > 260 ? 3 : s.length > 170 ? 2 : 1; }
function shortDate(d: string) {
  const [dd, mon] = d.split(" ");
  return dd + " " + mon.slice(0, 3);
}

export function MonthlyCurrentAffairsClient({ embedded = false }: { embedded?: boolean } = {}) {
  const topics = oct.topics as Topic[];
  const [view, setView] = useState<"hub" | "month" | "article">("hub");
  const [active, setActive] = useState("t-polity");
  const [mode, setMode] = useState<"detailed" | "oneliner">("oneliner");
  const [item, setItem] = useState<{ t: Topic; it: Item; idx: number } | null>(null);

  const topic = useMemo(() => topics.find((t) => t.id === active) || topics[0], [topics, active]);
  const topicIdx = topics.findIndex((t) => t.id === topic.id) + 1;

  function openArticle(t: Topic, it: Item, idx: number) {
    setItem({ t, it, idx });
    setView("article");
  }

  return (
    <div className="spca">
      {!embedded && <div className="spca-subnav">
        <button className="spca-tab" onClick={() => setView("hub")}>CA Home</button>
        {SUBNAV.slice(1).map((s) => (
          <button key={s} className={"spca-tab" + (s === "Monthly" ? " on" : "")} onClick={() => setView("hub")}>
            {s}
          </button>
        ))}
        <div className="spca-right">
          <span className="spca-pill">Weekly test open · 50 Q</span>
          <span className="spca-pill">🔍</span>
          <span className="spca-pill">EN · हिं</span>
        </div>
      </div>}
      {!embedded && <div className="spca-strip">
        {DAYS.map((d) => (
          <div key={d.n} className={"spca-day" + (d.gold ? " gold" : "") + (d.today ? " today" : "")}>
            <b>{d.n}</b><span>{d.w}</span>
          </div>
        ))}
      </div>}
      {view === "hub" && (
        <div>
          <div className="spca-crumb"><b>CA Home</b> › Monthly</div>
          <div className="spca-head"><h1>Monthly</h1></div>
          <p className="spca-sub">Every month by topic, its PDF and its test</p>
          <div style={{ marginTop: 16 }}>
            {MONTHS.map((m) => (
              <div key={m.key} className="spca-mcard">
                <div className="top"><h2>{m.label}</h2><span className="rd">{m.read}/{m.total} read</span></div>
                <div className="bar"><i style={{ width: m.total ? Math.max(1, (m.read / m.total) * 100) + "%" : "0%" }} /></div>
                <div className="btns">
                  <button className="spca-btn" disabled={!m.ready} onClick={() => m.ready && setView("month")}>Read by topic</button>
                  <button className="spca-btn" disabled={!m.ready} onClick={() => m.ready && setView("month")}>Day by day</button>
                  <button className="spca-btn" disabled={!m.ready}>PDF ▾</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {view === "month" && (
        <div>
          <div className="spca-crumb"><a href="#" onClick={(e) => { e.preventDefault(); setView("hub"); }}>CA Home</a> › October 2026</div>
          <div className="spca-head">
            <div>
              <h1>October 2026</h1>
              <p className="spca-sub">352 updates by topic · read here, download the PDF, or test yourself · <a href="#" onClick={(e) => e.preventDefault()}>Day by day ›</a></p>
            </div>
            <div className="spca-ctrls">
              <div className="spca-seg">
                <button className={mode === "detailed" ? "on" : ""} onClick={() => setMode("detailed")}>Detailed</button>
                <button className={mode === "oneliner" ? "on" : ""} onClick={() => setMode("oneliner")}>One-liner</button>
              </div>
              <button className="spca-btn">↓ PDF English</button>
              <button className="spca-btn">↓ PDF हिंदी</button>
              <Link className="spca-btn gold" href="/current-affairs">Monthly test · 100 Q</Link>
            </div>
          </div>
          <div className="spca-prog"><div className="track"><i /></div><span><b>1%</b> read</span></div>
          <div className="spca-sechead">
            <span className="sec">{topicIdx} · {topic.name}</span>
            <span className="st"><b>{topic.name}: 1/{topic.count} read</b> · list ›</span>
          </div>
          <div className="spca-grid">
            <section className="spca-feed">
              <div className="spca-fhead">
                <span className={"m" + (mode === "detailed" ? " on" : "")}>NEWS<small>OF</small></span>
                <span className={"m" + (mode === "oneliner" ? " on" : "")}>ONE-LINER</span>
                <span style={{ textAlign: "right" }}>🔥</span>
              </div>
              {topic.items.map((it, i) => (
                <div key={i} className="spca-row" onClick={() => openArticle(topic, it, i + 1)}>
                  <span className="dt">{shortDate(it.date)}</span>
                  <span className="tx" dangerouslySetInnerHTML={{ __html: mode === "detailed" ? rich(it.summary) : oneLine(it.summary) }} />
                  <span className="fx">🔥<span>{fireOf(it.summary)}x</span></span>
                </div>
              ))}
            </section>
            <aside className="spca-rail">
              <h3>Topics</h3>
              {topics.map((t) => (
                <div key={t.id} className={"spca-t" + (t.id === topic.id ? " on" : "")} onClick={() => setActive(t.id)}>
                  <span className="n">{t.name}</span><span className="c">{t.id === topic.id ? 1 : 0}/{t.count}</span>
                </div>
              ))}
            </aside>
          </div>
        </div>
      )}
      {view === "article" && item && (
        <div>
          <button className="spca-back" onClick={() => setView("month")}>← Back to {item.t.name}</button>
          <article className="spca-art">
            <div className="meta">
              <span>News of {item.it.date} · {item.it.date.split(" ")[0]} {item.it.date.split(" ")[1]} edition</span>
              <span>Update {item.idx} of {item.t.count} in {item.t.name}</span>
            </div>
            <div className="chips">
              <span className="spca-chip">{item.t.name} · 🔥 {fireOf(item.it.summary)}x Important</span>
              <span style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
                <button className="spca-btn">⚙</button>
                <button className="spca-btn">🔖 Save</button>
                <button className="spca-btn">↗ Share</button>
              </span>
            </div>
            <h1>{item.it.summary.split(/(?<=\.)\s/)[0]}</h1>
            <div className="body" dangerouslySetInnerHTML={{ __html: rich(item.it.summary) }} />
            <div className="spca-box">
              <h4>Remember for the exam</h4>
              <ul>{item.it.summary.split(/(?<=[.])\s+/).map((s, i) => <li key={i} dangerouslySetInnerHTML={{ __html: rich(s) }} />)}</ul>
            </div>
            <div className="spca-duo">
              <div className="spca-box">
                <h4>Background · Connect to static GK</h4>
                <p style={{ fontSize: 13, lineHeight: 1.6, margin: 0 }}>{item.t.desc || "Link this update to the static-GK topic it belongs to."}</p>
              </div>
              <div className="spca-box">
                <h4>How it can be asked</h4>
                <ul><li>Which report/index does this update relate to?</li><li>Which body published it, and on what date?</li></ul>
              </div>
            </div>
          </article>
        </div>
      )}
    </div>
  );
}
