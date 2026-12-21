"use client";

import { apiJson } from "./api";
import type { MockKind } from "./mock-scheduler";
import type {
  AddMocksBody,
  AddMocksResult,
  CatalogScopePayload,
  PlannerPlan,
} from "./planner-scope-client";

export type {
  AddMocksBody,
  AddMocksResult,
  CatalogScope,
  CatalogScopePayload,
  CatalogScopeType,
  PlannerItem,
  PlannerPlan,
} from "./planner-scope-client";

export type MockOptions = Record<MockKind, Array<{
  id: string;
  title: string;
  kind: MockKind;
  exam: string;
  board: string;
  attemptsKey: string;
  section: string;
  catalogPath: string;
  testUrl: string;
  qs: number;
  time: string;
  marks: number;
  isPaid: boolean;
  locked: boolean;
}>>;

export async function getMockOptions(exam: string, board: string): Promise<MockOptions> {
  const qs = new URLSearchParams({ exam, board });
  return apiJson<MockOptions>(`/planner/mock-options?${qs.toString()}`);
}

export async function listPlans(): Promise<PlannerPlan[]> {
  return apiJson<PlannerPlan[]>("/planner/plans");
}

export async function createStudyPlan(exam: string, board: string): Promise<{ id: string }> {
  return apiJson("/planner/plans", {
    method: "POST",
    body: JSON.stringify({ title: "My Study Plan", exam, board }),
  });
}

export async function getCatalogScope(
  exam: string,
  board: string,
  path: string
): Promise<CatalogScopePayload> {
  const qs = new URLSearchParams({ exam, board, path });
  return apiJson<CatalogScopePayload>(`/planner/catalog-scope?${qs.toString()}`);
}

export async function addMocksToPlanner(body: AddMocksBody): Promise<AddMocksResult> {
  return apiJson<AddMocksResult>("/planner/plans/add-mocks", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export type GenerateMocksBody = {
  planId: string;
  startDate: string;
  targetDate: string;
  daysOfWeek: number[];
  mix: Record<MockKind, number>;
  runMode: string;
  interface: string;
  exam: string;
  board: string;
};

export async function createPlan(exam: string, board: string, title = "My Mock Plan"): Promise<{ id: string }> {
  return apiJson("/planner/plans", {
    method: "POST",
    body: JSON.stringify({ title, exam, board }),
  });
}

export async function generateMocks(body: GenerateMocksBody): Promise<{ items: unknown[]; skipped: unknown[] }> {
  return apiJson("/planner/plans/generate-mocks", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export type PreviewMock = { date: string; title: string; kind: MockKind; id: string; section: string };

export async function previewMocks(body: GenerateMocksBody): Promise<{ items: PreviewMock[] }> {
  return apiJson("/planner/plans/preview-mocks", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function rescheduleOverdue(body: {
  planId?: string;
  startDate?: string;
  perDay?: number;
}): Promise<{ ok: boolean; moved: number; startDate: string }> {
  return apiJson("/planner/reschedule-overdue", {
    method: "POST",
    body: JSON.stringify(body),
  });
}
