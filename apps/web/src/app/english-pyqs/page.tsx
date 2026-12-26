import type { Metadata } from "next";
import { EnglishDirectory } from "./EnglishDirectory";

export const metadata: Metadata = {
  title: "English PYQs Question Bank — StudyPlanner",
  description: "Blackbook English PYQs: Vocabulary, Grammar and Comprehension with solutions.",
};

export default function EnglishPyqsPage() {
  return <EnglishDirectory />;
}
