import type { Metadata } from "next";
import { CurrentAffairsHubClient } from "@/components/current-affairs/CurrentAffairsHubClient";

export const metadata: Metadata = {
  title: "Current Affairs 2026 — Daily, Monthly & Quizzes | StudyPlanner",
  description:
    "Daily editions, month-wise current affairs by topic, PDFs and daily, weekly and monthly tests — updated for SSC and Railway exams.",
};

export default function CurrentAffairsPage() {
  return <CurrentAffairsHubClient />;
}
