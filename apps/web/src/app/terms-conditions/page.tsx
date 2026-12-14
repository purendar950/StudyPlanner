import type { Metadata } from "next";
import { LegalPageShell } from "@/components/LegalPageShell";

export const metadata: Metadata = {
  title: "Terms & Conditions — StudyPlanner",
  description: "Terms of use for StudyPlanner online mock tests, AI Tutor, and study passes.",
};

export default function TermsConditionsPage() {
  return (
    <LegalPageShell title="Terms & Conditions" updated="December 14, 2026">
      <p>
        By accessing or using <strong>StudyPlanner</strong>, you agree to the following Terms &amp; Conditions.
      </p>
      <h2 style={{ fontSize: 16.5, margin: "6px 0 0" }}>1. Educational Purpose &amp; Fair Use</h2>
      <p style={{ margin: 0 }}>
        All mock tests, previous year papers, analytics, and study notes on StudyPlanner are provided strictly for personal exam preparation. Automated scraping, bulk redistribution, or credential sharing is prohibited.
      </p>
      <h2 style={{ fontSize: 16.5, margin: "6px 0 0" }}>2. User Accounts</h2>
      <p style={{ margin: 0 }}>
        You are responsible for maintaining access to your signed-in account. Accounts found abusing API endpoints or automated spam reporting may be suspended.
      </p>
      <h2 style={{ fontSize: 16.5, margin: "6px 0 0" }}>3. AI Tutor Disclaimer</h2>
      <p style={{ margin: 0 }}>
        AI-generated explanations and post-test diagnoses are study aids. For official exam accuracy or suspected key mistakes, always verify against official board notices and use the Report button to flag issues for admin review.
      </p>
      <h2 style={{ fontSize: 16.5, margin: "6px 0 0" }}>4. Changes to Service</h2>
      <p style={{ margin: 0 }}>
        StudyPlanner reserves the right to update test catalogs, features, or pricing plans as exams evolve.
      </p>
    </LegalPageShell>
  );
}
