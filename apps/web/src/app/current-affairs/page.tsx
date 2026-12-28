import {archivePlan} from "@/components/current-affairs/archive-plan";
import type { Metadata } from "next";
import { CurrentAffairsHubClient } from "@/components/current-affairs/CurrentAffairsHubClient";

export const metadata: Metadata = {
  title: "Current Affairs 2026 — Daily, Monthly & Quizzes | StudyPlanner",
  description:
    "Daily editions, month-wise current affairs by topic, PDFs and daily, weekly and monthly tests — updated for SSC and Railway exams.",
};

export default async function CurrentAffairsPage({searchParams}:{searchParams:Promise<{date?:string}>}) {
  const {date}=await searchParams;
  const day=typeof date==="string" ? date : undefined;
  return <CurrentAffairsHubClient key={day} plan={archivePlan(undefined,day)} initialDate={day} />;
}
