import { archivePlan } from "@/components/current-affairs/archive-plan";
import type { Metadata } from "next";
import { MonthlyCurrentAffairsClient } from "@/components/current-affairs/MonthlyCurrentAffairsClient";

export const metadata: Metadata = {
  title: "Current Affairs Monthly Archive | StudyPlanner",
  description:
    "Month-wise current affairs by topic, with detailed and one-liner views, exam facts, reading progress, PDFs and monthly quizzes.",
};

export default async function MonthlyCurrentAffairsPage({ searchParams }: {
  searchParams: Promise<{q?:string | string[]}>;
}) {
  const {q} = await searchParams;
  const query = typeof q === "string" ? q.trim().slice(0,200) : "";
  return <MonthlyCurrentAffairsClient plan={archivePlan("")} key={query} initialQuery={query} />;
}
