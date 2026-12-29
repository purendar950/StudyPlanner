"use client";

import { PageSkeleton } from "@/components/PageSkeleton";
import { useEffect, useState } from "react";
import { Send } from "lucide-react";
import { apiJson } from "@/lib/api";

interface ReportRow {
  quid: string;
  quiz_id: string;
  section: string;
  local_id: string;
  status: string;
  seen_by_user: boolean;
  chat: Array<{ from: string; text: string; at: string }>;
}

export default function ReportedPage() {
  const [tab, setTab] = useState<"updated" | "review">("review");
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<ReportRow[]>([]);
  const [replyText, setReplyText] = useState<Record<string, string>>({});
  const [err, setErr] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setItems([]);
    setErr("");
    apiJson<{ items: ReportRow[] }>(`/reports/my?tab=${tab}`)
      .then((res) => {
        if (!active) return;
        setItems(res.items || []);
        const unseen = (res.items || []).filter((r) => !r.seen_by_user).map((r) => r.quid);
        if (unseen.length) {
          apiJson("/reports/seen", { method: "POST", body: JSON.stringify({ quids: unseen }) }).catch(() => {});
        }
      })
      .catch((e) => { if (active) setErr(e.message || "Login to view your reports"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [tab]);

  const sendReply = async (quid: string) => {
    const text = (replyText[quid] || "").trim();
    if (!text) return;
    const res = await apiJson<{ chat: ReportRow["chat"] }>("/reports/reply", {
      method: "POST",
      body: JSON.stringify({ quid, text }),
    });
    setItems((prev) => prev.map((r) => (r.quid === quid ? { ...r, chat: res.chat } : r)));
    setReplyText((prev) => ({ ...prev, [quid]: "" }));
  };

  return (
    <div className="sp-container" style={{ display: "grid", gap: 16 }}>
      <h1 style={{ margin: 0, fontSize: 24 }}>Reported Questions</h1>

      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" className={`sp-btn ${tab === "review" ? "sp-btn-primary" : ""}`} onClick={() => setTab("review")}>
          In Review
        </button>
        <button type="button" className={`sp-btn ${tab === "updated" ? "sp-btn-primary" : ""}`} onClick={() => setTab("updated")}>
          Updated / Fixed
        </button>
      </div>

      {loading && <PageSkeleton inline title="reports" rows={4} />}
      {!loading && !err && items.length === 0 && (
        <div className="sp-card">No reports in this tab yet.</div>
      )}
      {err && <div className="sp-card" style={{ color: "var(--rose)" }}>{err}</div>}

      <div style={{ display: "grid", gap: 12 }}>
        {items.map((r) => (
          <div key={r.quid} className="sp-card" style={{ display: "grid", gap: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong>{r.quid} • {r.quiz_id} ({r.section})</strong>
              <span className="sp-badge sp-badge-new">{r.status}</span>
            </div>

            <div style={{ display: "grid", gap: 6 }}>
              {(r.chat || []).map((m, idx) => (
                <div
                  key={idx}
                  style={{
                    padding: "8px 12px",
                    borderRadius: 10,
                    background: m.from === "admin" ? "var(--primary-soft)" : "var(--surface-2)",
                    fontSize: 13,
                  }}
                >
                  <strong>{m.from}:</strong> {m.text}
                </div>
              ))}
            </div>

            <div style={{ display: "flex", gap: 8 }}>
              <input
                placeholder="Write a follow-up..."
                value={replyText[r.quid] || ""}
                onChange={(e) => setReplyText((prev) => ({ ...prev, [r.quid]: e.target.value }))}
                style={{ flex: 1, padding: 9, borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
              />
              <button type="button" className="sp-btn sp-btn-primary" onClick={() => sendReply(r.quid)}>
                <Send size={14} /> Send
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
