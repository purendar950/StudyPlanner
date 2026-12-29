"use client";

import { BrandLogo } from "@/components/BrandLogo";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Download } from "lucide-react";

export function Footer() {
  const pathname = usePathname();
  const hideFooter = pathname?.startsWith("/test");
  const [canInstall, setCanInstall] = useState(false);

  useEffect(() => {
    const sync = () => setCanInstall(Boolean(window.__spInstallPrompt));
    sync();
    window.addEventListener("spInstallReady", sync);
    return () => window.removeEventListener("spInstallReady", sync);
  }, []);

  if (hideFooter) return null;

  const triggerInstall = async () => {
    const ev = window.__spInstallPrompt;
    if (!ev) return;
    await ev.prompt();
    await ev.userChoice.catch(() => {});
    window.__spInstallPrompt = null;
    setCanInstall(false);
  };

  return (
    <footer
      className="no-print sp-global-footer"
      style={{
        borderTop: "1px solid var(--border)",
        background: "var(--surface)",
        marginTop: 28,
        padding: "18px 16px 26px",
      }}
    >
      <div
        style={{
          maxWidth: 1120,
          margin: "0 auto",
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          fontSize: 12.5,
          color: "var(--muted)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <strong className="sp-footer-brand" style={{ fontSize: 13.5 }}>
            <BrandLogo className="sp-footer-logo" />
            <span className="sp-brand-study">Study</span>
            <span className="sp-brand-planner">Planner</span>
          </strong>
          <span>· SSC, Railway, IB, DSSSB &amp; UP Police Exam Practice</span>
          {canInstall && (
            <button
              type="button"
              className="sp-btn sp-btn-primary"
              style={{ padding: "4px 10px", fontSize: 12 }}
              onClick={triggerInstall}
            >
              <Download size={12} /> Install App
            </button>
          )}
        </div>

        <nav style={{ display: "flex", flexWrap: "wrap", gap: 14 }}>
          <Link href="/about-us">About Us</Link>
          <Link href="/contact-us">Contact Us</Link>
          <Link href="/privacy-policy">Privacy Policy</Link>
          <Link href="/terms-conditions">Terms</Link>
          <Link href="/refund-policy">Refund Policy</Link>
          <Link href="/delete-account">Delete Account</Link>
        </nav>
      </div>
    </footer>
  );
}
