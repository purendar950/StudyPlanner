"use client";

import type React from "react";
import { countSectionStatuses } from "@/lib/test-helpers";
import { fmtTime } from "@/lib/test-session";
import type { QuizQuestion } from "@/lib/types";

interface TestModalsProps {
  exitOpen: boolean;
  setExitOpen: (o: boolean) => void;
  submitSectionOpen: boolean;
  setSubmitSectionOpen: (o: boolean) => void;
  submitOpen: boolean;
  setSubmitOpen: (o: boolean) => void;
  paused: boolean;
  setPaused: (p: boolean) => void;
  reportOpen: boolean;
  setReportOpen: (o: boolean) => void;
  reportReason: string;
  setReportReason: (r: string) => void;
  reportDetails: string;
  setReportDetails: (d: string) => void;
  setReportFile: (f: File | null) => void;
  reportError?: string;
  submitError: string;
  setSubmitError: (e: string) => void;
  viewMode: "welcome" | "quiz" | "result" | "solution";
  submitting: boolean;
  isNoTimer: boolean;
  elapsed: number;
  secondsLeft: number;
  totalAnsweredAll: number;
  totalQuestionsAll: number;
  activeSection: string;
  sectionNames: string[];
  sections: Record<string, QuizQuestion[]>;
  answers: Record<string, string>;
  marked: Record<string, boolean>;
  visited: Record<string, boolean>;
  onSaveAndExit: () => Promise<void>;
  onSubmitQuiz: () => Promise<void>;
  onLockAndNextSection: () => void;
  onReportSubmit: (e: React.FormEvent) => Promise<void>;
}

