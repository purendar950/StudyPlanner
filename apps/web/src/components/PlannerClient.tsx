"use client";

import { useEffect, useState } from "react";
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
        <p className="text-sm text-muted-foreground">No active plan found. Create a plan first.</p>
      )}
    </main>
  );
}
