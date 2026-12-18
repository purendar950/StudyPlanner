import "./planner.css";
import { PlannerClient } from "@/components/PlannerClient";

export const metadata = {
  title: "Study Planner — Schedule your mocks",
  description: "Plan full, sectional, chapter-wise and topic-wise mocks on your calendar.",
};

export default function PlannerPage() {
  return <PlannerClient />;
}
