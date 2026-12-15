"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Crown, Receipt, RefreshCw } from "lucide-react";
import { apiJson } from "@/lib/api";
import { fetchAndCacheProfile, getLocalProfile, saveLocalProfile } from "@/lib/supabase";
import type { CatalogPackage, PaymentReceipt, UserPass, UserProfile } from "@/lib/types";
import { PaymentReceiptsModal } from "@/components/profile/PaymentReceiptsModal";

function fmtDate(raw?: string | number | null): string {
  if (!raw) return "—";
  const d = typeof raw === "number" ? new Date(raw * 1000) : new Date(raw);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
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
  const [exploreOpen, setExploreOpen] = useState(false);

  const loadData = useCallback(async (spin = false) => {
    if (spin) setRefreshing(true);
    try {
      const cached = await fetchAndCacheProfile(true);
      if (!cached) {
        setProfile(null);
        setLoading(false);
        return;
      }
      setProfile(cached);
      setPasses(cached.passes || []);

      const data = await apiJson<{
        profile?: Partial<UserProfile>;
        passes?: UserPass[];
        catalogPackages?: CatalogPackage[];
        payments?: PaymentReceipt[];
      }>("/profile/me").catch(() => null);

      if (data) {
        const mergedPasses = data.passes || cached.passes || [];
        setPasses(mergedPasses);
        setCatalogPackages(data.catalogPackages || []);
        setPayments(data.payments || []);
        if (data.profile) {
          saveLocalProfile({ ...cached, ...data.profile, passes: mergedPasses });
        }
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
    loadData(false);
  }, [loadData]);

  const nowS = Math.floor(Date.now() / 1000);
  const activeCount = useMemo(() => passes.filter((p) => p.exp > nowS).length, [passes, nowS]);

  if (loading && !profile) {
    return (
      <main className="mmh-prof-wrap">
        <div className="sp-card" style={{ padding: 28, textAlign: "center", color: "var(--muted)" }}>
          Loading passes...
        </div>
      </main>
    );
  }

  if (!profile) {
    return (
      <main className="mmh-prof-wrap">
        <div className="sp-card" style={{ padding: 32, textAlign: "center" }}>
          <h2 style={{ margin: "0 0 8px" }}>Sign in to view My Passes</h2>
          <p style={{ color: "var(--muted)", margin: "0 0 18px", fontSize: 13.5 }}>
            Check your active exam passes, validity, and payment receipts.
          </p>
          <button
            type="button"
            className="sp-btn sp-btn-primary"
            onClick={() => window.dispatchEvent(new Event("spOpenAuth"))}
          >
            Login / Create Account
          </button>
        </div>
      </main>
    );
  }

  const displayName = profile.full_name || profile.username || profile.email;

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
              {activeCount} active · {passes.length} total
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

      {passes.length === 0 ? (
        <div className="sp-card" style={{ padding: 26, textAlign: "center", marginBottom: 16 }}>
          <Crown size={32} color="#f59e0b" style={{ margin: "0 auto 8px" }} />
          <h3 style={{ margin: "0 0 6px", fontSize: 17 }}>No active pass yet</h3>
          <p style={{ margin: "0 0 14px", fontSize: 13, color: "var(--muted)" }}>
            Practice free mocks anytime, or explore Complete Pass plans to unlock all SSC, Railway, IB &amp; UP Police papers.
          </p>
          <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
            <Link href="/exams?b=ssc" className="sp-btn sp-btn-primary">
              Go &amp; practice
            </Link>
            <button type="button" className="sp-btn" onClick={() => setExploreOpen(true)}>
              Explore passes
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
                    onClick={() => setExploreOpen(true)}
                  >
                    {isActive ? "Extend" : "Renew Pass"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Action Cards matching mockmatrixhub.in/my-passes */}
      <div className="mmh-pass-links">
        <button type="button" className="sp-card mmh-bill-row" onClick={() => setReceiptsOpen(true)}>
          <span className="mmh-bill-ico" style={{ background: "rgba(59, 130, 246, 0.14)", color: "var(--primary)" }}>
            <Receipt size={18} />
          </span>
          <span style={{ flex: 1, textAlign: "left" }}>
            <strong>Payment receipts</strong>
            <small>All your payments — download as image</small>
          </span>
          <ChevronRight size={17} color="var(--muted)" />
        </button>

        <button id="explore" type="button" className="sp-card mmh-bill-row" onClick={() => setExploreOpen((s) => !s)}>
          <span className="mmh-bill-ico" style={{ background: "rgba(245, 158, 11, 0.14)", color: "#f59e0b" }}>
            <Crown size={18} />
          </span>
          <span style={{ flex: 1, textAlign: "left" }}>
            <strong>Explore passes</strong>
            <small>See all packages and plans</small>
          </span>
          <ChevronRight size={17} color="var(--muted)" />
        </button>
      </div>

      {exploreOpen && (
        <section className="sp-card" style={{ marginTop: 14, padding: 18 }}>
          <h3 style={{ margin: "0 0 10px", fontSize: 16, fontWeight: 800 }}>Available Packages &amp; Plans</h3>
          {catalogPackages.length === 0 ? (
            <p style={{ margin: 0, fontSize: 13, color: "var(--muted)" }}>
              No packages configured yet. Visit <Link href="/contact-us" style={{ color: "var(--primary)" }}>Contact Us</Link> for pass activation help.
            </p>
          ) : (
            <div style={{ display: "grid", gap: 10 }}>
              {catalogPackages.map((pkg) => (
                <div key={pkg.id} className="sp-card" style={{ padding: 14 }}>
                  <div style={{ fontWeight: 800, fontSize: 15 }}>{pkg.name}</div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                    {pkg.includes.map((inc) => (
                      <span key={inc} className="mmh-pkg-pill">
                        {inc.toUpperCase()}
                      </span>
                    ))}
                  </div>
                  {pkg.plans.length > 0 ? (
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
                      {pkg.plans.map((pl) => (
                        <div key={pl.id} className="sp-card" style={{ padding: "8px 12px", fontSize: 12.5 }}>
                          <strong>{pl.plan_name}</strong> · {pl.duration_days}d ·{" "}
                          <span style={{ color: "var(--emerald)", fontWeight: 800 }}>
                            ₹{pl.sale_price ?? pl.price_inr}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 8 }}>
                      All-access bundle covering {pkg.includes.map((x) => x.toUpperCase()).join(", ") || "all boards"}.
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <PaymentReceiptsModal
        open={receiptsOpen}
        onClose={() => setReceiptsOpen(false)}
        receipts={payments}
        loading={refreshing}
        onRefresh={() => loadData(true)}
        userName={displayName}
        userEmail={profile.email}
      />
    </main>
  );
}
