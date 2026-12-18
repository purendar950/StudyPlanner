"use client";

import { useEffect, useState } from "react";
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
    <main className="mx-auto max-w-7xl px-4 py-8">
      <h1 className="mb-2 text-2xl font-extrabold">Study Planner</h1>
      <p className="mb-6 text-sm text-muted-foreground">Add mocks to your daily schedule.</p>
      {error && <p className="mb-4 text-sm text-red-400">{error}</p>}
      {planId ? (
        <MockAutoScheduler planId={planId} onGenerated={() => undefined} />
      ) : (
        <div className="sp-card rounded-2xl border p-6 text-center">
          <p className="mb-3 text-sm text-muted-foreground">No study plan yet. Create one to start scheduling mocks.</p>
          <button
            type="button"
            onClick={async () => {
              try {
                const p = await createPlan("cgl", "ssc");
                setPlanId(p.id);
                setError("");
              } catch (e) {
                setError(e instanceof Error ? e.message : "Could not create plan");
              }
            }}
            className="sp-btn rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white"
          >Create my first plan</button>
        </div>
      )}
    </main>
  );
}
