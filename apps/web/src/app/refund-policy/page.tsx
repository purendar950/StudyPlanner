import type { Metadata } from "next";
import Link from "next/link";
import { LegalPageShell } from "@/components/LegalPageShell";

export const metadata: Metadata = {
  title: "Refund & Cancellation Policy — StudyPlanner",
  description: "StudyPlanner digital pass refund and failed transaction policy.",
};

export default function RefundPolicyPage() {
  return (
    <LegalPageShell title="Refund & Cancellation Policy" updated="December 14, 2026">
      <p>
        StudyPlanner provides instant digital access to mock test series, analytics, and practice tools once a pass is activated.
      </p>
      <h2 style={{ fontSize: 16.5, margin: "6px 0 0" }}>1. Digital Pass Purchases</h2>
      <p style={{ margin: 0 }}>
        Because digital mock test passes grant immediate access to paid content upon activation, activated passes are generally non-refundable once accessed or tests are attempted.
      </p>
      <h2 style={{ fontSize: 16.5, margin: "6px 0 0" }}>2. Failed or Duplicate Transactions</h2>
      <p style={{ margin: 0 }}>
        If an amount was debited from your bank/UPI account due to a network failure without pass activation, or if you were accidentally charged twice for the same pass, contact us within <strong>7 days</strong> with your payment reference ID. Verified duplicate/failed charges are refunded to the original payment method within 5–7 business days.
      </p>
      <p style={{ margin: 0 }}>
        Need billing assistance? Visit our <Link href="/contact-us" style={{ color: "var(--primary)", fontWeight: 700 }}>Contact Us</Link> page.
      </p>
    </LegalPageShell>
  );
}
