import type { Metadata } from "next";
import Link from "next/link";
import { LegalPageShell } from "@/components/LegalPageShell";

export const metadata: Metadata = {
  title: "Contact Us — StudyPlanner",
  description: "Get support for StudyPlanner tests, question reports, account access, or billing.",
};

export default function ContactUsPage() {
  return (
    <LegalPageShell title="Contact Us" updated="December 14, 2026">
      <p>
        Have a question about an answer key, account access, Pro pass, or feedback for <strong>StudyPlanner</strong>? Reach us through the channels below:
      </p>
      <div className="sp-card" style={{ background: "var(--surface-2)", display: "grid", gap: 8 }}>
        <div><strong>Support Email:</strong> support@studyplanner.in</div>
        <div><strong>Question / Answer Key Errors:</strong> Use the in-test <em>Report Question</em> button or track replies on your <Link href="/reported" style={{ color: "var(--primary)", fontWeight: 700 }}>Reported Questions</Link> page.</div>
        <div><strong>Typical Response Window:</strong> 24–48 business hours.</div>
      </div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <Link href="/reported" className="sp-btn sp-btn-primary">View Question Reports</Link>
        <Link href="/delete-account" className="sp-btn">Account Deletion Help</Link>
      </div>
    </LegalPageShell>
  );
}
