import Link from "next/link";
import { BLACKBOOK, editionCalendar, editionLink } from "./blackbook-links";
import { getTopicMeta } from "./monthly-utils";

const base = BLACKBOOK + "/november-2026";
const path = "/current-affairs/november-2026";
const external = { target: "_blank", rel: "noopener noreferrer" };
const counts = {
  polity: 13, appointments: 9, economy: 9, schemes: 15, "reports-indices": 15,
  international: 23, "science-technology": 36, environment: 12, sports: 42,
  "awards-honours": 11, "art-culture": 12, "books-persons": 9, "places-in-news": 12,
  "important-days": 15,
};
const days = editionCalendar("2026-11-02", "2026-12-01");

export function NovemberActions() {
  return <>
    <Link className="spca-btn" href={path}>Month overview</Link>
    <Link className="spca-btn" href={path + "#topics"}>Read by topic</Link>
    <a className="spca-btn" href={base + "-one-liners"} {...external}>One-liners ↗</a>
    <Link className="spca-btn" href={path + "#editions"}>Day by day</Link>
    <a className="spca-btn" href={base + "-pdf-download-free"} {...external}>PDF · EN / हिन्दी ↗</a>
    <a className="spca-btn gold" href={base + "-monthly-test"} {...external}>Monthly test · 200 Q ↗</a>
  </>;
}

export function NovemberArchive() {
  return (
    <div className="spca ca-digest">
      <nav className="spca-crumb"><Link href="/current-affairs/monthly">Monthly</Link> › November 2026</nav>
      <header className="spca-head">
        <div>
          <h1>November 2026 Current Affairs</h1>
          <p className="spca-sub">233 updates · 14 topics · 30 editions · Links marked ↗ open on Blackbook.</p>
        </div>
        <div className="spca-ctrls"><NovemberActions /></div>
      </header>
      <section className="spca-mcard">
        <div className="top"><small>Polity · 4 November edition</small><a href={base + "/polity"} {...external}>Source ↗</a></div>
        <h2>India updates its civil aviation rules</h2>
        <p>The Bharatiya Vayuyan Niyam, 2026 replace the Aircraft Rules, 1937. The new rules take effect on <strong>1 January 2027</strong>.</p>
        <details><summary>Quick check · Which rules are being replaced?</summary>The Aircraft Rules, 1937.</details>
      </section>
      <section id="topics" className="spca-mcard">
        <h2>Read by topic</h2>
        <nav aria-label="November topics">
          {Object.entries(counts).map(([slug, count]) => {
            const topic = getTopicMeta(slug);
            return <a key={slug} href={base + "/" + slug} {...external}>
              {topic.icon} {topic.shortName} ↗<small>{count} updates</small>
            </a>;
          })}
        </nav>
      </section>
      <section id="editions" className="spca-mcard">
        <h2>Day by day</h2>
        <p className="spca-sub">Each edition covers the previous day’s news. The 1 December edition covers 30 November.</p>
        <nav aria-label="November editions" className="ca-edition-links">
          {days.map(day => <a key={day} className="spca-btn" href={editionLink(day)} {...external}>
            {Number(day.slice(-2))} {day.startsWith("2026-11") ? "Nov" : "Dec"} ↗
          </a>)}
        </nav>
      </section>
    </div>
  );
}
