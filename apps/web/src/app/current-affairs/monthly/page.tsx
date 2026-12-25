import type { Metadata } from "next";
import { MonthlyCurrentAffairsClient } from "@/components/current-affairs/MonthlyCurrentAffairsClient";

export const metadata: Metadata = {
  title: "Current Affairs Monthly — October 2026 | StudyPlanner",
  description:
    "Month-wise current affairs: 352 updates across 14 topics for October 2026, with one-liner and detailed views, topic-wise progress and monthly quizzes.",
};

export default function MonthlyCurrentAffairsPage() {
  return <MonthlyCurrentAffairsClient />;
}
