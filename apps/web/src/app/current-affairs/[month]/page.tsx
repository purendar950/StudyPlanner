import Link from "next/link";
import { NovemberArchive } from "@/components/current-affairs/NovemberArchive";
import { notFound, redirect } from "next/navigation";
import { BLACKBOOK, editionCutoff, newsMonths } from "@/components/current-affairs/blackbook-links";
import { archive } from "@/data/current-affairs/monthly";
import { MonthlyCurrentAffairsClient } from "@/components/current-affairs/MonthlyCurrentAffairsClient";
import { headlineOf, parseEditionDate } from "@/components/current-affairs/monthly-utils";
import "@/components/current-affairs/monthly.css";

type Props = {
  params: Promise<{ month: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function getMonth(slug: string) {
  const entry = archive.find(m => m.key === slug);
  if (entry) return entry.data;
  if (slug === "november-2026") return null;
  const months = newsMonths(archive[archive.length - 1].iso, editionCutoff(Date.now()));
  if (months.some(month => month.key === slug)) redirect(BLACKBOOK + "/" + slug);
  notFound();
}

export async function generateMetadata({ params }: Props) {
  return { title: (getMonth((await params).month)?.month ?? "November 2026") + " Current Affairs | StudyPlanner" };
}

// Ordered source article IDs for the December highlights.
const decemberHighlights = [
  "j0z2cc", "ebhsd7", "ub6z4k", "aq6og9", "hbqb42", "54kiy8", "bbb724", "xzd5nr",
  "qas6s4", "bz52e4", "szuk3l", "guw5rt", "e3b8kq", "z7q3di", "rt9037", "dtnvre",
  "if1trl", "04sgmc", "u18bof", "gdttdl", "8yjcam", "bkcohf", "w5vrp9", "errhb5", "phdati",
];
export default async function MonthPage({ params, searchParams }: Props) {
  const { month } = await params;
  const data = getMonth(month);
  if (!data) return <NovemberArchive />;
  const path = "/current-affairs/" + month;
  const featured = month === "december-2026" ? decemberHighlights : [];
  const groups = data.topics.filter(t => t.items.length > 0).map(topic => ({
    ...topic,
    items: topic.items.map((item, index) => ({
      ...item, index, topic: topic.id, id: item.url.split("-").pop()!,
    })),
  }));
  const entries = groups.flatMap(group => group.items);
  const byId = new Map(entries.map(item => [item.id, item]));
  const highlights = featured.flatMap(id => byId.get(id) ?? []);
  const dates = [...new Set(entries.map(item => item.date))].sort(
    (a, b) => Number(parseEditionDate(a)) - Number(parseEditionDate(b))
  );

  const { read, mode } = await searchParams;
  const selected = typeof read === "string" ? byId.get(read) : undefined;
  if (selected || mode === "oneliner") {
    return <MonthlyCurrentAffairsClient key={selected?.id ?? "lines"} initialMonth={month}
      initialTopic={selected?.topic} initialIndex={selected?.index}
      initialMode={selected ? "detailed" : "oneliner"} />;
  }

  return (
    <div className="spca ca-digest">
      <nav className="spca-crumb"><Link href="/current-affairs">Current Affairs</Link> ›{" "}
        <Link href="/current-affairs/monthly">Monthly</Link> › {data.month}</nav>
      <header className="spca-head">
        <div>
          <h1>{data.month} Current Affairs</h1>
          <p className="spca-sub">{entries.length} updates from {dates.length} editions
            {" "}({dates[0]} – {dates[dates.length - 1]}) · {groups.length} topics</p>
        </div>
        <Link className="spca-btn" href={path + "?mode=oneliner"}>One-liners →</Link>
      </header>
      <section className="spca-mcard" id="topics">
        <h2>Topics</h2>
        <nav aria-label="Jump to topic">
          {groups.map(group => <a key={group.id} href={"#" + group.id}>
            {group.name}<small>{group.items.length} updates</small>
          </a>)}
        </nav>
      </section>
      {highlights.length > 0 && <section className="spca-mcard">
        <h2>Most important {highlights.length} of {data.month}</h2>
        <ol>{highlights.map(item => <li key={item.id}>
          <Link prefetch={false} href={path + "?read=" + item.id}>{headlineOf(item.summary)}</Link>
          <small> · {item.date}</small>
        </li>)}</ol>
      </section>}
      {groups.map(group => (
        <section key={group.id} id={group.id} className="spca-mcard">
          <h2>{group.name} · {data.month}</h2>
          <p className="spca-sub">{group.desc}</p>
          <ul>{group.items.map(item => <li key={item.id}>
            {item.summary}{" "}
            <Link prefetch={false} href={path + "?read=" + item.id}
              aria-label={"Read " + headlineOf(item.summary)}>Read</Link>
            <small> · {item.date}</small>
          </li>)}</ul>
          <div className="top">
            <Link prefetch={false} href={path + "?read=" + group.items[0].id}>
              Read all {group.items.length} updates in detail →
            </Link>
            <a href="#topics">↑ Topics</a>
          </div>
        </section>
      ))}
    </div>
  );
}
