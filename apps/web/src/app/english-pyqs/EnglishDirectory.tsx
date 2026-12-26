import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeftRight, AudioLines, BookA, BookMarked, BookOpen, BookOpenText, ChevronRight,
  FileText, ListChecks, ListOrdered, MessagesSquare, PenLine, PencilLine, Quote,
  Repeat2, ScanSearch, SpellCheck, TextCursorInput,
} from "lucide-react";
import manifest from "../../../public/english-pyqs/manifest.json";
import "@/components/current-affairs/monthly.css";
import "./english-pyqs.css";

const sections: Record<string, { icon: typeof BookOpen; tone: string }> = {
  vocabulary: { icon: BookOpen, tone: "violet" },
  grammar: { icon: PenLine, tone: "blue" },
  comprehension: { icon: FileText, tone: "emerald" },
};

const topicIcons: Record<string, typeof BookOpen> = {
  ows: BookA, idioms: Quote, sa: ArrowLeftRight, spelling: SpellCheck, homonyms: AudioLines,
  "error-spotting": ScanSearch, "sentence-improvement": PencilLine, "fill-in-the-blanks": TextCursorInput,
  "active-and-passive-voice": Repeat2, "direct-and-indirect-speech": MessagesSquare,
  "vocab-based-pyqs": BookMarked, rc: BookOpenText, cloze: ListChecks, pj: ListOrdered,
};

const count = new Intl.NumberFormat("en-IN");

// Render the directory from the small index. Only a question page needs a question file.
export function EnglishDirectory({ category }: { category?: string }) {
  const selected = manifest.categories.find(c => c.id === category);
  if (category && !selected) notFound();
  const visible = selected ? [selected] : manifest.categories;
  const topics = visible.flatMap(section => section.subs.map(topic => ({ section, topic })));

  return (
    <div className="spca ep-bank">
      {selected && (
        <nav aria-label="Breadcrumb" className="spca-crumb">
          <Link href="/english-pyqs" className="spca-linkbtn">English PYQs</Link>
          <ChevronRight size={14} aria-hidden="true" />
          <b aria-current="page">{selected.name}</b>
        </nav>
      )}
      <header className="spca-head">
        <div>
          <h1>{selected?.name ?? "English PYQs Question Bank"}</h1>
          <p className="spca-sub">
            <strong>{count.format(selected?.count ?? manifest.total)} PYQs</strong> with answers and solutions
          </p>
        </div>
      </header>
      {!selected && (
        <nav aria-label="English sections" className="mmh-nav-list ep-sections">
          {manifest.categories.map(section => {
            const { icon: Icon, tone } = sections[section.id] ?? sections.vocabulary;
            return (
              <Link key={section.id} href={"/english-pyqs/" + section.id}
                className={"mmh-nav-card ep-section ep-" + tone}>
                <span className={"mmh-ico-wrap mmh-ico-" + tone}><Icon size={23} aria-hidden="true" /></span>
                <span className="mmh-nc-body">
                  <span className="mmh-nc-title">{section.name}</span>
                  <span className="mmh-nc-meta">{count.format(section.count)} PYQs · {section.subs.length} topics</span>
                </span>
                <ChevronRight className="mmh-nc-chev" size={19} aria-hidden="true" />
              </Link>
            );
          })}
        </nav>
      )}
      <h2 className="mmh-rc-hdr ep-list-title" id="ep-topics">
        {selected ? "Topics" : "All topics"} ({topics.length})
      </h2>
      <nav aria-labelledby="ep-topics" className="mmh-nav-list ep-topics">
        {topics.map(({ section, topic }) => {
          const Icon = topicIcons[topic.id] ?? BookOpen;
          const tone = sections[section.id]?.tone ?? "violet";
          return (
            <Link key={section.id + "/" + topic.id} className="mmh-nav-card"
              href={"/english-pyqs/" + section.id + "/" + topic.id} prefetch={false}>
              <span className={"mmh-ico-wrap mmh-ico-" + tone}><Icon size={19} aria-hidden="true" /></span>
              <span className="mmh-nc-body">
                <span className="mmh-nc-title">{topic.title}</span>
                <span className="mmh-nc-meta">{!selected && section.name + " · "}{count.format(topic.count)} PYQs</span>
              </span>
              <ChevronRight className="mmh-nc-chev" size={18} aria-hidden="true" />
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
