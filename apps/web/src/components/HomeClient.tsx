"use client";

import { useEffect, useState } from "react";
import { ChevronDown, Search, Target } from "lucide-react";
import { resolveTargetExamProfile, scoreTargetExamMatch } from "@/lib/exam-personalization";
import type { UserProfile } from "@/lib/types";
import { ExamBoards, examUrl, SearchDialog, StudyTools, TargetDialog } from "./dashboard/Catalog";
import { HomeFeed } from "./dashboard/HomeFeed";
import { useHomeCatalog } from "./dashboard/useHomeCatalog";
import { WeeklyProgress } from "./dashboard/WeeklyProgress";
import "./dashboard/dashboard.css";

type HomeProps = Parameters<typeof useHomeCatalog>[0] & { profile: UserProfile };

export function HomeClient({ profile, ...initial }: HomeProps) {
  const catalog = useHomeCatalog(initial);
  const [dialog, setDialog] = useState<"search" | "browse" | "target" | null>(null);
  useEffect(() => {
    const open = () => setDialog("search");
    const shortcut = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented ||
          document.querySelector('dialog[open], [role="dialog"]') ||
          (e.target instanceof Element && e.target.closest("input,select,textarea,[contenteditable]"))) return;
      e.preventDefault();
      open();
    };
    window.addEventListener("spDashboardSearch", open);
    window.addEventListener("keydown", shortcut);
    return () => {
      window.removeEventListener("spDashboardSearch", open);
      window.removeEventListener("keydown", shortcut);
    };
  }, []);

  const name = profile.full_name?.trim().split(/\s+/)[0] || profile.username;
  const target = profile.target_exam || "";
  const match = resolveTargetExamProfile(target);
  const available = catalog.exams.filter(item => !item.comingSoon);
  const primaryExam = available.find(e => e.id === match?.examSlug && e.boardId === match?.boardId);
  const recommendations = available
    .filter(e => e !== primaryExam && (!match?.boardId || match.boardId === e.boardId))
    .map(e => ({ item: e, score: scoreTargetExamMatch([e.title, e.id, e.subtitle].join(" "), target) }))
    .filter(e => e.score >= 5)
    .sort((a, b) => b.score - a.score)
    .map(e => e.item);
  if (primaryExam) recommendations.unshift(primaryExam);
  const browse = () => setDialog("browse");
  const openTarget = () => setDialog("target");
  const close = () => setDialog(null);

  return <div className="sp-dashboard">
    <div className="dash-row dash-greeting">
      <h1>Welcome back{name && ", " + name} <span aria-hidden="true">👋</span></h1>
      <button className="dash-target" onClick={openTarget} aria-label={"Target exam · " + (target || "Choose exam")}>
        <Target size={17} /><span>Target</span><b>{match?.displayLabel || "Choose exam"}</b><ChevronDown size={15} />
      </button>
    </div>
    <button className="dash-find dash-mobile" onClick={() => setDialog("search")}>
      <Search size={18} /> Search exams, topics, study tools…
    </button>
    <WeeklyProgress userId={profile.id} target={target} targetUrl={primaryExam && examUrl(primaryExam)} openTarget={openTarget} browse={browse} />
    <StudyTools tools={catalog.tools} userId={profile.id} />
    <div className="dash-split dash-lower">
      <ExamBoards boards={catalog.boards} browse={browse} />
      <HomeFeed mocks={catalog.mocks} recent={catalog.recent} frequent={catalog.frequent} />
    </div>
    {(dialog === "search" || dialog === "browse") && <SearchDialog catalog={catalog} browse={dialog === "browse"} close={close} />}
    {dialog === "target" && <TargetDialog current={target} userId={profile.id} exams={recommendations.slice(0, 3)} close={close} />}
  </div>;
}
