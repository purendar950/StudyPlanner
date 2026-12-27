import type { Metadata } from "next";
import { MathsPyqsClient } from "./MathsPyqsClient";

export const metadata: Metadata = {
  title: "Maths PYQs (SSC & Railway) — StudyPlanner",
  description: "SSC and Railway Mathematics PYQs organised exam/year-wise and topic/year-wise.",
};

export default function MathsPyqsPage() {
  return <MathsPyqsClient />;
}
