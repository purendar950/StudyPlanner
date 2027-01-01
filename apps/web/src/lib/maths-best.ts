import { spStore } from "./sp-store";
import type { TestInterfaceMode, TestRunMode } from "./types";

export function mathsStorageId(set: string) {
  return "maths-best-" + set;
}

export function mathsSetPath(set: string) {
  const [chapter, ...id] = set.split(":");
  return "/maths-best/" + encodeURIComponent(chapter) + "#set-" + encodeURIComponent(id.join(":"));
}

export type LaunchOptions = { iface: TestInterfaceMode; runMode: TestRunMode; mins: number };
export type SetAttempt = { score: number } | { resume: LaunchOptions; answered: number };

export function readSetAttempt(username: string, set: string): SetAttempt | null {
  const key = username + "_" + mathsStorageId(set);
  try {
    const result = JSON.parse(spStore.get("result_" + key) || "null");
    if (Number.isFinite(result?.payload?.score)) return { score: result.payload.score };
    const state = JSON.parse(spStore.get("state_" + key) || "null");
    if (state?.answers) return {
      answered: Object.values(state.answers).filter(Boolean).length,
      resume: {
        iface: state.iface === "tcs" ? "tcs" : "ediquity",
        runMode: ["practice", "practice_notimer"].includes(state.runMode) ? state.runMode : "cbt",
        mins: Number(state.customMins) || 0,
      },
    };
  } catch { /* A damaged local record should not prevent a new test. */ }
  return null;
}
