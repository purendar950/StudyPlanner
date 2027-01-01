import { useState } from "react";
import Link from "next/link";
import {
  ArrowDown, ArrowRight, ArrowUp, BookOpen, BookOpenText, BriefcaseBusiness, Calculator, Check, ChevronRight,
  Compass, Globe2, GraduationCap, Landmark, Languages, LayoutGrid, LockKeyhole, Map, Monitor, Search,
  Shield, SlidersHorizontal, TrainFront, Trophy, Zap, type LucideIcon,
} from "lucide-react";
import { apiJson } from "@/lib/api";
import type { FeaturedCardItem, ServerBoardExamItem, ServerBoardSummary } from "@/lib/catalog-server";
import { loadBoardNodesBundle } from "@/lib/catalog-bundles";
import { TARGET_EXAM_OPTIONS } from "@/lib/constants/onboarding";
import { getLocalProfile, saveLocalProfile } from "@/lib/supabase";
import { DashboardDialog } from "./DashboardDialog";
import type { HomeCatalog } from "./useHomeCatalog";

const shortcuts: Record<string, [string, string, LucideIcon, string]> = {
  "current-affairs-2026-tool": ["Current Affairs", "Daily & monthly quizzes", Globe2, "mint"],
  "maths-pyqs-tool": ["Maths PYQs", "SSC & Railway", Calculator, "blue"],
  "english-pyqs-tool": ["English PYQs", "Grammar & vocabulary", BookOpenText, "lilac"],
  "general-awareness-tool": ["General Awareness", "Nine subjects", Compass, "cyan"],
  "vocab-matrix": ["Vocab Matrix", "Words & flashcards", BookOpen, "lilac"],
  "calculations-practice": ["Speed Maths", "Calculation drills", Zap, "yellow"],
  "atoz-v": ["A–Z Vocabulary", "Synonyms & substitutions", Languages, "rose"],
  "maths-best-tool": ["Maths Best", "Chapter-wise mocks", Trophy, "yellow"],
};
const boardLabels: Record<string, [string, LucideIcon, string]> = {
  ssc: ["SSC Exams", Landmark, "lilac"],
  railway: ["Railway Exams", TrainFront, "blue"],
  ib: ["IB Exams", Shield, "mint"],
  dsssb: ["DSSSB Exams", BriefcaseBusiness, "yellow"],
  cop: ["Computer Operator", Monitor, "cyan"],
  state: ["State Exams", Map, "grey"],
};

export function Glyph({ icon: Icon, tone }: { icon: LucideIcon; tone: string }) {
  return <span aria-hidden className={"dash-ico dash-" + tone}><Icon size={21} strokeWidth={1.9} /></span>;
}

export function examUrl(item: ServerBoardExamItem) {
  return "/exams/mocks?" + encodeURIComponent(item.id) + "&b=" + encodeURIComponent(item.boardId || "ssc");
}

function ExamLink({ exam, close }: { exam: ServerBoardExamItem; close: () => void }) {
  const prefetch = () => void loadBoardNodesBundle(exam.boardId || "ssc");
  const content = <span className="dash-copy"><b>{exam.title}</b><small>{exam.comingSoon ? "Coming soon" : exam.subtitle}</small></span>;
  return exam.comingSoon
    ? <button className="dash-line" disabled>{content}<LockKeyhole size={16} /></button>
    : <Link className="dash-line" href={examUrl(exam)} onPointerEnter={prefetch} onFocus={prefetch} onClick={close}>
        {content}<ChevronRight size={16} />
      </Link>;
}

function Board({ board, close }: { board: ServerBoardSummary; close?: () => void }) {
  const [title, icon, tone] = boardLabels[board.id] || [board.title, Landmark, "blue"];
  const count = board.examCount;
  const content = <>
    {board.logo ? <img className="dash-ico" width="42" height="42" src={board.logo} alt="" /> : <Glyph icon={icon} tone={tone} />}
    <span className="dash-copy">
      <b>{title.toLowerCase() === board.title.toLowerCase() ? title : board.title}</b>
      <small>{board.comingSoon ? "Coming soon" : count ? count + (count === 1 ? " exam" : " exams") : board.subtitle}</small>
    </span>
    {board.comingSoon ? <LockKeyhole size={15} /> : <ChevronRight size={16} />}
  </>;
  return board.comingSoon
    ? <button className="dash-panel dash-tile" disabled>{content}</button>
    : <Link className="dash-panel dash-tile" href={"/exams?b=" + encodeURIComponent(board.id)} onClick={close}>{content}</Link>;
}

export function ExamBoards({ boards, browse }: { boards: ServerBoardSummary[]; browse: () => void }) {
  return <section>
    <div className="dash-row">
      <h2>Exam boards</h2><button className="dash-subtle" onClick={browse}>Browse all <ArrowRight size={15} /></button>
    </div>
    <div className="dash-boards">{boards.map(b => <Board key={b.id} board={b} />)}</div>
  </section>;
}

function toolInfo(card: FeaturedCardItem): [string, string, LucideIcon, string] {
  return shortcuts[card.id] || [card.title, card.subtitle, LayoutGrid, "mint"];
}

function Tool({ card, close }: { card: FeaturedCardItem; close?: () => void }) {
  const [name, info, icon, tone] = toolInfo(card);
  const content = <>
    <Glyph icon={icon} tone={tone} />
    <span className="dash-copy"><b>{name}</b><small>{card.comingSoon ? "Coming soon" : info}</small></span>
  </>;
  return card.comingSoon || !card.href
    ? <button disabled className="dash-panel dash-tool">{content}</button>
    : <Link className="dash-panel dash-tool" href={card.href} title={card.title + " · " + card.subtitle} onClick={close}>{content}</Link>;
}

