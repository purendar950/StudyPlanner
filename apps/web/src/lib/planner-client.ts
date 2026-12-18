"use client";

import { apiJson } from "./api";
import type { MockKind } from "./mock-scheduler";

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

export async function createPlan(exam: string, board: string): Promise<{ id: string }> {
  return apiJson("/planner/plans", {
    method: "POST",
    body: JSON.stringify({ title: "My Mock Plan", exam, board }),
  });
}

export async function generateMocks(body: GenerateMocksBody): Promise<{ items: unknown[]; skipped: unknown[] }> {
  return apiJson("/planner/plans/generate-mocks", {
    method: "POST",
    body: JSON.stringify(body),
  });
}
