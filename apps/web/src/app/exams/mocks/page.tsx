"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CheckCircle2, Lock, Play, RotateCw, Search } from "lucide-react";
import { apiJson } from "@/lib/api";
import { spStore } from "@/lib/sp-store";
import { getLocalProfile, hasPassFor } from "@/lib/supabase";
import type { TestInterfaceMode, TestRunMode } from "@/lib/types";
import { InterfacePickerModal } from "@/components/InterfacePickerModal";

interface MockItem {
  id: string;
  title: string;
  subtitle: string;
  type: "free" | "paid";
  pkg?: string | string[];
  questionsCount: number;
  durationMinutes: number;
  totalMarks: number;
  tag?: string;
}

interface ExamCatalog {
  exam: string;
  title: string;
  attemptsKey: string;
  pkg?: string | string[];
  categories: Array<{ id: string; title: string; items: MockItem[] }>;
}

function MocksContent() {
  const router = useRouter();
  const sp = useSearchParams();
  const exam = sp.get("exam") || "cgl";

  const [catalog, setCatalog] = useState<ExamCatalog | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "free" | "attempted">("all");
  const [attempted, setAttempted] = useState<Record<string, { score: number; createdAt: string }>>({});
  const [pickerItem, setPickerItem] = useState<MockItem | null>(null);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    apiJson<ExamCatalog>(`/catalog/exam/${encodeURIComponent(exam)}`).then(async (cat) => {
      setCatalog(cat);
      await spStore.ready;
      const profile = getLocalProfile();
      if (!profile) return;
      const cacheKey = `CLOUD_SYNC_${profile.username}_${cat.attemptsKey}`;
      try {
        const cached = JSON.parse(spStore.get(cacheKey) || "null");
        if (cached) setAttempted({ ...(cached.worker || {}), ...(cached.local || {}) });
      } catch {}

      try {
        const res = await apiJson<{ results: Record<string, { score: number; createdAt: string }> }>("/attempts/status", {
          method: "POST",
          body: JSON.stringify({ attempts_key: cat.attemptsKey }),
        });
        setAttempted(res.results || {});
        spStore.set(cacheKey, JSON.stringify({ workerSynced: true, worker: res.results || {}, local: {} }));
      } catch {}
    });
  }, [exam]);

  const handleManualSync = async () => {
    if (!catalog) return;
    setSyncing(true);
    try {
      const res = await apiJson<{ results: Record<string, { score: number; createdAt: string }> }>("/attempts/status", {
        method: "POST",
        body: JSON.stringify({ attempts_key: catalog.attemptsKey }),
      });
      setAttempted(res.results || {});
    } finally {
      setSyncing(false);
    }
  };

  const launchTest = (
    item: MockItem,
    opts: { iface: TestInterfaceMode; runMode: TestRunMode; mins?: number },
    reattempt = false
  ) => {
    const profile = getLocalProfile();
    if (!profile) {
      window.dispatchEvent(new Event("spOpenAuth"));
      return;
    }
    const qs = new URLSearchParams({
      id: item.id,
      ak: catalog?.attemptsKey || "default",
      run: opts.runMode,
    });
    if (opts.iface === "tcs") qs.set("interface", "tcs");
    if (opts.mins && opts.mins > 0) qs.set("mins", String(opts.mins));
    if (reattempt) qs.set("mode", "reattempt");
    router.push(`/test?${qs.toString()}`);
  };

  const profile = typeof window !== "undefined" ? getLocalProfile() : null;

  return (
    <div className="sp-container">
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 16 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 24 }}>{catalog?.title || "Mock Tests"}</h1>
          <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--muted)" }}>
            Choose EDIQUITY or TCS interface before starting any test.
          </p>
        </div>
        <button type="button" className="sp-btn" onClick={handleManualSync} disabled={syncing}>
          <RotateCw size={15} /> {syncing ? "Syncing..." : "Refetch Attempts"}
        </button>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 18 }}>
        <div style={{ position: "relative", flex: "1 1 240px" }}>
          <Search size={15} style={{ position: "absolute", left: 12, top: 13, color: "var(--muted)" }} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search mock titles..."
            style={{
              width: "100%",
              padding: "10px 12px 10px 36px",
              borderRadius: 12,
              border: "1px solid var(--border)",
              background: "var(--surface)",
              color: "var(--text)",
            }}
          />
        </div>
        {(["all", "free", "attempted"] as const).map((f) => (
          <button key={f} type="button" className={`sp-btn ${filter === f ? "sp-btn-primary" : ""}`} onClick={() => setFilter(f)}>
            {f.toUpperCase()}
          </button>
        ))}
      </div>

      {(catalog?.categories || []).map((cat) => {
        const filtered = cat.items.filter((it) => {
          if (query && !it.title.toLowerCase().includes(query.toLowerCase())) return false;
          if (filter === "free" && it.type !== "free") return false;
          if (filter === "attempted" && !attempted[it.id]) return false;
          return true;
        });

        return (
          <section key={cat.id} style={{ marginBottom: 24 }}>
            <h2 style={{ fontSize: 17, marginBottom: 12 }}>{cat.title}</h2>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(290px, 1fr))", gap: 14 }}>
              {filtered.map((item) => {
                const att = attempted[item.id];
                const isOpen = item.type === "free" || hasPassFor(item.pkg || catalog?.pkg, profile);

                return (
                  <div key={item.id} className="sp-card" style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 12 }}>
                    <div>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                        <span className={`sp-badge ${item.type === "free" ? "sp-badge-free" : "sp-badge-pro"}`}>
                          {item.type}
                        </span>
                        {att && (
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, fontWeight: 700, color: "var(--emerald)" }}>
                            <CheckCircle2 size={14} /> Score: {att.score}
                          </span>
                        )}
                      </div>
                      <h3 style={{ margin: "10px 0 4px", fontSize: 16 }}>{item.title}</h3>
                      <p style={{ margin: 0, fontSize: 12.5, color: "var(--muted)" }}>{item.subtitle}</p>
                      <div style={{ marginTop: 10, fontSize: 12, color: "var(--muted)" }}>
                        {item.questionsCount} Qs • {item.durationMinutes} min • {item.totalMarks} Marks
                      </div>
                    </div>

                    <div style={{ display: "flex", gap: 8 }}>
                      {isOpen ? (
                        <button type="button" className="sp-btn sp-btn-primary" style={{ flex: 1 }} onClick={() => setPickerItem(item)}>
                          <Play size={15} /> {att ? "View Analysis" : "Start Test"}
                        </button>
                      ) : (
                        <button type="button" className="sp-btn" style={{ flex: 1, color: "var(--amber)" }} onClick={() => alert("Upgrade to unlock paid mocks.")}>
                          <Lock size={15} /> Unlock Test
                        </button>
                      )}
                      {att && isOpen && (
                        <button type="button" className="sp-btn" onClick={() => launchTest(item, { iface: "ediquity", runMode: "cbt" }, true)}>
                          Reattempt
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}

      <InterfacePickerModal
        open={!!pickerItem}
        title={pickerItem?.title || ""}
        defaultMinutes={pickerItem?.durationMinutes || 15}
        onClose={() => setPickerItem(null)}
        onConfirm={(opts) => {
          if (pickerItem) launchTest(pickerItem, opts);
          setPickerItem(null);
        }}
      />
    </div>
  );
}

export default function MocksPage() {
  return (
    <Suspense fallback={<div className="sp-container">Loading mocks...</div>}>
      <MocksContent />
    </Suspense>
  );
}