export function TestModals({
  exitOpen,
  setExitOpen,
  submitSectionOpen,
  setSubmitSectionOpen,
  submitOpen,
  setSubmitOpen,
  paused,
  setPaused,
  reportOpen,
  setReportOpen,
  reportReason,
  setReportReason,
  reportDetails,
  setReportDetails,
  setReportFile,
  reportError,
  submitError,
  setSubmitError,
  viewMode,
  submitting,
  isNoTimer,
  elapsed,
  secondsLeft,
  totalAnsweredAll,
  totalQuestionsAll,
  activeSection,
  sectionNames,
  sections,
  answers,
  marked,
  visited,
  onSaveAndExit,
  onSubmitQuiz,
  onLockAndNextSection,
  onReportSubmit,
}: TestModalsProps) {
  return (
    <>
      {exitOpen && (
        <div style={{ position: "fixed", inset: 0, zIndex: 112, background: "rgba(15,23,42,0.6)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div className="sp-card" style={{ maxWidth: 420, width: "100%" }}>
            <h3 style={{ margin: "0 0 8px" }}>Save &amp; Leave Test?</h3>
            <p style={{ margin: "0 0 16px", fontSize: 13.5, color: "var(--muted)" }}>
              Your progress (<b>{totalAnsweredAll}/{totalQuestionsAll}</b> answered · <b>{fmtTime(isNoTimer ? elapsed : secondsLeft)}</b>) is saved automatically.
            </p>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
              <button type="button" className="sp-btn" onClick={() => setExitOpen(false)}>Continue</button>
              <button type="button" className="sp-btn" onClick={() => void onSaveAndExit()}>
                Save &amp; Exit
              </button>
              <button type="button" className="sp-btn sp-btn-primary" onClick={() => { setExitOpen(false); void onSubmitQuiz(); }}>
                Submit Test
              </button>
            </div>
          </div>
        </div>
      )}

      {submitSectionOpen && (
        <div style={{ position: "fixed", inset: 0, zIndex: 112, background: "rgba(15,23,42,0.6)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div className="sp-card" style={{ maxWidth: 520, width: "100%", display: "grid", gap: 12 }}>
            <h3 style={{ margin: 0 }}>Submit Section: {activeSection}?</h3>
            <p style={{ margin: 0, fontSize: 13, color: "var(--muted)" }}>
              Once you lock this section, you cannot return to it. You will advance to the next section.
            </p>
            {(() => {
              const st = countSectionStatuses(sections[activeSection] || [], answers, marked, visited);
              return (
                <div style={{ overflowX: "auto" }}>
                  <table className="res-table" style={{ fontSize: 12.5 }}>
                    <thead>
                      <tr>
                        <th>Section</th>
                        <th>Total</th>
                        <th>Answered</th>
                        <th>Not Answered</th>
                        <th>Marked</th>
                        <th>Not Visited</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td><b>{activeSection}</b></td>
                        <td>{st.total}</td>
                        <td className="res-num-ok">{st.answered}</td>
                        <td className="res-num-bad">{st.notAnswered}</td>
                        <td>{st.marked}</td>
                        <td>{st.notVisited}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              );
            })()}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" className="sp-btn" onClick={() => setSubmitSectionOpen(false)}>Keep Solving</button>
              <button
                type="button"
                className="sp-btn sp-btn-primary"
                onClick={() => {
                  setSubmitSectionOpen(false);
                  onLockAndNextSection();
                }}
              >
                Lock &amp; Next Section →
              </button>
            </div>
          </div>
        </div>
      )}

      {submitOpen && (
        <div style={{ position: "fixed", inset: 0, zIndex: 112, background: "rgba(15,23,42,0.6)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div className="sp-card" style={{ maxWidth: 600, width: "100%", display: "grid", gap: 12 }}>
            <h3 style={{ margin: 0 }}>Submit Test?</h3>
            <div style={{ overflowX: "auto" }}>
              <table className="res-table" style={{ fontSize: 12.5 }}>
                <thead>
                  <tr>
                    <th>Section</th>
                    <th>Total</th>
                    <th>Answered</th>
                    <th>Not Answered</th>
                    <th>Marked</th>
                    <th>Not Visited</th>
                  </tr>
                </thead>
                <tbody>
                  {sectionNames.map((sName) => {
                    const st = countSectionStatuses(sections[sName] || [], answers, marked, visited);
                    return (
                      <tr key={sName}>
                        <td><b>{sName}</b></td>
                        <td>{st.total}</td>
                        <td className="res-num-ok">{st.answered}</td>
                        <td className="res-num-bad">{st.notAnswered}</td>
                        <td>{st.marked}</td>
                        <td>{st.notVisited}</td>
                      </tr>
                    );
                  })}
                  {(() => {
                    const allS = countSectionStatuses(
                      sectionNames.flatMap((n) => sections[n] || []),
                      answers,
                      marked,
                      visited
                    );
                    return (
                      <tr className="total-row">
                        <td>Total</td>
                        <td>{allS.total}</td>
                        <td className="res-num-ok">{allS.answered}</td>
                        <td className="res-num-bad">{allS.notAnswered}</td>
                        <td>{allS.marked}</td>
                        <td>{allS.notVisited}</td>
                      </tr>
                    );
                  })()}
                </tbody>
              </table>
            </div>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" className="sp-btn" onClick={() => setSubmitOpen(false)}>Keep Solving</button>
              <button type="button" className="sp-btn sp-btn-primary" disabled={submitting} onClick={() => void onSubmitQuiz()}>
                {submitting ? "Submitting..." : "Submit Now"}
              </button>
            </div>
          </div>
        </div>
      )}

      {paused && (
        <div style={{ position: "fixed", inset: 0, zIndex: 110, background: "rgba(15,23,42,0.75)", backdropFilter: "blur(6px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div className="sp-card" style={{ maxWidth: 380, width: "100%", textAlign: "center", display: "grid", gap: 12 }}>
            <div>
              <h2 style={{ margin: "0 0 6px" }}>Test Paused</h2>
              <p style={{ margin: 0, fontSize: 13, color: "var(--muted)" }}>
                Progress saved ({totalAnsweredAll}/{totalQuestionsAll} answered · {fmtTime(isNoTimer ? elapsed : secondsLeft)}). Resume anytime from My Attempts.
              </p>
            </div>
            <div style={{ display: "grid", gap: 8 }}>
              <button type="button" className="sp-btn sp-btn-primary" style={{ width: "100%" }} onClick={() => setPaused(false)}>
                Resume Test
              </button>
              <button type="button" className="sp-btn" style={{ width: "100%" }} onClick={() => void onSaveAndExit()}>
                Save &amp; Exit to My Attempts
              </button>
            </div>
          </div>
        </div>
      )}

      {reportOpen && (
        <div style={{ position: "fixed", inset: 0, zIndex: 115, background: "rgba(15,23,42,0.55)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <form onSubmit={onReportSubmit} className="sp-card" style={{ width: "100%", maxWidth: 420, display: "grid", gap: 10 }}>
            <h3 style={{ margin: 0 }}>Report Question</h3>
            <select
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              style={{ padding: 10, borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
            >
              <option>Wrong Answer</option>
              <option>Typo / Formatting Issue</option>
              <option>Incomplete Solution</option>
              <option>Translation Error</option>
            </select>
            <textarea
              required
              rows={3}
              placeholder="Describe the issue..."
              value={reportDetails}
              onChange={(e) => setReportDetails(e.target.value)}
              style={{ padding: 10, borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)" }}
            />
            <input type="file" accept="image/png,image/jpeg" onChange={(e) => setReportFile(e.target.files?.[0] || null)} />
            {reportError && (
              <div style={{ fontSize: 12.5, color: "var(--rose)", fontWeight: 600 }}>
                {reportError}
              </div>
            )}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" className="sp-btn" onClick={() => setReportOpen(false)}>Cancel</button>
              <button type="submit" className="sp-btn sp-btn-primary">Submit Report</button>
            </div>
          </form>
        </div>
      )}

      {submitError && viewMode === "quiz" && (
        <div style={{ position: "fixed", inset: 0, zIndex: 118, background: "rgba(15,23,42,0.72)", backdropFilter: "blur(5px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
          <div className="sp-card" style={{ maxWidth: 420, width: "100%", display: "grid", gap: 12 }}>
            <h3 style={{ margin: 0, color: "var(--rose)" }}>Submission Failed</h3>
            <p style={{ margin: 0, fontSize: 13.5, color: "var(--muted)", lineHeight: 1.5 }}>
              {submitError}
            </p>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
              {(secondsLeft > 0 || isNoTimer) && (
                <button type="button" className="sp-btn" onClick={() => setSubmitError("")}>
                  Back to Test
                </button>
              )}
              <button
                type="button"
                className="sp-btn sp-btn-primary"
                disabled={submitting}
                onClick={() => void onSubmitQuiz()}
              >
                {submitting ? "Submitting..." : "Retry Submit"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
