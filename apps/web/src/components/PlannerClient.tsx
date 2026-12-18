"use client";

import React, { useEffect, useState } from "react";
import { createPlan } from "@/lib/planner-client";
import { MockAutoScheduler } from "./MockAutoScheduler";
import { apiJson } from "@/lib/api";

/** Minimal planner wrapper — the full Day/Week board is a later task in the base planner plan. */
export function PlannerClient() {
  const [planId, setPlanId] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    apiJson<Array<{ id: string }>>("/planner/plans")
      .then((plans) => setPlanId(plans[0]?.id || ""))
      .catch(() => setError("Could not load your plans."));
  }, []);

  return (
    <main className="sp-container">
      <h1 style={{ fontSize: 28, fontWeight: 800, margin: "0 0 6px" }}>Study Planner</h1>
      <p style={{ fontSize: 14, color: "var(--muted)", margin: "0 0 24px" }}>Add mocks to your daily schedule.</p>
      {error && <p style={{ color: "var(--rose)", fontSize: 14, marginBottom: 16 }}>{error}</p>}
      {planId ? (
        <MockAutoScheduler planId={planId} onGenerated={() => undefined} />
      ) : (
        <div className="sp-card" style={{ maxWidth: 480, textAlign: "center", padding: 28 }}>
          <p style={{ fontSize: 14, color: "var(--muted)", marginBottom: 16 }}>
            No study plan yet. Create one to start scheduling mocks.
          </p>
          <button
            type="button"
            className="sp-btn sp-btn-emerald"
            onClick={async () => {
              try {
                const p = await createPlan("cgl", "ssc");
                setPlanId(p.id);
                setError("");
              } catch (e) {
                setError(e instanceof Error ? e.message : "Could not create plan");
              }
            }}
          >Create my first plan</button>
        </div>
      )}
    </main>
  );
}
