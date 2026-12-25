import type { Metadata } from "next";
import { MonthlyCurrentAffairsClient } from "@/components/current-affairs/MonthlyCurrentAffairsClient";

export const metadata: Metadata = {
  title: "Current Affairs Monthly — December & October 2026 | StudyPlanner",
  description:
    "Month-wise current affairs by topic, with detailed and one-liner views, exam facts, reading progress, PDFs and monthly quizzes.",
};

export default function MonthlyCurrentAffairsPage() {
  return <MonthlyCurrentAffairsClient />;
}
