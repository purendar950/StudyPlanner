import type { Metadata } from "next";
import Link from "next/link";
import { LegalPageShell } from "@/components/LegalPageShell";

export const metadata: Metadata = {
  title: "About Us — StudyPlanner",
  description: "Learn about StudyPlanner mock tests, PYQ archive, AI Tutor, and rank analytics.",
};

export default function AboutUsPage() {
  return (
    <LegalPageShell title="About StudyPlanner" updated="December 14, 2026">
      <p>
        <strong>StudyPlanner</strong> is a focused exam-preparation platform built for SSC, Railway (RRB), IB, DSSSB, and UP Police Computer Operator aspirants across India.
      </p>
      <h2 style={{ fontSize: 16.5, margin: "6px 0 0" }}>What We Provide</h2>
      <ul style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 6 }}>
        <li>Full-length mock tests and Previous Year Questions (PYQs) organized by exam, year, shift, and subject.</li>
        <li>Authentic <strong>EDIQUITY</strong> and <strong>TCS</strong> CBT interfaces plus flexible Practice Mode (with or without timer).</li>
        <li>Real-time <strong>All-India Rank, Percentile &amp; Topper Comparison</strong> with section-wise and topic-wise analytics.</li>
        <li>Bilingual English &amp; Hindi questions, AI Tutor smart breakdowns, Saved Questions bookmarks, and Vocab Matrix.</li>
      </ul>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 6 }}>
        <Link href="/" className="sp-btn sp-btn-primary">Browse Exams</Link>
        <Link href="/contact-us" className="sp-btn">Contact Support</Link>
      </div>
    </LegalPageShell>
  );
}
