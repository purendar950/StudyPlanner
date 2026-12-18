import type { Metadata } from "next";
import { PlannerClient } from "@/components/PlannerClient";
import "./styles/syncstudy.css";
import "./styles/demo-compat.css";

export const metadata: Metadata = {
  title: "Study Planner — Schedule your mocks",
  description: "Plan full, sectional, chapter-wise and topic-wise mocks on your calendar.",
};

export default function PlannerPage() {
  return <PlannerClient />;
}
