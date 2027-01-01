import { useState } from "react";
import Link from "next/link";
import { ArrowRight, ChevronRight, FileText, Languages, History, TrendingUp } from "lucide-react";
import { formatVisitAgo } from "@/lib/recent-tracker";
import { prefetchQuiz } from "@/lib/quiz-prefetch";
import { DashboardDialog } from "./DashboardDialog";
import { Glyph } from "./Catalog";
import type { HomeCatalog, PublicWhatsNewItem as Mock } from "./useHomeCatalog";

const tabs = ["New mocks", "Recent", "Most visited"] as const;

function groupMocks(items: Mock[]) {
  const groups = new Map<string, Mock[]>();
  for (const mock of items) {
    const key = [mock.board, mock.exam, mock.title.trim().toLowerCase()].join("/");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(mock);
  }
  return [...groups.values()];
}

function MockLink({ item, close }: { item: Mock; close: () => void }) {
  function prepare() {
    prefetchQuiz(item.id, "");
    try {
      sessionStorage.setItem("sp_test_preview", JSON.stringify({
        id: item.id, section: "", title: item.title, qs: item.qs || 0, marks: item.marks || 0,
        mins: parseInt(String(item.time || ""), 10) || 0,
      }));
    } catch { /* The test loads its own metadata. */ }
    close();
  }
  return <Link className="dash-line" href={"/test?id=" + encodeURIComponent(item.id) + "&run=cbt"} prefetch={false} onClick={prepare}>
    <span className="dash-copy"><b>{item.title}</b>
      <small>{[item.qs && item.qs + " questions", item.time, item.type === "paid" ? "Pro" : "Free"].filter(Boolean).join(" · ")}</small>
    </span>
    <ChevronRight size={16} />
  </Link>;
}

export function HomeFeed({ mocks, recent, frequent }: Pick<HomeCatalog, "mocks" | "recent" | "frequent">) {
  const [tab, setTab] = useState<typeof tabs[number]>("New mocks");
  const [expanded, setExpanded] = useState(false);
  const [selection, setSelection] = useState<Mock[]>([]);
  const latest = tab === "New mocks";
  const visits = tab === "Recent" ? recent : frequent;
  const groups = groupMocks(mocks || []);
  const more = latest ? groups.length > 2 : visits.length > 3;
  const close = () => setSelection([]);
  return <section>
    <div className="dash-tabs">
      {tabs.map(t => <button key={t} aria-pressed={t === tab} onClick={() => { setTab(t); setExpanded(false); }}>{t}</button>)}
    </div>
    <div className="dash-feed dash-panel">
      {latest ? !mocks ? <div className="sp-loading" role="status" aria-label="Loading new mocks"><i /><i /></div>
        : !groups.length ? <p>New mocks will appear here as they’re added.</p>
        : groups.slice(0, expanded ? groups.length : 2).map(group => {
          const first = group[0];
          return <button key={first.id} className="dash-line" onClick={() => setSelection(group)}>
            <Glyph icon={/synonym|english|vocab/i.test(first.title) ? Languages : FileText} tone="lilac" />
            <span className="dash-copy"><b>{first.title}</b>
              <small>{[first.board?.toUpperCase(), group.length > 1 ? group.length + " sets" : [
                first.qs && first.qs + " questions", first.time, first.type === "paid" && "Pro",
              ].filter(Boolean).join(" · ")].filter(Boolean).join(" · ")}</small>
            </span><ChevronRight size={16} />
          </button>;
        })
        : visits.length === 0 ? <p>{tab === "Recent" ? "Open a board or exam to see it here." : "Exams you visit often will appear here."}</p>
        : visits.slice(0, expanded ? visits.length : 3).map(item => <Link className="dash-line" href={item.href} key={item.href}>
          <Glyph icon={tab === "Recent" ? History : TrendingUp} tone="blue" />
          <span className="dash-copy"><b>{item.title}</b><small>{item.subtitle || item.board} · {formatVisitAgo(item.at)}</small></span>
          <ChevronRight size={16} />
        </Link>)}
      {more && <button className="dash-more" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
        {expanded ? "Show less" : latest ? "All new mocks (" + mocks!.length + ")" : "Show more"} <ArrowRight size={15} />
      </button>}
    </div>
    {selection.length > 0 && <DashboardDialog title="Choose a mock" close={close}>
      {selection.map(item => <MockLink key={item.id} item={item} close={close} />)}
      {selection[0].exam && <Link onClick={close} className="dash-subtle" href={"/exams/mocks?" + encodeURIComponent(selection[0].exam) + "&b=" + encodeURIComponent(selection[0].board || "ssc")}>
        Explore this series <ArrowRight size={16} />
      </Link>}
    </DashboardDialog>}
  </section>;
}
