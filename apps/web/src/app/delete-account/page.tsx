import type { Metadata } from "next";
import Link from "next/link";
import { LegalPageShell } from "@/components/LegalPageShell";

export const metadata: Metadata = {
  title: "Delete Account — StudyPlanner",
  description: "How to clear local study data or request permanent deletion of your StudyPlanner account.",
};

export default function DeleteAccountPage() {
  return (
    <LegalPageShell title="Account & Data Deletion" updated="December 14, 2026">
      <p>
        You have full control over your <strong>StudyPlanner</strong> account and stored learning history.
      </p>
      <h2 style={{ fontSize: 16.5, margin: "6px 0 0" }}>What Gets Deleted</h2>
      <ul style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 6 }}>
        <li>Profile details (email, username, display name) in Supabase Auth &amp; `profiles`.</li>
        <li>Mock test attempts, rank history, saved question bookmarks, and pass records linked to your user ID.</li>
      </ul>
      <h2 style={{ fontSize: 16.5, margin: "6px 0 0" }}>How to Request Permanent Deletion</h2>
      <ol style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 6 }}>
        <li>Send a deletion request from your registered email address to <strong>support@studyplanner.in</strong> with the subject <code>Delete StudyPlanner Account</code>.</li>
        <li>Include your registered email or username for verification.</li>
        <li>Your account and associated records will be permanently purged within <strong>7 business days</strong>.</li>
      </ol>
      <div>
        <Link href="/contact-us" className="sp-btn sp-btn-primary">Contact Support</Link>
      </div>
    </LegalPageShell>
  );
}
