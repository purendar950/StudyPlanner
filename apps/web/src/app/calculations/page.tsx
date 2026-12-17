import type { Metadata } from "next";
import { CalculationsClient } from "@/components/calculations/CalculationsClient";

export const metadata: Metadata = {
  title: "Calculations Practice — StudyPlanner Speed Math Drills",
  description:
    "Practice fast mental math for SSC & Railway exams: Tables, Squares, Cubes, Square & Cube Roots, Trigonometry, Percentage-Fraction conversion, and BODMAS Simplification.",
};

export default function CalculationsPage() {
  return <CalculationsClient />;
}
