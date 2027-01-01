import { apiJson } from "./api";

export type DashboardPaused = {
  quizId: string;
  quizTitle: string;
  section?: string;
  attemptsKey: string;
  createdAt: string;
  resumeState: {
    iface?: string;
    runMode?: string;
    elapsed?: number;
    secondsLeft?: number | null;
    answeredCount?: number;
    totalQuestions?: number;
  };
};

export type DashboardActivity = {
  userId: string;
  questions: number;
  accuracy: number | null;
  streak: number;
  days: { date: string; label: string; questions: number }[];
  paused: DashboardPaused[];
};

export async function loadDashboardActivity(userId: string, signal: AbortSignal): Promise<DashboardActivity> {
  const data = await apiJson<DashboardActivity>("/attempts/dashboard", { cache: "no-store", signal });
  // A different Supabase session may have become active since this render.
  signal.throwIfAborted();
  if (data.userId !== userId) throw new Error("StudyPlanner account changed.");
  return data;
}
