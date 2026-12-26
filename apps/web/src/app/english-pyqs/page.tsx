import type { Metadata } from "next";
import { EnglishPyqsClient } from "./EnglishPyqsClient";

export const metadata: Metadata = {
  title: "English PYQs Question Bank — StudyPlanner",
  description: "Blackbook English PYQs: Vocabulary, Grammar and Comprehension with solutions.",
};

export default function EnglishPyqsPage() {
  return <EnglishPyqsClient />;
}
