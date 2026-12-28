"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Crown,
  Download,
  ExternalLink,
  QrCode,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Tag,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import { apiJson } from "@/lib/api";
import { fetchAndCacheProfile, getLocalProfile, saveLocalProfile } from "@/lib/supabase";
import type {
  BillingCouponHighlight,
  BillingOrder,
  BillingPlan,
  BillingUpiInfo,
  CatalogPackage,
  PaymentReceipt,
  UserPass,
  UserProfile,
} from "@/lib/types";
import { PaymentReceiptsModal } from "@/components/profile/PaymentReceiptsModal";

const DEFAULT_UPI: BillingUpiInfo = {
  upiId: "9454084629-2@ybl",
  payeeName: "PURENDAR CHAUHAN",
  qrUrl: "/upi-qr.png",
  promoText: "Limited Offer: Apply coupon SP2026 to unlock 1 Year Complete Pass for only ₹99!",
};

const DEFAULT_PLAN: BillingPlan = {
  id: "all-1y",
  package_id: "all-access",
  package_name: "Complete All-Exams Pass",
  plan_name: "1 Year All Exams Pass",
  description:
    "Full access to all PAID Mocks, Chapter-Wise PYQs, Sectional Tests, Rank Analytics & Unlimited AI Builder across SSC, Railway, IB, DSSSB & Computer Operator.",
  duration_days: 365,
  price_inr: 149,
  mrp_inr: 299,
  includes: ["all", "ssc", "railway", "rrb", "cop", "ib", "dsssb"],
  badge: "MOST POPULAR",
  is_active: true,
};

