import type { Metadata } from "next";
import { CurrentAffairsClient } from "@/components/current-affairs/CurrentAffairsClient";
import { CURRENT_AFFAIRS_TOTAL_QUESTIONS } from "@/data/current-affairs";

export const metadata: Metadata = {
  title: "Current Affairs 2026 Quiz — 5 Topic Quizzes with Detailed Solutions",
  description: `Practice ${CURRENT_AFFAIRS_TOTAL_QUESTIONS} Current Affairs 2026 MCQs with 4 options and detailed solutions: Awards 2026, Sports 2026, Summits Reports and Days, Defence and Appointments, and Space Missiles and Technology.`,
};

export default function CurrentAffairsPage() {
  return <CurrentAffairsClient />;
}