function savedOrder(key: string): string[] {
  try {
    const ids = JSON.parse(localStorage.getItem(key) || "null");
    if (Array.isArray(ids) && ids.every(id => typeof id === "string")) return ids;
  } catch { /* Private browsing may disable storage. */ }
  return Object.keys(shortcuts);
}

export function StudyTools({ tools, userId }: { tools: FeaturedCardItem[]; userId: string }) {
  const key = "sp_dashboard_tools_" + userId;
  const [order, setOrder] = useState(() => savedOrder(key));
  const [customizing, customize] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const rank = (id: string) => order.includes(id) ? order.indexOf(id) : order.length;
  const ordered = [...tools].sort((a, b) => rank(a.id) - rank(b.id));

  function move(index: number, step: number) {
    const ids = ordered.map(t => t.id);
    const to = index + step;
    [ids[to], ids[index]] = [ids[index], ids[to]];
    setOrder(ids);
    try { localStorage.setItem(key, JSON.stringify(ids)); }
    catch { setStorageError(true); }
  }
  if (!tools.length) return null;
  return <section className="dash-tools">
    <div className="dash-row">
      <h2>Study tools</h2>
      <button className="dash-subtle" onClick={() => customize(true)}><SlidersHorizontal size={15} /> Customize</button>
    </div>
    <div className="dash-tool-grid">{ordered.map(tool => <Tool key={tool.id} card={tool} />)}</div>
    {customizing && <DashboardDialog title="Customize study tools" close={() => customize(false)}>
      <p role="status">{storageError ? "The order will reset when you leave this page." : "Changes are saved on this device."}</p>
      {ordered.map((tool, i) => {
        const [name, , icon, tone] = toolInfo(tool);
        return <div className="dash-reorder" key={tool.id}>
          <Glyph icon={icon} tone={tone} /><b>{name}</b>
          <button className="dash-icon-button" aria-label={"Move " + name + " up"} disabled={!i} onClick={() => move(i, -1)}><ArrowUp size={17} /></button>
          <button className="dash-icon-button" aria-label={"Move " + name + " down"} disabled={i === tools.length - 1} onClick={() => move(i, 1)}><ArrowDown size={17} /></button>
        </div>;
      })}
      <button className="dash-primary" onClick={() => customize(false)}>Done</button>
    </DashboardDialog>}
  </section>;
}

export function SearchDialog({ catalog, close, browse }: { catalog: HomeCatalog; close: () => void; browse: boolean }) {
  const [query, setQuery] = useState("");
  const terms = query.trim().toLowerCase().split(/\s+/);
  const matches = (text: string) => terms.every(word => text.toLowerCase().includes(word));
  const boards = catalog.boards.filter(item => matches([item.title, item.id, item.subtitle].join(" ")));
  const exams = catalog.exams.filter(item => matches([item.title, item.id, item.subtitle, item.boardId].join(" ")));
  const tools = catalog.tools.filter(item => (!browse || query.trim()) && matches([item.title, item.subtitle, toolInfo(item)[0]].join(" ")));
  return <DashboardDialog title={browse ? "Browse exams" : "Search StudyPlanner"} close={close}>
    <label className="dash-find"><Search size={18} /><input type="search" value={query} placeholder="Search exams, boards or study tools…"
      aria-label="Search exams, boards or study tools" onChange={e => setQuery(e.target.value)} /></label>
    {!boards.length && !exams.length && !tools.length && <p role="status">No matches. Try “SSC”, “Railway” or “Maths”.</p>}
    {tools.length > 0 && <><h3>Study tools</h3><div className="dash-boards">{tools.map(item => <Tool card={item} key={item.id} close={close} />)}</div></>}
    {boards.length > 0 && <><h3>Boards</h3><div className="dash-boards">{boards.map(b => <Board key={b.id} board={b} close={close} />)}</div></>}
    {exams.length > 0 && <><h3>Exams</h3>{exams.map(e => <ExamLink key={e.boardId + "/" + e.id} exam={e} close={close} />)}</>}
  </DashboardDialog>;
}

export function TargetDialog({ userId, current, exams, close }: {
  userId: string; current: string; exams: ServerBoardExamItem[]; close: () => void;
}) {
  const [selected, setSelected] = useState(current);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    if (!selected || saving || current === selected || getLocalProfile()?.id !== userId) return;
    setSaving(true);
    try {
      await apiJson("/profile/me", { method: "PATCH", body: JSON.stringify({ target_exam: selected }) });
      const profile = getLocalProfile();
      if (profile?.id === userId) saveLocalProfile({ ...profile, target_exam: selected });
      close();
    } catch {
      setError("Could not save your target. Please try again.");
      setSaving(false);
    }
  }
  return <DashboardDialog title="Your target exam" close={close}>
    {exams.map(e => <ExamLink key={e.boardId + "/" + e.id} exam={e} close={close} />)}
    <label className="dash-select"><GraduationCap size={18} /> Target exam
      <select value={selected} disabled={saving} onChange={e => setSelected(e.target.value)}>
        <option disabled value="">Select your exam</option>
        {Array.from(new Set([...TARGET_EXAM_OPTIONS, current].filter(Boolean))).map(t => <option key={t}>{t}</option>)}
      </select>
    </label>
    {error && <p role="alert">{error}</p>}
    <button className="dash-primary" disabled={saving || !selected || current === selected} onClick={save}>
      <Check size={17} /> {saving ? "Saving…" : "Save target"}
    </button>
  </DashboardDialog>;
}