function fmtDate(raw?: string | number | null): string {
  if (!raw) return "—";
  const d = typeof raw === "number" ? new Date(raw * 1000) : new Date(raw);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function fmtDateTime(raw?: string | null): string {
  if (!raw) return "—";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function MyPassesPage() {
  const router = useRouter();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [passes, setPasses] = useState<UserPass[]>([]);
  const [catalogPackages, setCatalogPackages] = useState<CatalogPackage[]>([]);
  const [payments, setPayments] = useState<PaymentReceipt[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [receiptsOpen, setReceiptsOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(true);

  // Billing / UPI Checkout states
  const [upiInfo, setUpiInfo] = useState<BillingUpiInfo>(DEFAULT_UPI);
  const [plans, setPlans] = useState<BillingPlan[]>([DEFAULT_PLAN]);
  const [highlights, setHighlights] = useState<BillingCouponHighlight[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState<string>("all-1y");
  const [couponInput, setCouponInput] = useState<string>("");
  const [appliedQuote, setAppliedQuote] = useState<{
    planId: string;
    originalAmount: number;
    discountAmount: number;
    finalAmount: number;
    couponCode: string;
    message: string;
  } | null>(null);
  const [couponBusy, setCouponBusy] = useState(false);
  const [couponError, setCouponError] = useState<string>("");

  const [utrInput, setUtrInput] = useState<string>("");
  const [noteInput, setNoteInput] = useState<string>("");
  const [proofFile, setProofFile] = useState<File | null>(null);
  const submission = useRef<{payload:string; file:File|null; key:string} | null>(null);
  const [submitBusy, setSubmitBusy] = useState(false);
  const [submitBanner, setSubmitBanner] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const [orders, setOrders] = useState<BillingOrder[]>([]);
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [confirmCancelOrderId, setConfirmCancelOrderId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [qrSrc, setQrSrc] = useState<string>("/upi-qr.png");

  const loadData = useCallback(async (spin = false) => {
    if (spin) setRefreshing(true);
    try {
      const catalogRes = await apiJson<{
        ok: boolean;
        upi?: BillingUpiInfo;
        plans?: BillingPlan[];
        highlights?: BillingCouponHighlight[];
      }>("/billing/catalog").catch(() => null);

      if (catalogRes) {
        if (catalogRes.upi) {
          setUpiInfo(catalogRes.upi);
          setQrSrc(catalogRes.upi.qrUrl || "/upi-qr.png");
        }
        if (catalogRes.plans && catalogRes.plans.length > 0) {
          setPlans(catalogRes.plans);
          setSelectedPlanId((prev) =>
            catalogRes.plans!.some((p) => p.id === prev) ? prev : catalogRes.plans![0].id,
          );
        }
        if (catalogRes.highlights) {
          setHighlights(catalogRes.highlights);
        }
      }

      const cached = await fetchAndCacheProfile(true);
      if (!cached) {
        setProfile(null);
        setLoading(false);
        return;
      }
      setProfile(cached);
      setPasses(cached.passes || []);

      const [profileData, ordersData] = await Promise.all([
        apiJson<{
          profile?: Partial<UserProfile>;
          passes?: UserPass[];
          catalogPackages?: CatalogPackage[];
          payments?: PaymentReceipt[];
        }>("/profile/me").catch(() => null),
        apiJson<{ ok: boolean; orders: BillingOrder[] }>("/billing/my-orders").catch(() => null),
      ]);

      if (profileData) {
        const mergedPasses = profileData.passes || cached.passes || [];
        setPasses(mergedPasses);
        setCatalogPackages(profileData.catalogPackages || []);
        setPayments(profileData.payments || []);
        if (profileData.profile) {
          const mergedProf = { ...cached, ...profileData.profile, passes: mergedPasses };
          saveLocalProfile(mergedProf);
          setProfile(mergedProf);
          const mob = String(profileData.profile.mobile || cached.mobile || "").trim();
          if (mob) {
            setNoteInput((cur) => cur || `Phone: ${mob}`);
          }
        }
      }
      if (ordersData?.orders) {
        setOrders(ordersData.orders);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const local = getLocalProfile();
    if (local) {
      setProfile(local);
      setPasses(local.passes || []);
    }
    if (typeof window !== "undefined") {
      if (window.location.hash === "#explore" || window.location.search.includes("pkg=")) {
        setCheckoutOpen(true);
      }
    }
    loadData(false);
  }, [loadData]);

  const nowS = Math.floor(Date.now() / 1000);
  const activeCount = useMemo(() => passes.filter((p) => p.exp > nowS).length, [passes, nowS]);

  const selectedPlan = useMemo(
    () => plans.find((p) => p.id === selectedPlanId) || plans[0] || DEFAULT_PLAN,
    [plans, selectedPlanId],
  );

  const effectiveQuote = useMemo(() => {
    if (appliedQuote && appliedQuote.planId === selectedPlan.id) {
      return appliedQuote;
    }
    return {
      planId: selectedPlan.id,
      originalAmount: Number(selectedPlan.price_inr),
      discountAmount: 0,
      finalAmount: Number(selectedPlan.price_inr),
      couponCode: "",
      message: "",
    };
  }, [appliedQuote, selectedPlan]);

  const upiDeepLink = useMemo(() => {
    const params = new URLSearchParams({
      pa: upiInfo.upiId,
      pn: upiInfo.payeeName,
      am: String(effectiveQuote.finalAmount),
      cu: "INR",
      tn: `StudyPlanner ${selectedPlan.id}${effectiveQuote.couponCode ? ` ${effectiveQuote.couponCode}` : ""}`,
    });
    return `upi://pay?${params.toString()}`;
  }, [effectiveQuote.couponCode, effectiveQuote.finalAmount, selectedPlan.id, upiInfo.payeeName, upiInfo.upiId]);

  async function handleApplyCoupon(codeOverride?: string) {
    const code = (codeOverride ?? couponInput).trim().toUpperCase();
    if (!code) {
      setCouponError("Enter a coupon code (e.g. SP2026).");
      return;
    }
    if (!profile) {
      window.dispatchEvent(new Event("spOpenAuth"));
      return;
    }
    setCouponInput(code);
    setCouponBusy(true);
    setCouponError("");
    try {
      const res = await apiJson<{
        ok: boolean;
        planId: string;
        originalAmount: number;
        discountAmount: number;
        finalAmount: number;
        couponCode: string;
        message: string;
      }>("/billing/apply-coupon", {
        method: "POST",
        body: JSON.stringify({ planId: selectedPlan.id, couponCode: code }),
      });
      setAppliedQuote({
        planId: res.planId,
        originalAmount: res.originalAmount,
        discountAmount: res.discountAmount,
        finalAmount: res.finalAmount,
        couponCode: res.couponCode,
        message: res.message,
      });
    } catch (err) {
      setAppliedQuote(null);
      setCouponError(err instanceof Error ? err.message : "Could not apply coupon.");
    } finally {
      setCouponBusy(false);
    }
  }

  async function handleCopyUpi() {
    try {
      await navigator.clipboard.writeText(upiInfo.upiId);
      setCopiedUpi(true);
      setTimeout(() => setCopiedUpi(false), 1800);
    } catch {
      setCopiedUpi(false);
    }
  }

  async function handleSubmitUpi(e: React.FormEvent) {
    e.preventDefault();
    if (!profile) {
      window.dispatchEvent(new Event("spOpenAuth"));
      return;
    }
    const cleanUtr = utrInput.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
    if (cleanUtr.length < 8) {
      setSubmitBanner({
        kind: "err",
        text: "Please enter a valid 12-digit UPI UTR / Transaction Reference ID after paying.",
      });
      return;
    }

    setSubmitBusy(true);
    setSubmitBanner(null);
    try {
      const fd = new FormData();
      fd.append("planId", selectedPlan.id);
      fd.append("utr", cleanUtr);
      fd.append("couponCode", effectiveQuote.couponCode || "");
      fd.append("note", noteInput.trim());
      if (proofFile) {
        fd.append("file", proofFile);
      }
      const payload = JSON.stringify([profile.id, selectedPlan.id, cleanUtr, effectiveQuote.couponCode, noteInput.trim()]);
      if (submission.current?.payload !== payload || submission.current.file !== proofFile) {
        submission.current = {payload, file:proofFile, key:crypto.randomUUID()};
      }
      fd.append("submissionKey", submission.current.key);
      const res = await apiJson<{ ok: boolean; order: BillingOrder }>("/billing/upi/submit", {
        method: "POST",
        body: fd,
      });
      setSubmitBanner({
        kind: "ok",
        text: `Order ${res.order.order_id} submitted! Admin will verify UTR ${res.order.utr} and activate your pass shortly.`,
      });
      submission.current = null;
      setUtrInput("");
      setNoteInput("");
      setProofFile(null);
      await loadData(false);
    } catch (err) {
      setSubmitBanner({
        kind: "err",
        text: err instanceof Error ? err.message : "Failed submitting UPI payment.",
      });
    } finally {
      setSubmitBusy(false);
    }
  }

  async function handleCancelOrder(orderId: string) {
    setCancellingId(orderId);
    try {
      await apiJson(`/billing/my-orders/${encodeURIComponent(orderId)}`, { method: "DELETE" });
      setConfirmCancelOrderId(null);
      await loadData(false);
    } catch (err) {
      setSubmitBanner({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not cancel order.",
      });
    } finally {
      setCancellingId(null);
    }
  }

  if (loading && !profile && plans.length === 0) {
    return (
      <main className="mmh-prof-wrap">
        <div className="sp-card" style={{ padding: 28, textAlign: "center", color: "var(--muted)" }}>
          Loading passes...
        </div>
      </main>
    );
  }

  const displayName = profile ? profile.full_name || profile.username || profile.email : "Student";
  const sp2026Highlight = highlights.find((h) => h.code === "SP2026") || highlights[0];

  return (
    <main className="mmh-prof-wrap">
      <div className="mmh-prof-toprow" style={{ justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <button type="button" className="mmh-circle-btn" onClick={() => router.back()} aria-label="Back">
            <ChevronLeft size={17} />
          </button>
          <div>
            <h1 style={{ margin: 0, fontSize: 21, fontWeight: 800 }}>My Passes</h1>
            <div style={{ fontSize: 12.5, color: "var(--muted)" }}>
              {profile ? `${activeCount} active · ${passes.length} total` : "Direct UPI Checkout & Coupon Offers"}
            </div>
          </div>
        </div>
        <button
          type="button"
          className="sp-btn"
          disabled={refreshing}
          onClick={() => loadData(true)}
          style={{ padding: "7px 12px", fontSize: 12.5 }}
        >
          <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} /> Refresh
        </button>
      </div>

      {!profile ? (
        <div className="sp-card" style={{ padding: 22, marginBottom: 16, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
          <div>
            <h2 style={{ margin: "0 0 6px", fontSize: 17 }}>Sign in to activate your All-Exams Pass</h2>
            <p style={{ color: "var(--muted)", margin: 0, fontSize: 13 }}>
              Pay just ₹99 for 1 Year with coupon <b>SP2026</b> (Regular ₹149) after signing in.
            </p>
          </div>
          <button
            type="button"
            className="sp-btn sp-btn-primary"
            onClick={() => window.dispatchEvent(new Event("spOpenAuth"))}
          >
            Login / Create Account
          </button>
        </div>
      ) : passes.length === 0 ? (
        <div className="sp-card" style={{ padding: 22, textAlign: "center", marginBottom: 16 }}>
          <Crown size={30} color="#f59e0b" style={{ margin: "0 auto 8px" }} />
          <h3 style={{ margin: "0 0 6px", fontSize: 17 }}>No active pass yet</h3>
          <p style={{ margin: "0 0 14px", fontSize: 13, color: "var(--muted)" }}>
            Practice free mocks anytime, or unlock all SSC, Railway, IB, DSSSB &amp; Computer Operator papers below via UPI.
          </p>
          <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
            <Link href="/exams?b=ssc" className="sp-btn">
              Go &amp; practice Free
            </Link>
            <button type="button" className="sp-btn sp-btn-primary" onClick={() => setCheckoutOpen(true)}>
              Unlock 1-Year Pass (₹99 Offer)
            </button>
          </div>
        </div>
      ) : (
        <div style={{ display: "grid", gap: 14, marginBottom: 16 }}>
          {passes.map((ps) => {
            const isActive = ps.exp > nowS;
            const daysLeft = isActive ? Math.max(1, Math.ceil((ps.exp - nowS) / 86400)) : 0;
            return (
              <div key={ps.id} className="sp-card mmh-pass-card">
                <div style={{ display: "flex", alignItems: "flex-start", gap: 14 }}>
                  <div className="mmh-pass-crown">
                    <Crown size={24} color="#d97706" />
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ fontWeight: 800, fontSize: 16.5 }}>{ps.name}</span>
                      <span
                        className={`sp-badge ${isActive ? "sp-badge-free" : ""}`}
                        style={!isActive ? { background: "rgba(239, 68, 68, 0.14)", color: "var(--rose)" } : undefined}
                      >
                        {isActive ? "ACTIVE" : "EXPIRED"}
                      </span>
                    </div>
                    <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 4 }}>
                      Valid till <strong>{fmtDate(ps.exp)}</strong>
                      {isActive ? ` · ${daysLeft} days left` : ""}
                    </div>
                    {ps.includes.length > 0 && (
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 10 }}>
                        {ps.includes.map((inc) => (
                          <span key={inc} className="mmh-pkg-pill">
                            {inc.toUpperCase()}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="mmh-pass-actions">
                  <Link href="/exams?b=ssc" className="sp-btn sp-btn-primary" style={{ justifyContent: "center" }}>
                    Go &amp; practice
                  </Link>
                  <button
                    type="button"
                    className="sp-btn mmh-extend-btn"
                    onClick={() => setCheckoutOpen(true)}
                  >
                    {isActive ? "Extend via UPI" : "Renew Pass"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Action Cards */}
      {profile && (
        <div className="mmh-pass-links">
          <button type="button" className="sp-card mmh-bill-row" onClick={() => setReceiptsOpen(true)}>
            <span className="mmh-bill-ico" style={{ background: "rgba(59, 130, 246, 0.14)", color: "var(--primary)" }}>
              <Receipt size={18} />
            </span>
            <span style={{ flex: 1, textAlign: "left" }}>
              <strong>Payment receipts</strong>
              <small>{payments.length} record{payments.length === 1 ? "" : "s"} — download as PNG</small>
            </span>
            <ChevronRight size={17} color="var(--muted)" />
          </button>

          <button id="explore" type="button" className="sp-card mmh-bill-row" onClick={() => setCheckoutOpen((s) => !s)}>
            <span className="mmh-bill-ico" style={{ background: "rgba(34, 197, 94, 0.16)", color: "#22c55e" }}>
              <QrCode size={18} />
            </span>
            <span style={{ flex: 1, textAlign: "left" }}>
              <strong>Direct UPI Checkout &amp; Coupon</strong>
              <small>{checkoutOpen ? "Hide checkout panel" : "Scan QR, apply SP2026 & submit UTR"}</small>
            </span>
            <ChevronRight size={17} color="var(--muted)" />
          </button>
        </div>
      )}

      {/* DIRECT UPI CHECKOUT + COUPON PANEL */}
      {checkoutOpen && (
        <section id="upi-checkout" className="sp-card" style={{ marginTop: 14, padding: 18, display: "grid", gap: 16 }}>
          {/* Promo Offer Banner */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 12,
              flexWrap: "wrap",
              padding: "12px 14px",
              borderRadius: 12,
              background: "linear-gradient(135deg, rgba(34,197,94,0.14), rgba(59,130,246,0.12))",
              border: "1px solid rgba(34,197,94,0.3)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <Sparkles size={18} color="#22c55e" />
              <div style={{ fontSize: 13.5, fontWeight: 700 }}>
                {upiInfo.promoText || "Limited Offer: Apply SP2026 to pay only ₹99 for 1 Year All Exams!"}
              </div>
            </div>
            {effectiveQuote.couponCode !== (sp2026Highlight?.code || "SP2026") && (
              <button
                type="button"
                className="sp-btn sp-btn-primary"
                style={{ padding: "6px 12px", fontSize: 12.5 }}
                onClick={() => handleApplyCoupon(sp2026Highlight?.code || "SP2026")}
                disabled={couponBusy}
              >
                <Tag size={13} />{" "}
                {sp2026Highlight?.discount_type === "fixed_price"
                  ? `Apply ${sp2026Highlight.code} (Pay ₹${sp2026Highlight.discount_value})`
                  : `Apply ${sp2026Highlight?.code || "SP2026"}`}
              </button>
            )}
          </div>

          {/* Step 1: Choose Plan */}
          <div>
            <div style={{ fontSize: 13, fontWeight: 800, marginBottom: 8, color: "var(--muted)", textTransform: "uppercase", letterSpacing: 0.4 }}>
              1. Select Pass Plan
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 10 }}>
              {plans.map((pl) => {
                const isSel = pl.id === selectedPlan.id;
                return (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() => {
                      setSelectedPlanId(pl.id);
                      if (appliedQuote && appliedQuote.planId !== pl.id) {
                        setAppliedQuote(null);
                      }
                    }}
                    className="sp-card"
                    style={{
                      textAlign: "left",
                      padding: 14,
                      cursor: "pointer",
                      border: isSel ? "2px solid var(--emerald)" : "1px solid var(--border)",
                      background: isSel ? "rgba(34,197,94,0.06)" : undefined,
                      display: "grid",
                      gap: 6,
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                      <strong style={{ fontSize: 15 }}>{pl.plan_name}</strong>
                      {pl.badge ? <span className="sp-badge sp-badge-free">{pl.badge}</span> : null}
                    </div>
                    <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                      <span style={{ fontSize: 24, fontWeight: 900, color: "var(--emerald)" }}>₹{pl.price_inr}</span>
                      {pl.mrp_inr && pl.mrp_inr > pl.price_inr ? (
                        <s style={{ fontSize: 13, color: "var(--muted)" }}>₹{pl.mrp_inr}</s>
                      ) : null}
                      <span style={{ fontSize: 12, color: "var(--muted)" }}>/ {pl.duration_days} days</span>
                    </div>
                    {pl.description ? (
                      <div style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.4 }}>{pl.description}</div>
                    ) : null}
                    <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginTop: 2 }}>
                      {(pl.includes || []).map((inc) => (
                        <span key={inc} className="mmh-pkg-pill">
                          {inc.toUpperCase()}
                        </span>
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step 2: Apply Coupon */}
          <div className="sp-card" style={{ padding: 14, background: "var(--surface-2)", display: "grid", gap: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <span style={{ fontSize: 13.5, fontWeight: 800 }}>2. Have a Partner / Offer Coupon?</span>
              {highlights.length > 0 && (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {highlights.map((h) => (
                    <button
                      key={h.code}
                      type="button"
                      className="att-chip"
                      style={{ fontSize: 11.5 }}
                      onClick={() => handleApplyCoupon(h.code)}
                    >
                      <Tag size={11} /> Use {h.code}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input
                className="adm-inp"
                style={{ flex: 1, minWidth: 180, textTransform: "uppercase", fontWeight: 700 }}
                placeholder="Enter Coupon Code (e.g. SP2026)"
                value={couponInput}
                onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
              />
              <button
                type="button"
                className="sp-btn sp-btn-primary"
                disabled={couponBusy}
                onClick={() => handleApplyCoupon()}
              >
                {couponBusy ? "Checking..." : "Apply Coupon"}
              </button>
              {effectiveQuote.couponCode ? (
                <button
                  type="button"
                  className="sp-btn"
                  onClick={() => {
                    setAppliedQuote(null);
                    setCouponInput("");
                    setCouponError("");
                  }}
                >
                  <X size={13} /> Remove
                </button>
              ) : null}
            </div>

            {couponError ? (
              <div style={{ fontSize: 12.5, color: "#f43f5e", fontWeight: 600 }}>{couponError}</div>
            ) : effectiveQuote.couponCode ? (
              <div style={{ fontSize: 12.5, color: "#22c55e", fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
                <CheckCircle2 size={14} /> {effectiveQuote.message} (Discount: ₹{effectiveQuote.discountAmount})
              </div>
            ) : null}
          </div>

          {/* Step 3 & 4: Pay via UPI QR + Submit UTR */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(270px, 1fr))", gap: 16, alignItems: "start" }}>
            {/* Left: Scan & Pay QR */}
            <div className="sp-card" style={{ padding: 16, display: "grid", gap: 12, textAlign: "center", background: "var(--surface-2)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 13.5, fontWeight: 800 }}>3. Scan &amp; Pay Exact Amount</span>
                <span style={{ fontSize: 19, fontWeight: 900, color: "#22c55e" }}>
                  ₹{effectiveQuote.finalAmount}
                  {effectiveQuote.discountAmount > 0 ? (
                    <s style={{ fontSize: 12, color: "var(--muted)", marginLeft: 6 }}>₹{effectiveQuote.originalAmount}</s>
                  ) : null}
                </span>
              </div>

              <div
                style={{
                  margin: "0 auto",
                  padding: 10,
                  borderRadius: 16,
                  background: "#090b10",
                  border: "1px solid rgba(255,255,255,0.12)",
                  width: "fit-content",
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={qrSrc}
                  alt="PhonePe UPI QR Code for PURENDAR CHAUHAN"
                  onError={() => {
                    if (qrSrc !== "/upi-qr.png") setQrSrc("/upi-qr.png");
                  }}
                  style={{ width: 215, height: 227, objectFit: "contain", borderRadius: 10, display: "block" }}
                />
              </div>

              <div style={{ fontSize: 13, fontWeight: 800 }}>{upiInfo.payeeName}</div>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                  padding: "8px 12px",
                  borderRadius: 10,
                  background: "var(--surface)",
                  border: "1px solid var(--border)",
                }}
              >
                <code style={{ fontSize: 13, fontWeight: 800, overflowWrap: "anywhere" }}>{upiInfo.upiId}</code>
                <button
                  type="button"
                  className="sp-btn"
                  style={{ padding: "5px 10px", fontSize: 12, flexShrink: 0 }}
                  onClick={handleCopyUpi}
                >
                  {copiedUpi ? <Check size={13} color="#22c55e" /> : <Copy size={13} />} {copiedUpi ? "Copied" : "Copy"}
                </button>
              </div>

              <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
                <a
                  href={upiDeepLink}
                  className="sp-btn sp-btn-primary"
                  style={{ flex: 1, minWidth: 160, justifyContent: "center", textDecoration: "none" }}
                >
                  <ExternalLink size={14} /> Open UPI App (₹{effectiveQuote.finalAmount})
                </a>
                <a
                  href={qrSrc}
                  download="StudyPlanner-UPI-QR.png"
                  className="sp-btn"
                  style={{ justifyContent: "center", textDecoration: "none" }}
                >
                  <Download size={14} /> Save QR
                </a>
              </div>
              <div style={{ fontSize: 11.5, color: "var(--muted)" }}>
                Works with PhonePe, Google Pay, Paytm &amp; BHIM UPI.
              </div>
            </div>

            {/* Right: Submit UTR Form */}
            <form onSubmit={handleSubmitUpi} className="sp-card" style={{ padding: 16, display: "grid", gap: 11 }}>
              <div style={{ fontSize: 13.5, fontWeight: 800 }}>4. Enter UTR to Verify &amp; Activate</div>

              <div
                style={{
                  padding: "9px 12px",
                  borderRadius: 10,
                  background: "var(--surface-2)",
                  fontSize: 12.5,
                  display: "grid",
                  gap: 4,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Selected Plan:</span>
                  <b>{selectedPlan.plan_name}</b>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Plan Price:</span>
                  <span>₹{effectiveQuote.originalAmount}</span>
                </div>
                {effectiveQuote.discountAmount > 0 && (
                  <div style={{ display: "flex", justifyContent: "space-between", color: "#22c55e" }}>
                    <span>Coupon ({effectiveQuote.couponCode}):</span>
                    <b>- ₹{effectiveQuote.discountAmount}</b>
                  </div>
                )}
                <div style={{ display: "flex", justifyContent: "space-between", borderTop: "1px solid var(--border)", paddingTop: 4, fontSize: 14 }}>
                  <b>Total Payable:</b>
                  <b style={{ color: "#22c55e" }}>₹{effectiveQuote.finalAmount}</b>
                </div>
              </div>

              <label style={{ fontSize: 12.5, fontWeight: 700, display: "grid", gap: 4 }}>
                12-Digit UPI UTR / Reference Number *
                <input
                  className="adm-inp"
                  placeholder="e.g. 435189023412"
                  value={utrInput}
                  onChange={(e) => setUtrInput(e.target.value.toUpperCase())}
                  required
                />
              </label>

              <label style={{ fontSize: 12.5, fontWeight: 700, display: "grid", gap: 4 }}>
                Note (optional)
                <input
                  className="adm-inp"
                  placeholder="e.g. Paid via PhonePe / GPay"
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                />
              </label>

              <div style={{ display: "grid", gap: 5 }}>
                <span style={{ fontSize: 12.5, fontWeight: 700 }}>Payment Screenshot (optional, max 5 MB)</span>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <label className="sp-btn" style={{ padding: "7px 12px", fontSize: 12.5, cursor: "pointer" }}>
                    <Upload size={13} /> {proofFile ? "Change Screenshot" : "Attach Screenshot"}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      style={{ display: "none" }}
                      onChange={(e) => setProofFile(e.target.files?.[0] || null)}
                    />
                  </label>
                  {proofFile ? (
                    <span style={{ fontSize: 12, color: "var(--muted)", display: "flex", alignItems: "center", gap: 5 }}>
                      {proofFile.name}
                      <button
                        type="button"
                        onClick={() => setProofFile(null)}
                        style={{ background: "none", border: "none", color: "#f43f5e", cursor: "pointer", padding: 2 }}
                        aria-label="Clear file"
                      >
                        <X size={13} />
                      </button>
                    </span>
                  ) : null}
                </div>
              </div>

              {submitBanner && (
                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    fontSize: 12.5,
                    fontWeight: 600,
                    background: submitBanner.kind === "ok" ? "rgba(34,197,94,0.14)" : "rgba(244,63,94,0.14)",
                    color: submitBanner.kind === "ok" ? "#22c55e" : "#f43f5e",
                  }}
                >
                  {submitBanner.text}
                </div>
              )}

              <button
                type="submit"
                className="sp-btn sp-btn-primary"
                disabled={submitBusy}
                style={{ justifyContent: "center", padding: "11px 16px", fontWeight: 800 }}
              >
                <ShieldCheck size={16} />{" "}
                {submitBusy ? "Submitting Payment..." : `Submit ₹${effectiveQuote.finalAmount} Payment for Verification`}
              </button>
              <div style={{ fontSize: 11.5, color: "var(--muted)" }}>
                Admin verifies your UTR (usually within minutes) and activates your pass automatically across all devices.
              </div>
            </form>
          </div>
        </section>
      )}

      {/* VERIFICATION REQUESTS / ORDERS STATUS */}
      {profile && orders.length > 0 && (
        <section className="sp-card" style={{ marginTop: 14, padding: 18, display: "grid", gap: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 800 }}>Your UPI Verification Requests ({orders.length})</h3>
          </div>
          <div style={{ display: "grid", gap: 9 }}>
            {orders.map((ord) => {
              const isPending = ord.status === "pending_verification";
              const isApproved = ord.status === "completed";
              const color = isPending ? "#f59e0b" : isApproved ? "#22c55e" : "#f43f5e";
              const Icon = isPending ? Clock : isApproved ? CheckCircle2 : XCircle;
              return (
                <div
                  key={ord.order_id}
                  style={{
                    padding: "11px 13px",
                    borderRadius: 11,
                    background: "var(--surface-2)",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 10,
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ display: "grid", gap: 3 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                      <Icon size={14} color={color} />
                      <strong style={{ fontSize: 13.5 }}>{ord.plan_name}</strong>
                      <span className="sp-badge" style={{ background: `${color}22`, color, fontWeight: 800 }}>
                        {ord.status.replace("_", " ").toUpperCase()}
                      </span>
                      {ord.coupon_code ? <span className="sp-badge sp-badge-free">{ord.coupon_code}</span> : null}
                    </div>
                    <div style={{ fontSize: 12, color: "var(--muted)" }}>
                      Order <code>{ord.order_id}</code> · UTR <code>{ord.utr}</code> · {fmtDateTime(ord.created_at)}
                    </div>
                    {ord.admin_note ? (
                      <div style={{ fontSize: 12, color }}>{ord.admin_note}</div>
                    ) : null}
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <strong style={{ fontSize: 15 }}>₹{Number(ord.final_amount || 0).toFixed(0)}</strong>
                    {isPending ? (
                      confirmCancelOrderId === ord.order_id ? (
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            type="button"
                            className="sp-btn"
                            style={{ padding: "5px 9px", fontSize: 11.5, background: "#f43f5e", color: "#fff" }}
                            disabled={cancellingId === ord.order_id}
                            onClick={() => handleCancelOrder(ord.order_id)}
                          >
                            Confirm Cancel
                          </button>
                          <button
                            type="button"
                            className="sp-btn"
                            style={{ padding: "5px 9px", fontSize: 11.5 }}
                            onClick={() => setConfirmCancelOrderId(null)}
                          >
                            Keep
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="sp-btn"
                          style={{ padding: "5px 10px", fontSize: 12, color: "#f43f5e" }}
                          onClick={() => setConfirmCancelOrderId(ord.order_id)}
                        >
                          Cancel
                        </button>
                      )
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Existing Available Packages Summary (if admin seeded multiple Supabase packages) */}
      {catalogPackages.length > 0 && checkoutOpen && (
        <section className="sp-card" style={{ marginTop: 14, padding: 16 }}>
          <h3 style={{ margin: "0 0 10px", fontSize: 14.5, fontWeight: 800, color: "var(--muted)" }}>
            Included Exam Boards &amp; Synced Catalog
          </h3>
          <div style={{ display: "grid", gap: 8 }}>
            {catalogPackages.map((pkg) => (
              <div key={pkg.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <span style={{ fontWeight: 700, fontSize: 13.5 }}>{pkg.name}</span>
                <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                  {pkg.includes.map((inc) => (
                    <span key={inc} className="mmh-pkg-pill">
                      {inc.toUpperCase()}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {profile && (
        <PaymentReceiptsModal
          open={receiptsOpen}
          onClose={() => setReceiptsOpen(false)}
          receipts={payments}
          loading={refreshing}
          onRefresh={() => loadData(true)}
          userName={displayName}
          userEmail={profile.email}
        />
      )}
    </main>
  );
}
