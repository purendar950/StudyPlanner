"use client";

import { Download, Receipt, RefreshCw, X } from "lucide-react";
import type { PaymentReceipt } from "@/lib/types";

function fmtDate(raw?: string | null): string {
  if (!raw) return "—";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function downloadReceiptImage(receipt: PaymentReceipt, userName: string, userEmail: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 760;
  canvas.height = 440;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.fillStyle = "#0f172a";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = "#1e293b";
  ctx.fillRect(28, 28, canvas.width - 56, canvas.height - 56);
  ctx.strokeStyle = "#334155";
  ctx.lineWidth = 2;
  ctx.strokeRect(28, 28, canvas.width - 56, canvas.height - 56);

  ctx.fillStyle = "#22c55e";
  ctx.font = "bold 28px system-ui, sans-serif";
  ctx.fillText("StudyPlanner · Payment Receipt", 56, 84);

  ctx.fillStyle = "#94a3b8";
  ctx.font = "16px system-ui, sans-serif";
  ctx.fillText(`Order ID: ${receipt.orderId}`, 56, 120);
  ctx.fillText(`Date: ${fmtDate(receipt.createdAt)}`, 56, 148);

  ctx.fillStyle = "#f8fafc";
  ctx.font = "bold 22px system-ui, sans-serif";
  ctx.fillText(receipt.planName, 56, 206);

  ctx.fillStyle = "#38bdf8";
  ctx.font = "bold 30px system-ui, sans-serif";
  ctx.fillText(`₹${receipt.amount.toFixed(2)}`, 56, 254);

  ctx.fillStyle = "#cbd5e1";
  ctx.font = "17px system-ui, sans-serif";
  ctx.fillText(`Status: ${receipt.status.toUpperCase()}`, 56, 294);
  if (receipt.durationDays) ctx.fillText(`Validity: ${receipt.durationDays} days`, 56, 322);
  ctx.fillText(`Account: ${userName || "Student"} (${userEmail || ""})`, 56, 362);

  const a = document.createElement("a");
  a.href = canvas.toDataURL("image/png");
  a.download = `StudyPlanner-Receipt-${receipt.orderId}.png`;
  a.click();
}

export function PaymentReceiptsModal({
  open,
  onClose,
  receipts,
  loading,
  onRefresh,
  userName,
  userEmail,
}: {
  open: boolean;
  onClose: () => void;
  receipts: PaymentReceipt[];
  loading: boolean;
  onRefresh: () => void;
  userName: string;
  userEmail: string;
}) {
  if (!open) return null;

  return (
    <div className="sp-auth-ov" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sp-card mmh-receipt-modal">
        <div className="mmh-receipt-bar" />
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>Payment receipts</h3>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              className="mmh-circle-btn"
              onClick={onRefresh}
              disabled={loading}
              aria-label="Refresh receipts"
            >
              <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
            </button>
            <button type="button" className="mmh-circle-btn" onClick={onClose} aria-label="Close">
              <X size={16} />
            </button>
          </div>
        </div>

        {receipts.length === 0 ? (
          <div style={{ textAlign: "center", padding: "36px 16px" }}>
            <div className="mmh-receipt-empty-ico">
              <Receipt size={36} />
            </div>
            <div style={{ fontWeight: 800, fontSize: 15.5, marginTop: 12 }}>No payments yet</div>
            <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 6 }}>
              Your receipts will show here after you buy a pass.
            </div>
          </div>
        ) : (
          <div style={{ display: "grid", gap: 10, maxHeight: "55vh", overflowY: "auto" }}>
            {receipts.map((rc) => {
              const st = String(rc.status || "").toLowerCase();
              const statusColor =
                st === "pending_verification"
                  ? "#f59e0b"
                  : st === "rejected" || st === "cancelled"
                    ? "#f43f5e"
                    : "var(--emerald)";
              const statusLabel =
                st === "pending_verification"
                  ? "PENDING VERIFICATION"
                  : st === "completed" || st === "paid"
                    ? "VERIFIED & ACTIVE"
                    : st.toUpperCase();
              return (
                <div key={rc.id || rc.orderId} className="sp-card" style={{ padding: 13, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                  <div>
                    <div style={{ fontWeight: 800, fontSize: 14 }}>
                      {rc.planName}
                      {rc.couponCode ? (
                        <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 700, padding: "2px 7px", borderRadius: 999, background: "rgba(34,197,94,0.14)", color: "#22c55e" }}>
                          {rc.couponCode}
                        </span>
                      ) : null}
                    </div>
                    <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 3 }}>
                      Order #{rc.orderId} · {fmtDate(rc.createdAt)} ·{" "}
                      <span style={{ color: statusColor, fontWeight: 700 }}>{statusLabel}</span>
                    </div>
                    {rc.utr ? (
                      <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 2 }}>
                        UTR: <code style={{ fontWeight: 700 }}>{rc.utr}</code>
                      </div>
                    ) : null}
                    {rc.adminNote ? (
                      <div style={{ fontSize: 11.5, color: statusColor, marginTop: 2 }}>{rc.adminNote}</div>
                    ) : null}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <strong style={{ fontSize: 15 }}>₹{rc.amount.toFixed(0)}</strong>
                    <button
                      type="button"
                      className="sp-btn"
                      style={{ padding: "6px 10px", fontSize: 12 }}
                      onClick={() => downloadReceiptImage(rc, userName, userEmail)}
                      title="Download receipt image"
                    >
                      <Download size={14} /> PNG
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
