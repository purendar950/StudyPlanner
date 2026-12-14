import type { Metadata } from "next";
import { LegalPageShell } from "@/components/LegalPageShell";

export const metadata: Metadata = {
  title: "Privacy Policy — StudyPlanner",
  description: "How StudyPlanner collects, uses, and protects your account and test attempt data.",
};

export default function PrivacyPolicyPage() {
  return (
    <LegalPageShell title="Privacy Policy" updated="December 14, 2026">
      <p>
        This Privacy Policy explains how <strong>StudyPlanner</strong> collects, stores, and protects information when you use our web application and installable PWA.
      </p>
      <h2 style={{ fontSize: 16.5, margin: "6px 0 0" }}>1. Information We Collect</h2>
      <ul style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 6 }}>
        <li><strong>Account Data:</strong> Email address, display name, username, and authentication identifiers provided when signing in via Email or Google OAuth (powered by Supabase Auth).</li>
        <li><strong>Study &amp; Performance Data:</strong> Mock test attempts, scores, timing metrics, saved questions, vocab progress, and question error reports.</li>
        <li><strong>Device Cache:</strong> Local browser storage (`localStorage` / `IndexedDB`) for offline resilience, theme preference, and recent exam shortcuts.</li>
      </ul>
      <h2 style={{ fontSize: 16.5, margin: "6px 0 0" }}>2. How We Use Information</h2>
      <p style={{ margin: 0 }}>
        We use your data strictly to authenticate your account, save test attempts, calculate All-India Rank &amp; Topper benchmarks, deliver AI Tutor explanations, and respond to reported question issues. We do not sell personal data to third parties.
      </p>
      <h2 style={{ fontSize: 16.5, margin: "6px 0 0" }}>3. Data Storage &amp; Security</h2>
      <p style={{ margin: 0 }}>
        User profiles, attempts, saved items, and reports are stored in Supabase PostgreSQL with authenticated API access over HTTPS. Question content and attachments are served securely via Backblaze B2.
      </p>
      <h2 style={{ fontSize: 16.5, margin: "6px 0 0" }}>4. Your Rights &amp; Account Deletion</h2>
      <p style={{ margin: 0 }}>
        You may request deletion of your account and associated personal data at any time via our Account Deletion page (`/delete-account`).
      </p>
    </LegalPageShell>
  );
}
