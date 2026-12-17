"use client";

import { useState } from "react";
import { Moon, Sun, X } from "lucide-react";
import type { QuizQuestion, TestInterfaceMode } from "@/lib/types";

export function WelcomeInstructions({
  title,
  iface,
  sections,
  sectionNames,
  durationMinutes,
  sectionTimers = {},
  qualifyingSections = [],
  optionalGroups = [],
  optionalSelection = {},
  onOptionalSelect,
  lang,
  onLangChange,
  isDark = true,
  onToggleTheme,
  candidateName = "",
  readOnly = false,
  onBack,
  onBegin,
}: {
  title: string;
  iface: TestInterfaceMode;
  sections: Record<string, QuizQuestion[]>;
  sectionNames: string[];
  durationMinutes: number;
  sectionTimers?: Record<string, number>;
  qualifyingSections?: string[];
  optionalGroups?: string[][];
  optionalSelection?: Record<number, string>;
  onOptionalSelect?: (groupIdx: number, chosenSection: string) => void;
  lang: "en" | "hi" | "bilingual";
  onLangChange: (l: "en" | "hi" | "bilingual") => void;
  isDark?: boolean;
  onToggleTheme?: () => void;
  candidateName?: string;
  readOnly?: boolean;
  onBack: () => void;
  onBegin: () => void;
}) {
  const [page, setPage] = useState<1 | 2>(1);
  const [agreed, setAgreed] = useState(false);
  const [agreeErr, setAgreeErr] = useState(false);

  const hasSectionTimers = sectionNames.some((n) => (sectionTimers[n] || 0) > 0);
  const qualSet = new Set(qualifyingSections.map((s) => s.toLowerCase()));
  const allQs = sectionNames.flatMap((n) => sections[n] || []);
  const pos = Number(allQs[0]?.correct_score ?? 2);
  const neg = Number(allQs[0]?.negative_score ?? 0.5);
  const posStr = `+${pos}`;
  const negStr = neg > 0 ? `-${neg}` : "0 (None)";
  const maxMarks = +(
    sectionNames
      .filter((n) => !qualSet.has(n.toLowerCase()))
      .flatMap((n) => sections[n] || [])
      .reduce((acc, q) => acc + Number(q.correct_score ?? pos), 0)
  ).toFixed(2);

  return (
    <div className={`ws-wrap ${readOnly ? "is-modal" : ""}`}>
      <div className="ws-bar">
        <button
          type="button"
          className="sp-btn"
          style={{ padding: "6px 11px" }}
          onClick={() => (!readOnly && page === 2 ? setPage(1) : onBack())}
          aria-label={readOnly ? "Close" : "Back"}
        >
          {readOnly ? <X size={15} /> : "‹"}
        </button>
        <div className="cbt-sp-brand">
          <div className="cbt-sp-logo">SP</div>
          <span className="cbt-sp-word">
            <span className="sp-study">STUDY</span>
            <span className="sp-planner">PLANNER</span>
          </span>
        </div>
        <div className="ws-title">
          {title} · {page === 1 ? "Instructions" : "Symbols"}
        </div>
        {readOnly && (
          <div style={{ display: "inline-flex", gap: 4 }}>
            <button
              type="button"
              className={`sp-btn ${page === 1 ? "sp-btn-primary" : ""}`}
              style={{ padding: "4px 9px", fontSize: 12 }}
              onClick={() => setPage(1)}
            >
              Instructions
            </button>
            <button
              type="button"
              className={`sp-btn ${page === 2 ? "sp-btn-primary" : ""}`}
              style={{ padding: "4px 9px", fontSize: 12 }}
              onClick={() => setPage(2)}
            >
              Symbols
            </button>
          </div>
        )}
        {onToggleTheme && (
          <button
            type="button"
            className="cbt-hdr-btn"
            onClick={onToggleTheme}
            aria-label="Toggle light and dark theme"
            title="Toggle theme"
          >
            {isDark ? <Sun size={14} /> : <Moon size={14} />}
          </button>
        )}
        <select
          value={lang}
          onChange={(e) => onLangChange(e.target.value as "en" | "hi" | "bilingual")}
          style={{ padding: "5px 8px", borderRadius: 7, border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)", fontSize: 12.5 }}
        >
          <option value="en">English</option>
          <option value="hi">हिन्दी</option>
          <option value="bilingual">EN+HI</option>
        </select>
      </div>

      {page === 1 ? (
        <>
          <div className="ws-two-col">
            <div className="ws-left">
              <div className="ws-heading-bar">Instructions, Terms &amp; Conditions</div>

              <div className="ws-frame">
                <div className="ws-frame-head">1. Exam Overview / परीक्षा का संक्षिप्त विवरण</div>
                <div className="ws-frame-body">
                  <ul>
                    <li>
                      <b>Duration: {durationMinutes} minutes</b> /{" "}
                      <span className="ws-hi">समयावधि: {durationMinutes} मिनट</span>
                    </li>
                    <li>
                      <b>Total Questions: {allQs.length}</b> /{" "}
                      <span className="ws-hi">कुल प्रश्न: {allQs.length}</span>
                    </li>
                    <li>
                      <b>Correct Marks: {posStr}</b> / <span className="ws-hi">सही अंक: {posStr}</span>
                    </li>
                    <li>
                      <b>Negative Marking: {negStr}</b> /{" "}
                      <span className="ws-hi">ऋणात्मक अंकन: {negStr}</span>
                    </li>
                  </ul>

                  <table className="ws-table">
                    <thead>
                      <tr>
                        <th>Section Name</th>
                        <th>Questions</th>
                        {hasSectionTimers && <th>Time</th>}
                        <th>Marks</th>
                        <th>Negative</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sectionNames.map((name) => {
                        const qs = sections[name] || [];
                        const secMarks = +(qs.reduce((s, q) => s + Number(q.correct_score ?? pos), 0)).toFixed(2);
                        const secTimerMin = sectionTimers[name] ? Math.round(sectionTimers[name] / 60) : 0;
                        const isQual = qualSet.has(name.toLowerCase());
                        return (
                          <tr key={name}>
                            <td>
                              {name}
                              {isQual && (
                                <span className="sp-badge" style={{ marginLeft: 6, fontSize: 10 }}>
                                  Qualifying
                                </span>
                              )}
                            </td>
                            <td>{qs.length}</td>
                            {hasSectionTimers && <td>{secTimerMin > 0 ? `${secTimerMin} Min` : "—"}</td>}
                            <td>{secMarks} ({posStr}/Q)</td>
                            <td>{negStr}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td>Total</td>
                        <td>{allQs.length}</td>
                        {hasSectionTimers && <td>{durationMinutes} Min</td>}
                        <td>{maxMarks}</td>
                        <td>Time: {durationMinutes} Mins</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>

              <div className="ws-frame">
                <div className="ws-frame-head">2. Timing &amp; Submission / समय और उत्तर जमा करना</div>
                <div className="ws-frame-body">
                  <ul>
                    <li>
                      The timer (top right) shows remaining time. The exam auto-submits when time ends. /{" "}
                      <span className="ws-hi">ऊपरी दाएँ कोने में शेष समय दिखेगा; समय समाप्त होने पर परीक्षा स्वतः सबमिट हो जाएगी।</span>
                    </li>
                    {hasSectionTimers && (
                      <li>
                        <b>Section-Locked Timing:</b> Each section has its own dedicated timer and automatically locks when time expires before advancing to the next section.
                      </li>
                    )}
                  </ul>
                </div>
              </div>

              <div className="ws-frame">
                <div className="ws-frame-head">3. Navigation &amp; Answering / नेविगेशन और उत्तर देना</div>
                <div className="ws-frame-body">
                  <ul>
                    <li>
                      {hasSectionTimers
                        ? "Complete or submit the active section to unlock the next section. "
                        : "Move freely between sections or question numbers. "}
                      Click <b>Save &amp; Next</b> to save and advance, or <b>Mark for Review</b> to revisit later.
                    </li>
                    <li>Question language can be switched between English, हिन्दी, or Bilingual anytime during the test.</li>
                  </ul>
                  <div style={{ textAlign: "center", fontWeight: 800, marginTop: 8 }}>GOOD LUCK.</div>
                </div>
              </div>
            </div>

            <aside className="ws-photo-col">
              <div className="ws-photo-box">
                <div className="ws-photo-sil">
                  {candidateName ? candidateName.trim().slice(0, 2).toUpperCase() : "👤"}
                </div>
                <div className="ws-photo-cap">
                  {candidateName ? candidateName.toUpperCase() : "YOUR PHOTO WILL APPEAR HERE"}
                </div>
              </div>
              <div className="ws-photo-box">
                <div className="ws-photo-sil">👤</div>
                <div className="ws-photo-cap">CANDIDATE VERIFICATION</div>
              </div>
            </aside>
          </div>

          <div className="ws-footer">
            <div className="ws-footer-row">
              <button type="button" className="btn-amber" onClick={onBack}>
                {readOnly ? "Back to Test" : "Go to Tests"}
              </button>
              <button type="button" className="btn-blue" onClick={() => setPage(2)}>
                Next (Symbols)
              </button>
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="ws-p2-wrap">
            <div className="ws-intro-blue">
              The different symbols used in the next pages are shown below ({iface.toUpperCase()} Engine). Please go through them before you start the test.
            </div>

            {iface === "tcs" ? (
              <div className="sym-card">
                <div className="sym-head-tcs">
                  <span>Symbol</span>
                  <span>Meaning</span>
                </div>
                <div className="sym-row-tcs">
                  <span className="ic-center"><span className="tcs-ico s-nv">1</span></span>
                  <div><b>Not Visited</b> — You have not visited the question yet.</div>
                </div>
                <div className="sym-row-tcs">
                  <span className="ic-center"><span className="tcs-ico s-na">2</span></span>
                  <div><b>Not Answered</b> — You have visited the question but not answered it.</div>
                </div>
                <div className="sym-row-tcs">
                  <span className="ic-center"><span className="tcs-ico s-ans">3</span></span>
                  <div><b>Answered</b> — You have answered the question.</div>
                </div>
                <div className="sym-row-tcs mr">
                  <span className="ic-center"><span className="tcs-ico s-mr">4</span></span>
                  <div>
                    <b>Marked for Review</b> — You have NOT answered the question, but marked it for review.
                    <br /><small style={{ color: "var(--muted)" }}>Not considered for evaluation.</small>
                  </div>
                </div>
                <div className="sym-row-tcs amr">
                  <span className="ic-center"><span className="tcs-ico s-amr">5</span></span>
                  <div>
                    <b>Answered &amp; Marked for Review</b> — You have answered the question and marked it for review.
                    <br /><small style={{ color: "var(--muted)" }}>Will be considered for evaluation.</small>
                  </div>
                </div>
              </div>
            ) : (
              <div className="sym-card">
                <div className="sym-head-ed">
                  <span>Symbol</span>
                  <span>Description</span>
                </div>
                <div className="sym-row-ed">
                  <span className="ic-center"><span style={{ width: 16, height: 16, borderRadius: "50%", border: "1.5px solid #64748b", display: "inline-block" }} /></span>
                  <span>Option Not chosen</span>
                </div>
                <div className="sym-row-ed">
                  <span className="ic-center"><span style={{ width: 16, height: 16, borderRadius: "50%", border: "2px solid #2563eb", background: "#2563eb", boxShadow: "inset 0 0 0 3px #fff", display: "inline-block" }} /></span>
                  <span>Option chosen as correct (Click Clear Response to deselect)</span>
                </div>
                <div className="sym-row-ed">
                  <span className="ic-center"><span className="ed-btn nv" style={{ width: 30, height: 26, margin: 0 }}>12</span></span>
                  <span>Question number shown in blue indicates you have not yet attempted the question.</span>
                </div>
                <div className="sym-row-ed">
                  <span className="ic-center"><span className="ed-btn ans" style={{ width: 30, height: 26, margin: 0 }}>13</span></span>
                  <span>Question number shown in green indicates that you have answered the question.</span>
                </div>
                <div className="sym-row-ed">
                  <span className="ic-center"><span className="ed-btn mr" style={{ width: 30, height: 26 }}>14</span></span>
                  <span>You have not yet answered the question, but marked it for review later.</span>
                </div>
                <div className="sym-row-ed">
                  <span className="ic-center"><span className="ed-btn amr" style={{ width: 30, height: 26 }}>15</span></span>
                  <span>You have answered the question, but marked it for review later (treated as answered and evaluated).</span>
                </div>
                <div className="sym-row-ed">
                  <span className="ic-center"><span style={{ background: "#1d4ed8", color: "#fff", padding: "3px 10px", borderRadius: 5, fontSize: 11, fontWeight: 700 }}>Save &amp; Next</span></span>
                  <span>Clicking on this will take you to the next question.</span>
                </div>
                <div className="sym-row-ed">
                  <span className="ic-center"><span style={{ background: "#1d4ed8", color: "#fff", padding: "3px 12px", borderRadius: 5, fontSize: 11, fontWeight: 700 }}>Previous</span></span>
                  <span>Clicking on this will take you to the previous question.</span>
                </div>
                <div className="sym-row-ed">
                  <span className="ic-center"><span style={{ background: "#1d4ed8", color: "#fff", padding: "3px 7px", borderRadius: 5, fontSize: 11, fontWeight: 700 }}>Mark for Review</span></span>
                  <span>Marks the question for review later (if answered, it is still evaluated).</span>
                </div>
                <div className="sym-row-ed">
                  <span className="ic-center"><span style={{ background: "#e7e5e4", color: "#111827", border: "1px solid #a8a29e", padding: "3px 7px", borderRadius: 5, fontSize: 11, fontWeight: 700 }}>Unmark Review</span></span>
                  <span>Clicking on this button will unmark the question for review.</span>
                </div>
              </div>
            )}
          </div>

          <div className="ws-footer ws-p2-foot">
            {!readOnly && optionalGroups.length > 0 && (
              <div style={{ display: "grid", gap: 8, width: "100%", maxWidth: 520, marginBottom: 4 }}>
                {optionalGroups.map((grp, idx) => (
                  <div
                    key={grp.join("-")}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      flexWrap: "wrap",
                      padding: "8px 12px",
                      borderRadius: 10,
                      background: "var(--surface-2)",
                      border: "1px solid var(--border)",
                    }}
                  >
                    <span style={{ fontSize: 13, fontWeight: 700 }}>
                      Choose Optional Subject ({grp.join(" / ")}):
                    </span>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {grp.map((optName) => {
                        const chosen = (optionalSelection[idx] || grp[0]) === optName;
                        return (
                          <button
                            key={optName}
                            type="button"
                            className={`att-chip ${chosen ? "is-on" : ""}`}
                            onClick={() => onOptionalSelect?.(idx, optName)}
                          >
                            {optName}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="ws-p2-lang">
              <label htmlFor="wsLang2">Select Test Language</label>
              <select
                id="wsLang2"
                value={lang}
                onChange={(e) => onLangChange(e.target.value as "en" | "hi" | "bilingual")}
              >
                <option value="en">English</option>
                <option value="hi">हिन्दी</option>
                <option value="bilingual">Bilingual (EN+HI)</option>
              </select>
            </div>
            {!readOnly && (
              <label className={`ws-agree ${agreeErr ? "err" : ""}`}>
                <input
                  type="checkbox"
                  checked={agreed}
                  onChange={(e) => {
                    setAgreed(e.target.checked);
                    if (e.target.checked) setAgreeErr(false);
                  }}
                />
                <span>
                  I have read all the instructions carefully and have understood them. I agree not to cheat or use unfair means in this examination.
                </span>
              </label>
            )}
            <div className="ws-footer-row">
              <button type="button" className="btn-blue" onClick={() => setPage(1)}>
                Back
              </button>
              <button
                type="button"
                className="btn-blue"
                onClick={() => {
                  if (readOnly) {
                    onBack();
                    return;
                  }
                  if (!agreed) {
                    setAgreeErr(true);
                    return;
                  }
                  onBegin();
                }}
              >
                {readOnly ? "Close & Return to Test" : "I am ready to begin"}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
