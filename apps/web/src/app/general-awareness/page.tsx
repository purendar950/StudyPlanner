import type { Metadata } from "next";
import { GeneralAwarenessClient } from "./GeneralAwarenessClient";

export const metadata: Metadata = {
  title: "General Awareness — StudyPlanner",
  description: "General Awareness study tool for SSC & Railway exams.",
};

export default function GeneralAwarenessPage() {
  return <GeneralAwarenessClient />;
}
