import type { DashboardPaused } from "./dashboard-activity";
import { resolveExamBoard } from "./test-session";

export type DashboardResume = {
  title: string;
  subtitle: string;
  answered: number;
  total: number;
  secondsLeft: number | null;
  href: string;
};

// The authenticated dashboard returns the current user's paused attempts newest
// first. The test engine fetches the actual response stream on resume.
export function getDashboardResume(paused: readonly DashboardPaused[]): DashboardResume | null {
  for (const { quizId, quizTitle, section, attemptsKey, resumeState } of paused) {
    // Recover the engine's id + section pair from its effective storage key.
    // Older rows predate the section field; /quizzes also resolves section slugs.
    const part = quizId.match(/-part-(\d+)$/i);
    const sectionName = section || (part ? "PART-" + part[1] : "");
    const suffix = sectionName ? "-" + sectionName.replace(/\s+/g, "").toLowerCase() : "";
    if (!quizId.endsWith(suffix)) continue;
    const id = quizId.slice(0, quizId.length - suffix.length);
    // saved-custom depends on a temporary browser payload that may have been replaced.
    if (!/^[\p{L}\p{N}_-]+$/u.test(id) || /^saved-custom(?:-|$)/i.test(id)) continue;

    const { answeredCount: answered, totalQuestions: total, runMode, iface, secondsLeft } = resumeState;
    if (typeof total !== "number" || !Number.isSafeInteger(total) || total < 1 ||
        typeof answered !== "number" || !Number.isSafeInteger(answered) || answered < 0 || answered > total) continue;
    const run = runMode === "practice" || runMode === "practice_notimer" ? runMode : "cbt";
    if (run !== "practice_notimer" && secondsLeft != null && secondsLeft <= 0) continue;
    const params = new URLSearchParams({
      id, ak: attemptsKey, b: resolveExamBoard({ id, attemptsKey }),
      run, interface: iface === "tcs" ? "tcs" : "ediquity", resume: "1",
    });
    if (sectionName) params.set("section", sectionName);
    const mode = run === "cbt" ? "Timed test" : run === "practice" ? "Practice" : "Untimed practice";
    return {
      title: quizTitle.trim() || (id.startsWith("CUSTOM-") ? "Custom mock" : id.replace(/[-_]+/g, " ")),
      subtitle: sectionName ? sectionName + " · " + mode : mode,
      answered,
      total,
      // Section timers have no single countdown. Never show a synthetic time.
      secondsLeft: run !== "practice_notimer" && typeof secondsLeft === "number" && Number.isFinite(secondsLeft)
        ? secondsLeft : null,
      href: "/test?" + params.toString(),
    };
  }
  return null;
}
