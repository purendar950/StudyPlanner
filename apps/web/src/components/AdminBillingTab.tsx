"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  CheckCircle2,
  Eye,
  Plus,
  QrCode,
  RefreshCw,
  Tag,
  Trash2,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import { apiJson } from "@/lib/api";
import type { BillingOrder, BillingPlan } from "@/lib/types";

interface AdminCoupon {
  code: string;
  title: string;
  discount_type: "fixed_price" | "flat" | "percent";
  discount_value: number;
  min_amount: number;
  plan_ids: string[];
  max_uses: number;
  used_count: number;
  expires_at: string;
  partner_name: string;
  is_active: boolean;
}

interface AdminBillingConfig {
  upi: {
    upi_id: string;
    payee_name: string;
    qr_url: string;
    custom_qr_key?: string;
    promo_text: string;
  };
  plans: BillingPlan[];
  coupons: AdminCoupon[];
  updated_at?: string;
}

interface OrderCounts {
  total: number;
  pending_verification: number;
  completed: number;
  rejected: number;
  cancelled: number;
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

export function AdminBillingTab({
  onToast,
  onVerified,
}: {
  onToast: (msg: string) => void;
  onVerified: () => void;
}) {
  const [subTab, setSubTab] = useState<"orders" | "coupons" | "plans" | "upi">("orders");
  const [statusFilter, setStatusFilter] = useState<string>("pending_verification");
  const [orders, setOrders] = useState<BillingOrder[]>([]);
  const [counts, setCounts] = useState<OrderCounts>({
    total: 0,
    pending_verification: 0,
    completed: 0,
    rejected: 0,
    cancelled: 0,
  });
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [noteByOrder, setNoteByOrder] = useState<Record<string, string>>({});
  const [proofPreview, setProofPreview] = useState<{ orderId: string; url: string } | null>(null);

  const [config, setConfig] = useState<AdminBillingConfig | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(false);

  // UPI settings form
  const [upiId, setUpiId] = useState("");
  const [payeeName, setPayeeName] = useState("");
  const [promoText, setPromoText] = useState("");
  const [savingUpi, setSavingUpi] = useState(false);
  const [uploadingQr, setUploadingQr] = useState(false);

  // Plan editor state
  const [planForm, setPlanForm] = useState({
    id: "",
    package_id: "all-access",
    package_name: "Complete All-Exams Pass",
    plan_name: "",
    description: "",
    duration_days: "365",
    price_inr: "149",
    mrp_inr: "299",
    includes: "all, ssc, railway, rrb, cop, ib, dsssb",
    badge: "",
    is_active: true,
  });
  const [savingPlan, setSavingPlan] = useState(false);

  // Coupon editor state
  const [couponForm, setCouponForm] = useState({
    code: "",
    title: "",
    discount_type: "fixed_price" as "fixed_price" | "flat" | "percent",
    discount_value: "99",
    min_amount: "0",
    plan_ids: "",
    max_uses: "0",
    expires_at: "",
    partner_name: "",
    is_active: true,
  });
  const [savingCoupon, setSavingCoupon] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<{ kind: "plan" | "coupon"; id: string } | null>(null);

  const loadOrders = useCallback(
    async (filterVal = statusFilter) => {
      setLoadingOrders(true);
      try {
        const res = await apiJson<{ ok: boolean; counts: OrderCounts; orders: BillingOrder[] }>(
          `/admin/billing/orders?status=${encodeURIComponent(filterVal)}`,
        );
        setCounts(res.counts);
        setOrders(res.orders || []);
      } catch (err) {
        onToast(err instanceof Error ? err.message : "Failed to load orders");
      } finally {
        setLoadingOrders(false);
      }
    },
    [onToast, statusFilter],
  );

  const loadConfig = useCallback(async () => {
    setLoadingConfig(true);
    try {
      const res = await apiJson<{ ok: boolean; config: AdminBillingConfig }>("/admin/billing/config");
      setConfig(res.config);
      setUpiId(res.config.upi.upi_id || "");
      setPayeeName(res.config.upi.payee_name || "");
      setPromoText(res.config.upi.promo_text || "");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to load billing config");
    } finally {
      setLoadingConfig(false);
    }
  }, [onToast]);

  useEffect(() => {
    loadOrders(statusFilter);
  }, [loadOrders, statusFilter]);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  async function handleVerifyOrder(orderId: string, action: "approve" | "reject") {
    setBusyOrderId(orderId);
    try {
      const note = (noteByOrder[orderId] || "").trim();
      await apiJson(`/admin/billing/orders/${encodeURIComponent(orderId)}/verify`, {
        method: "POST",
        body: JSON.stringify({ action, note }),
      });
      onToast(action === "approve" ? `Approved ${orderId} & activated pass!` : `Rejected ${orderId}`);
      await loadOrders(statusFilter);
      await loadConfig();
      onVerified();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Verification action failed");
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handleRetryPass(orderId: string) {
    setBusyOrderId(orderId);
    try {
      await apiJson(`/admin/billing/orders/${encodeURIComponent(orderId)}/retry-pass`, {
        method: "POST",
      });
      onToast(`Pass activated for ${orderId}!`);
      await loadOrders(statusFilter);
      await loadConfig();
      onVerified();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Could not activate pass");
    } finally {
      setBusyOrderId(null);
    }
  }

  async function handleOpenProof(order: BillingOrder) {
    if (!order.proof_key) return;
    try {
      const res = await apiJson<{ ok: boolean; url: string }>(
        `/admin/billing/proof?key=${encodeURIComponent(order.proof_key)}`,
      );
      setProofPreview({ orderId: order.order_id, url: res.url });
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to load screenshot");
    }
  }

  async function handleSaveUpi(e: React.FormEvent) {
    e.preventDefault();
    setSavingUpi(true);
    try {
      await apiJson("/admin/billing/upi-settings", {
        method: "POST",
        body: JSON.stringify({
          upi_id: upiId.trim(),
          payee_name: payeeName.trim(),
          promo_text: promoText.trim(),
        }),
      });
      onToast("UPI settings saved");
      await loadConfig();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed saving UPI settings");
    } finally {
      setSavingUpi(false);
    }
  }

  async function handleResetCustomQr() {
    setSavingUpi(true);
    try {
      await apiJson("/admin/billing/upi-settings", {
        method: "POST",
        body: JSON.stringify({
          upi_id: upiId.trim(),
          payee_name: payeeName.trim(),
          promo_text: promoText.trim(),
          reset_custom_qr: true,
        }),
      });
      onToast("Reverted to default /upi-qr.png");
      await loadConfig();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed resetting QR");
    } finally {
      setSavingUpi(false);
    }
  }

  async function handleQrFileUpload(file: File | null) {
    if (!file) return;
    setUploadingQr(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      await apiJson("/admin/billing/qr-upload", { method: "POST", body: fd });
      onToast("Custom UPI QR uploaded");
      await loadConfig();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed uploading QR");
    } finally {
      setUploadingQr(false);
    }
  }

  async function handleSavePlan(e: React.FormEvent) {
    e.preventDefault();
    setSavingPlan(true);
    try {
      await apiJson("/admin/billing/plans/save", {
        method: "POST",
        body: JSON.stringify({
          id: planForm.id.trim(),
          package_id: planForm.package_id.trim() || "all-access",
          package_name: planForm.package_name.trim() || "Complete All-Exams Pass",
          plan_name: planForm.plan_name.trim(),
          description: planForm.description.trim(),
          duration_days: Number(planForm.duration_days) || 365,
          price_inr: Number(planForm.price_inr) || 149,
          mrp_inr: planForm.mrp_inr ? Number(planForm.mrp_inr) : null,
          includes: planForm.includes
            .split(",")
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean),
          badge: planForm.badge.trim(),
          is_active: planForm.is_active,
        }),
      });
      onToast(`Saved plan ${planForm.id}`);
      await loadConfig();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed saving plan");
    } finally {
      setSavingPlan(false);
    }
  }

  async function handleSaveCoupon(e: React.FormEvent) {
    e.preventDefault();
    setSavingCoupon(true);
    try {
      await apiJson("/admin/billing/coupons/save", {
        method: "POST",
        body: JSON.stringify({
          code: couponForm.code.trim().toUpperCase(),
          title: couponForm.title.trim(),
          discount_type: couponForm.discount_type,
          discount_value: Number(couponForm.discount_value) || 0,
          min_amount: Number(couponForm.min_amount) || 0,
          plan_ids: couponForm.plan_ids
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          max_uses: Number(couponForm.max_uses) || 0,
          expires_at: couponForm.expires_at.trim(),
          partner_name: couponForm.partner_name.trim(),
          is_active: couponForm.is_active,
        }),
      });
      onToast(`Saved coupon ${couponForm.code.trim().toUpperCase()}`);
      await loadConfig();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed saving coupon");
    } finally {
      setSavingCoupon(false);
    }
  }

  async function executeDelete(kind: "plan" | "coupon", id: string) {
    try {
      if (kind === "plan") {
        await apiJson(`/admin/billing/plans/${encodeURIComponent(id)}`, { method: "DELETE" });
      } else {
        await apiJson(`/admin/billing/coupons/${encodeURIComponent(id)}`, { method: "DELETE" });
      }
      setConfirmDelete(null);
      onToast(`Deleted ${kind} ${id}`);
      await loadConfig();
    } catch (err) {
      onToast(err instanceof Error ? err.message : `Failed deleting ${kind}`);
    }
  }

  const completedRevenue = useMemo(
    () =>
      orders
        .filter((o) => o.status === "completed")
        .reduce((acc, o) => acc + Number(o.final_amount || 0), 0),
    [orders],
  );

  return (
    <div style={{ display: "grid", gap: 14 }}>
      {/* Sub-navigation + summary counts */}
      <div className="sp-card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div className="att-chips-row" style={{ margin: 0 }}>
          <button
            type="button"
            className={`att-chip ${subTab === "orders" ? "is-on" : ""}`}
            onClick={() => setSubTab("orders")}
          >
            UPI Verification Queue{" "}
            {counts.pending_verification > 0 ? (
              <span style={{ background: "#f59e0b", color: "#000" }}>{counts.pending_verification}</span>
            ) : (
              <span>{counts.total}</span>
            )}
          </button>
          <button
            type="button"
            className={`att-chip ${subTab === "coupons" ? "is-on" : ""}`}
            onClick={() => setSubTab("coupons")}
          >
            <Tag size={13} /> Coupons <span>{config?.coupons.length ?? 0}</span>
          </button>
          <button
            type="button"
            className={`att-chip ${subTab === "plans" ? "is-on" : ""}`}
            onClick={() => setSubTab("plans")}
          >
            Pass Plans <span>{config?.plans.length ?? 0}</span>
          </button>
          <button
            type="button"
            className={`att-chip ${subTab === "upi" ? "is-on" : ""}`}
            onClick={() => setSubTab("upi")}
          >
            <QrCode size={13} /> UPI &amp; QR Settings
          </button>
        </div>

        <button
          type="button"
          className="sp-btn"
          style={{ padding: "7px 12px", fontSize: 12.5 }}
          onClick={() => {
            loadOrders(statusFilter);
            loadConfig();
          }}
        >
          <RefreshCw size={13} className={loadingOrders || loadingConfig ? "animate-spin" : ""} /> Refresh
        </button>
      </div>

      {/* 1. VERIFICATION QUEUE */}
      {subTab === "orders" && (
        <div style={{ display: "grid", gap: 12 }}>
          <div className="att-chips-row">
            {(
              [
                ["pending_verification", `Pending (${counts.pending_verification})`],
                ["completed", `Approved (${counts.completed})`],
                ["rejected", `Rejected (${counts.rejected})`],
                ["cancelled", `Cancelled (${counts.cancelled})`],
                ["all", `All (${counts.total})`],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                className={`att-chip ${statusFilter === k ? "is-on" : ""}`}
                onClick={() => setStatusFilter(k)}
              >
                {lbl}
              </button>
            ))}
            {statusFilter === "completed" || statusFilter === "all" ? (
              <span style={{ marginLeft: "auto", fontSize: 12.5, color: "var(--emerald)", fontWeight: 700, alignSelf: "center" }}>
                Visible Verified Revenue: ₹{completedRevenue.toFixed(0)}
              </span>
            ) : null}
          </div>

          {loadingOrders && orders.length === 0 ? (
            <div className="sp-card" style={{ padding: 24, textAlign: "center", color: "var(--muted)" }}>
              Loading UPI payment requests...
            </div>
          ) : orders.length === 0 ? (
            <div className="sp-card" style={{ padding: 28, textAlign: "center", color: "var(--muted)" }}>
              No orders in <b>{statusFilter.replace("_", " ")}</b>.
            </div>
          ) : (
            orders.map((ord) => {
              const isPending = ord.status === "pending_verification";
              const isApproved = ord.status === "completed";
              const statusColor = isPending ? "#f59e0b" : isApproved ? "#22c55e" : "#f43f5e";
              return (
                <div key={ord.order_id} className="sp-card" style={{ display: "grid", gap: 10 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <strong style={{ fontSize: 15 }}>{ord.order_id}</strong>
                        <span
                          className="sp-badge"
                          style={{ background: `${statusColor}22`, color: statusColor, fontWeight: 800 }}
                        >
                          {ord.status.replace("_", " ").toUpperCase()}
                        </span>
                        {ord.coupon_code ? (
                          <span className="sp-badge sp-badge-free">COUPON: {ord.coupon_code}</span>
                        ) : null}
                      </div>
                      <div style={{ fontSize: 13, marginTop: 4 }}>
                        Student: <b>{ord.username || ord.user_email}</b>{" "}
                        <span style={{ color: "var(--muted)" }}>({ord.user_email})</span>
                      </div>
                      <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 3 }}>
                        Plan: <b>{ord.plan_name}</b> ({ord.duration_days} days) · Submitted {fmtDateTime(ord.created_at)}
                      </div>
                    </div>

                    <div style={{ textAlign: "right" }}>
                      <div style={{ fontSize: 20, fontWeight: 900, color: "var(--emerald)" }}>
                        ₹{Number(ord.final_amount || 0).toFixed(0)}
                      </div>
                      {ord.discount_amount > 0 ? (
                        <div style={{ fontSize: 11.5, color: "var(--muted)" }}>
                          <s>₹{ord.original_amount}</s> · Saved ₹{ord.discount_amount}
                        </div>
                      ) : null}
                    </div>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 10,
                      flexWrap: "wrap",
                      padding: "9px 12px",
                      borderRadius: 10,
                      background: "var(--surface-2)",
                      fontSize: 12.5,
                    }}
                  >
                    <div>
                      UTR / Ref: <code style={{ fontWeight: 800, fontSize: 13.5, color: "var(--text)" }}>{ord.utr}</code>
                      {ord.payer_note ? (
                        <span style={{ marginLeft: 10, color: "var(--muted)" }}>Note: “{ord.payer_note}”</span>
                      ) : null}
                    </div>

                    {ord.proof_key ? (
                      <button
                        type="button"
                        className="sp-btn"
                        style={{ padding: "5px 10px", fontSize: 12 }}
                        onClick={() => handleOpenProof(ord)}
                      >
                        <Eye size={13} /> View Screenshot Proof
                      </button>
                    ) : (
                      <span style={{ fontSize: 12, color: "var(--muted)" }}>No screenshot attached</span>
                    )}
                  </div>

                  {isPending ? (
                    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                      <input
                        className="adm-inp"
                        style={{ flex: 1, minWidth: 200 }}
                        placeholder="Optional admin remark (e.g. Verified in PhonePe / Invalid UTR)"
                        value={noteByOrder[ord.order_id] || ""}
                        onChange={(e) => setNoteByOrder((p) => ({ ...p, [ord.order_id]: e.target.value }))}
                      />
                      <button
                        type="button"
                        className="sp-btn sp-btn-primary"
                        disabled={busyOrderId === ord.order_id}
                        onClick={() => handleVerifyOrder(ord.order_id, "approve")}
                      >
                        <CheckCircle2 size={14} />{" "}
                        {busyOrderId === ord.order_id ? "Processing..." : "Approve & Activate Pass"}
                      </button>
                      <button
                        type="button"
                        className="sp-btn"
                        style={{ color: "#f43f5e", borderColor: "rgba(244,63,94,0.35)" }}
                        disabled={busyOrderId === ord.order_id}
                        onClick={() => handleVerifyOrder(ord.order_id, "reject")}
                      >
                        <XCircle size={14} /> Reject
                      </button>
                    </div>
                  ) : (
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <div style={{ fontSize: 12, color: "var(--muted)" }}>
                        {ord.admin_note ? `Remark: ${ord.admin_note}` : null}
                        {ord.verified_by ? ` · By ${ord.verified_by} on ${fmtDateTime(ord.verified_at)}` : null}
                        {ord.pass_exp ? ` · Pass valid till ${fmtDateTime(ord.pass_exp)}` : null}
                      </div>
                      {isApproved && !ord.pass_exp ? (
                        <button
                          type="button"
                          className="sp-btn sp-btn-primary"
                          style={{ padding: "5px 11px", fontSize: 12 }}
                          disabled={busyOrderId === ord.order_id}
                          onClick={() => handleRetryPass(ord.order_id)}
                        >
                          <RefreshCw size={12} /> {busyOrderId === ord.order_id ? "Activating..." : "Retry Pass Activation"}
                        </button>
                      ) : null}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* 2. COUPONS MANAGER */}
      {subTab === "coupons" && config && (
        <div style={{ display: "grid", gap: 14 }}>
          <form className="sp-card" onSubmit={handleSaveCoupon} style={{ display: "grid", gap: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <b>Create / Update Coupon Code</b>
              <span style={{ fontSize: 12, color: "var(--muted)" }}>Example: SP2026 → fixed_price 99</span>
            </div>
            <div className="adm-3col">
              <input
                className="adm-inp"
                placeholder="Code (e.g. SP2026)"
                value={couponForm.code}
                onChange={(e) => setCouponForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                required
              />
              <input
                className="adm-inp"
                placeholder="Display Title (e.g. Pay Only ₹99 for 1 Year)"
                value={couponForm.title}
                onChange={(e) => setCouponForm((p) => ({ ...p, title: e.target.value }))}
              />
              <input
                className="adm-inp"
                placeholder="Partner / Campaign Name"
                value={couponForm.partner_name}
                onChange={(e) => setCouponForm((p) => ({ ...p, partner_name: e.target.value }))}
              />
            </div>
            <div className="adm-3col">
              <select
                className="adm-inp"
                value={couponForm.discount_type}
                onChange={(e) =>
                  setCouponForm((p) => ({
                    ...p,
                    discount_type: e.target.value as "fixed_price" | "flat" | "percent",
                  }))
                }
              >
                <option value="fixed_price">Final Fixed Price (₹)</option>
                <option value="flat">Flat Discount Off (₹)</option>
                <option value="percent">Percent Discount (%)</option>
              </select>
              <input
                className="adm-inp"
                type="number"
                min={1}
                placeholder="Value (e.g. 99)"
                value={couponForm.discount_value}
                onChange={(e) => setCouponForm((p) => ({ ...p, discount_value: e.target.value }))}
                required
              />
              <input
                className="adm-inp"
                type="number"
                min={0}
                placeholder="Min Plan Amount ₹ (0 = any)"
                value={couponForm.min_amount}
                onChange={(e) => setCouponForm((p) => ({ ...p, min_amount: e.target.value }))}
              />
            </div>
            <div className="adm-3col">
              <input
                className="adm-inp"
                placeholder="Plan IDs (comma separated or blank=all)"
                value={couponForm.plan_ids}
                onChange={(e) => setCouponForm((p) => ({ ...p, plan_ids: e.target.value }))}
              />
              <input
                className="adm-inp"
                type="number"
                min={0}
                placeholder="Max Uses (0 = unlimited)"
                value={couponForm.max_uses}
                onChange={(e) => setCouponForm((p) => ({ ...p, max_uses: e.target.value }))}
              />
              <input
                className="adm-inp"
                type="datetime-local"
                value={couponForm.expires_at}
                onChange={(e) => setCouponForm((p) => ({ ...p, expires_at: e.target.value }))}
              />
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={couponForm.is_active}
                  onChange={(e) => setCouponForm((p) => ({ ...p, is_active: e.target.checked }))}
                />
                Coupon Active
              </label>
              <button type="submit" className="sp-btn sp-btn-primary" disabled={savingCoupon}>
                <Plus size={14} /> {savingCoupon ? "Saving..." : "Save Coupon"}
              </button>
            </div>
          </form>

          <div className="sp-card" style={{ display: "grid", gap: 10 }}>
            <b>Configured Coupons ({config.coupons.length})</b>
            {config.coupons.map((c) => (
              <div
                key={c.code}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 10,
                  padding: "10px 12px",
                  borderRadius: 10,
                  background: "var(--surface-2)",
                  flexWrap: "wrap",
                }}
              >
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <code style={{ fontWeight: 900, fontSize: 14 }}>{c.code}</code>
                    <span className={`sp-badge ${c.is_active ? "sp-badge-free" : ""}`}>
                      {c.is_active ? "ACTIVE" : "DISABLED"}
                    </span>
                    <span style={{ fontSize: 12.5, fontWeight: 700, color: "var(--emerald)" }}>
                      {c.discount_type === "fixed_price"
                        ? `Pay ₹${c.discount_value}`
                        : c.discount_type === "percent"
                          ? `${c.discount_value}% OFF`
                          : `₹${c.discount_value} OFF`}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 3 }}>
                    {c.title} · Used {c.used_count}
                    {c.max_uses > 0 ? ` / ${c.max_uses}` : " (unlimited)"}
                    {c.plan_ids?.length ? ` · Plans: ${c.plan_ids.join(", ")}` : ""}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className="sp-btn"
                    style={{ padding: "5px 10px", fontSize: 12 }}
                    onClick={() =>
                      setCouponForm({
                        code: c.code,
                        title: c.title || "",
                        discount_type: c.discount_type,
                        discount_value: String(c.discount_value),
                        min_amount: String(c.min_amount || 0),
                        plan_ids: (c.plan_ids || []).join(", "),
                        max_uses: String(c.max_uses || 0),
                        expires_at: c.expires_at || "",
                        partner_name: c.partner_name || "",
                        is_active: c.is_active,
                      })
                    }
                  >
                    Edit
                  </button>
                  {confirmDelete?.kind === "coupon" && confirmDelete.id === c.code ? (
                    <button
                      type="button"
                      className="sp-btn"
                      style={{ padding: "5px 10px", fontSize: 12, background: "#f43f5e", color: "#fff" }}
                      onClick={() => executeDelete("coupon", c.code)}
                    >
                      Confirm Delete
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="sp-btn"
                      style={{ padding: "5px 10px", fontSize: 12, color: "#f43f5e" }}
                      onClick={() => setConfirmDelete({ kind: "coupon", id: c.code })}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. PASS PLANS MANAGER */}
      {subTab === "plans" && config && (
        <div style={{ display: "grid", gap: 14 }}>
          <form className="sp-card" onSubmit={handleSavePlan} style={{ display: "grid", gap: 10 }}>
            <b>Create / Edit Pass Plan</b>
            <div className="adm-3col">
              <input
                className="adm-inp"
                placeholder="Plan ID (e.g. all-1y)"
                value={planForm.id}
                onChange={(e) => setPlanForm((p) => ({ ...p, id: e.target.value }))}
                required
              />
              <input
                className="adm-inp"
                placeholder="Package ID (e.g. all-access)"
                value={planForm.package_id}
                onChange={(e) => setPlanForm((p) => ({ ...p, package_id: e.target.value }))}
                required
              />
              <input
                className="adm-inp"
                placeholder="Package Name"
                value={planForm.package_name}
                onChange={(e) => setPlanForm((p) => ({ ...p, package_name: e.target.value }))}
                required
              />
            </div>
            <div className="adm-3col">
              <input
                className="adm-inp"
                placeholder="Plan Name (e.g. 1 Year All Exams Pass)"
                value={planForm.plan_name}
                onChange={(e) => setPlanForm((p) => ({ ...p, plan_name: e.target.value }))}
                required
              />
              <input
                className="adm-inp"
                type="number"
                min={1}
                placeholder="Price ₹ (e.g. 149)"
                value={planForm.price_inr}
                onChange={(e) => setPlanForm((p) => ({ ...p, price_inr: e.target.value }))}
                required
              />
              <input
                className="adm-inp"
                type="number"
                min={1}
                placeholder="MRP ₹ (strikethrough e.g. 299)"
                value={planForm.mrp_inr}
                onChange={(e) => setPlanForm((p) => ({ ...p, mrp_inr: e.target.value }))}
              />
            </div>
            <div className="adm-3col">
              <input
                className="adm-inp"
                type="number"
                min={1}
                placeholder="Duration Days (e.g. 365)"
                value={planForm.duration_days}
                onChange={(e) => setPlanForm((p) => ({ ...p, duration_days: e.target.value }))}
                required
              />
              <input
                className="adm-inp"
                placeholder="Includes Boards (all, ssc, railway...)"
                value={planForm.includes}
                onChange={(e) => setPlanForm((p) => ({ ...p, includes: e.target.value }))}
              />
              <input
                className="adm-inp"
                placeholder="Badge (e.g. MOST POPULAR)"
                value={planForm.badge}
                onChange={(e) => setPlanForm((p) => ({ ...p, badge: e.target.value }))}
              />
            </div>
            <input
              className="adm-inp"
              placeholder="Description"
              value={planForm.description}
              onChange={(e) => setPlanForm((p) => ({ ...p, description: e.target.value }))}
            />
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={planForm.is_active}
                  onChange={(e) => setPlanForm((p) => ({ ...p, is_active: e.target.checked }))}
                />
                Plan Visible &amp; Purchasable
              </label>
              <button type="submit" className="sp-btn sp-btn-primary" disabled={savingPlan}>
                <Check size={14} /> {savingPlan ? "Saving..." : "Save Plan"}
              </button>
            </div>
          </form>

          <div className="sp-card" style={{ display: "grid", gap: 10 }}>
            <b>Pass Plans ({config.plans.length})</b>
            {config.plans.map((pl) => (
              <div
                key={pl.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 10,
                  padding: "10px 12px",
                  borderRadius: 10,
                  background: "var(--surface-2)",
                  flexWrap: "wrap",
                }}
              >
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <strong>{pl.plan_name}</strong>
                    <code>{pl.id}</code>
                    <span className={`sp-badge ${pl.is_active ? "sp-badge-free" : ""}`}>
                      {pl.is_active ? "ACTIVE" : "HIDDEN"}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 3 }}>
                    ₹{pl.price_inr} {pl.mrp_inr ? `(MRP ₹${pl.mrp_inr}) ` : ""}· {pl.duration_days} days · Pkg: {pl.package_id} ({(pl.includes || []).join(", ")})
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className="sp-btn"
                    style={{ padding: "5px 10px", fontSize: 12 }}
                    onClick={() =>
                      setPlanForm({
                        id: pl.id,
                        package_id: pl.package_id,
                        package_name: pl.package_name || "Complete All-Exams Pass",
                        plan_name: pl.plan_name,
                        description: pl.description || "",
                        duration_days: String(pl.duration_days),
                        price_inr: String(pl.price_inr),
                        mrp_inr: pl.mrp_inr ? String(pl.mrp_inr) : "",
                        includes: (pl.includes || []).join(", "),
                        badge: pl.badge || "",
                        is_active: pl.is_active,
                      })
                    }
                  >
                    Edit
                  </button>
                  {confirmDelete?.kind === "plan" && confirmDelete.id === pl.id ? (
                    <button
                      type="button"
                      className="sp-btn"
                      style={{ padding: "5px 10px", fontSize: 12, background: "#f43f5e", color: "#fff" }}
                      onClick={() => executeDelete("plan", pl.id)}
                    >
                      Confirm Delete
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="sp-btn"
                      style={{ padding: "5px 10px", fontSize: 12, color: "#f43f5e" }}
                      onClick={() => setConfirmDelete({ kind: "plan", id: pl.id })}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. UPI & QR SETTINGS */}
      {subTab === "upi" && config && (
        <div className="sp-card" style={{ display: "grid", gap: 14 }}>
          <b>Direct UPI &amp; QR Configuration</b>
          <div style={{ display: "flex", gap: 18, flexWrap: "wrap", alignItems: "flex-start" }}>
            <div style={{ textAlign: "center" }}>
              <div style={{ padding: 10, borderRadius: 14, background: "#0b0b0f", border: "1px solid var(--border)", display: "inline-block" }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={config.upi.custom_qr_key ? `/api/billing/qr-image?v=${encodeURIComponent(config.updated_at || "")}` : "/upi-qr.png"}
                  alt="Current UPI QR"
                  style={{ width: 170, height: 180, objectFit: "contain", borderRadius: 8 }}
                />
              </div>
              <div style={{ marginTop: 8, display: "flex", gap: 6, justifyContent: "center", flexWrap: "wrap" }}>
                <label className="sp-btn" style={{ padding: "6px 10px", fontSize: 12, cursor: "pointer" }}>
                  <Upload size={13} /> {uploadingQr ? "Uploading..." : "Upload Custom QR"}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    style={{ display: "none" }}
                    onChange={(e) => handleQrFileUpload(e.target.files?.[0] || null)}
                  />
                </label>
                {config.upi.custom_qr_key ? (
                  <button type="button" className="sp-btn" style={{ padding: "6px 10px", fontSize: 12 }} onClick={handleResetCustomQr}>
                    Reset Default QR
                  </button>
                ) : null}
              </div>
            </div>

            <form onSubmit={handleSaveUpi} style={{ flex: 1, minWidth: 260, display: "grid", gap: 10 }}>
              <label style={{ fontSize: 12.5, fontWeight: 700 }}>
                UPI ID (VPA)
                <input
                  className="adm-inp"
                  style={{ marginTop: 4 }}
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value)}
                  required
                />
              </label>
              <label style={{ fontSize: 12.5, fontWeight: 700 }}>
                Payee Display Name
                <input
                  className="adm-inp"
                  style={{ marginTop: 4 }}
                  value={payeeName}
                  onChange={(e) => setPayeeName(e.target.value)}
                  required
                />
              </label>
              <label style={{ fontSize: 12.5, fontWeight: 700 }}>
                Offer Promo Banner Text
                <input
                  className="adm-inp"
                  style={{ marginTop: 4 }}
                  value={promoText}
                  onChange={(e) => setPromoText(e.target.value)}
                />
              </label>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button type="submit" className="sp-btn sp-btn-primary" disabled={savingUpi}>
                  {savingUpi ? "Saving..." : "Save UPI Details"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Proof Preview Modal */}
      {proofPreview && (
        <div className="sp-auth-ov" onClick={(e) => e.target === e.currentTarget && setProofPreview(null)}>
          <div className="sp-card" style={{ maxWidth: 520, width: "92%", padding: 16 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <strong>Payment Screenshot · {proofPreview.orderId}</strong>
              <button type="button" className="mmh-circle-btn" onClick={() => setProofPreview(null)}>
                <X size={16} />
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={proofPreview.url}
              alt={`Proof for ${proofPreview.orderId}`}
              style={{ width: "100%", maxHeight: "70vh", objectFit: "contain", borderRadius: 10, background: "#090d16" }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
