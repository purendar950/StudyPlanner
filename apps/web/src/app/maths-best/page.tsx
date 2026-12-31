import type { Metadata } from "next";
import { MathsBestClient } from "./MathsBestClient";

export const metadata: Metadata = {
  title: "SSC Maths Best Questions — StudyPlanner",
  description: "Chapter-wise SSC Maths best questions with answers and solutions.",
};

export default function MathsBestPage() {
  return <MathsBestClient />;
}
