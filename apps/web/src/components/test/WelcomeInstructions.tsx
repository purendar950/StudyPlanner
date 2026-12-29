"use client";

import { BrandLogo } from "@/components/BrandLogo";

import { useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, Moon, RefreshCw, Sun, X } from "lucide-react";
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
  isDark,
  onToggleTheme,
  candidateName,
  readOnly = false,
  previewMeta,
  bgStatus = "ready",
  bgError = "",
  waitingBegin = false,
  onRetryLoad,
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
  onLangChange: (lang: "en" | "hi" | "bilingual") => void;
  isDark: boolean;
  onToggleTheme: () => void;
  candidateName?: string;
  readOnly?: boolean;
  previewMeta?: { qs?: number; marks?: number; mins?: number; pos?: number; neg?: number };
  bgStatus?: "loading" | "ready" | "error";
  bgError?: string;
  waitingBegin?: boolean;
  onRetryLoad?: () => void;
  onBack: () => void;
  onBegin: () => void;
}) {
  const [page, setPage] = useState<1 | 2>(1);
  const [agreed, setAgreed] = useState(false);
  const [agreeErr, setAgreeErr] = useState(false);

  const hasSectionTimers = Object.keys(sectionTimers).length > 0;
  const qualSet = new Set(qualifyingSections.map((s) => s.trim().toLowerCase()));
  const allQs = sectionNames.flatMap((n) => sections[n] || []);

  const totalQs = allQs.length > 0 ? allQs.length : Number(previewMeta?.qs || 0);
  const effectiveDuration = durationMinutes > 0 ? durationMinutes : Number(previewMeta?.mins || 0);
  const pos =
    allQs.length > 0
      ? Number(allQs[0]?.correct_score ?? 2)
      : Number(
          previewMeta?.pos ??
            (previewMeta?.marks && totalQs > 0
              ? Number((previewMeta.marks / totalQs).toFixed(2))
              : 2)
        );
  const neg =
    allQs.length > 0
      ? Number(allQs[0]?.negative_score ?? 0.5)
      : Number(previewMeta?.neg ?? Number((pos / 4).toFixed(2)));
  const posStr = `+${pos}`;
  const negStr = neg > 0 ? `-${neg}` : "0 (None)";
  const totalMarksVal =
    allQs.length > 0
      ? allQs.reduce((acc, q) => acc + Number(q.correct_score ?? pos), 0)
      : Number(previewMeta?.marks || (totalQs > 0 ? Number((totalQs * pos).toFixed(2)) : 0));

  const formatDurationLabel = (mins: number) =>
    mins > 0 ? `${mins} minutes` : bgStatus === "loading" ? "Loading..." : "Untimed";
  const formatDurationHi = (mins: number) =>
    mins > 0 ? `${mins} मिनट` : bgStatus === "loading" ? "लोड हो रहा है..." : "असीमित";

  const candidateLabel = (candidateName || "").trim();

  return (
    <div className={`ws-wrap ${readOnly ? "is-modal" : ""}`}>
      <div className="ws-bar">
        <button
          type="button"
          className="sp-btn"
          style={{ padding: "5px 10px", fontSize: 12 }}
          onClick={onBack}
          title={readOnly ? "Close" : "Go to Tests"}
        >
          {readOnly ? <X size={14} /> : "← Back"}
        </button>

        <div className="cbt-sp-brand">
          <BrandLogo className="cbt-sp-logo" />
          <span className="cbt-sp-word">
            <span className="sp-study">STUDY</span>
            <span className="sp-planner">PLANNER</span>
          </span>
        </div>

        <div className="ws-title">
          {title} · {page === 1 ? "Instructions" : "Symbols"}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          {!readOnly && bgStatus === "loading" && (
            <span
              className="sp-badge"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                fontSize: 11,
                background: "rgba(37, 99, 235, 0.12)",
                color: "#2563eb",
                border: "1px solid rgba(37, 99, 235, 0.28)",
              }}
              title="Downloading exam questions in the background while you read instructions"
            >
              <Loader2 size={12} className="animate-spin" /> Loading test...
            </span>
          )}
          {!readOnly && bgStatus === "ready" && allQs.length > 0 && (
            <span
              className="sp-badge"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                fontSize: 11,
                background: "rgba(16, 185, 129, 0.12)",
                color: "#059669",
                border: "1px solid rgba(16, 185, 129, 0.28)",
              }}
            >
              <CheckCircle2 size={12} /> Ready
            </span>
          )}
          <div style={{ display: "flex", gap: 4 }}>
            <button
              type="button"
              className={`sp-btn ${page === 1 ? "sp-btn-primary" : ""}`}
              style={{ padding: "4px 9px", fontSize: 11.5 }}
              onClick={() => setPage(1)}
            >
              1. Instructions
            </button>
            <button
              type="button"
              className={`sp-btn ${page === 2 ? "sp-btn-primary" : ""}`}
              style={{ padding: "4px 9px", fontSize: 11.5 }}
              onClick={() => setPage(2)}
            >
              2. Symbols
            </button>
          </div>
          <select
            aria-label="Test Language"
            value={lang}
            onChange={(e) => onLangChange(e.target.value as "en" | "hi" | "bilingual")}
          >
            <option value="en">English</option>
            <option value="hi">हिन्दी</option>
            <option value="bilingual">EN+HI</option>
          </select>
          <button
            type="button"
            className="cbt-hdr-btn"
            style={{ width: 28, height: 28, color: "inherit", borderColor: "var(--border)" }}
            onClick={onToggleTheme}
            title="Toggle theme"
          >
            {isDark ? <Sun size={14} /> : <Moon size={14} />}
          </button>
          {readOnly && (
            <button
              type="button"
              className="sp-btn"
              style={{ padding: "4px 9px", fontSize: 12 }}
              onClick={onBack}
            >
              Close
            </button>
          )}
        </div>
      </div>

      {!readOnly && bgStatus === "error" && (
        <div
          style={{
            margin: "10px 18px 0",
            padding: "10px 14px",
            borderRadius: 10,
            background: "rgba(239, 68, 68, 0.1)",
            border: "1px solid rgba(239, 68, 68, 0.35)",
            color: "var(--rose)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
            fontSize: 13,
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontWeight: 600 }}>
            <AlertCircle size={16} />
            {bgError || "Failed to load test paper in background."}
          </span>
          <div style={{ display: "flex", gap: 8 }}>
            {onRetryLoad && (
              <button
                type="button"
                className="sp-btn sp-btn-primary"
                style={{ padding: "5px 11px", fontSize: 12, display: "inline-flex", alignItems: "center", gap: 5 }}
                onClick={onRetryLoad}
              >
                <RefreshCw size={12} /> Retry
              </button>
            )}
            <button
              type="button"
              className="sp-btn"
              style={{ padding: "5px 11px", fontSize: 12 }}
              onClick={onBack}
            >
              Go to Tests
            </button>
          </div>
        </div>
      )}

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
                      <b>Duration: {formatDurationLabel(effectiveDuration)}</b> /{" "}
                      <span className="ws-hi">समयावधि: {formatDurationHi(effectiveDuration)}</span>
                    </li>
                    <li>
                      <b>Total Questions: {totalQs > 0 ? totalQs : "..."}</b> /{" "}
                      <span className="ws-hi">कुल प्रश्न: {totalQs > 0 ? totalQs : "..."}</span>
                    </li>
                    <li>
                      <b>Correct Marks: {posStr}</b> /{" "}
                      <span className="ws-hi">सही अंक: {posStr}</span>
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
                        <th>Marks</th>
                        <th>Negative</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sectionNames.length > 0 ? (
                        sectionNames.map((sec) => {
                          const list = sections[sec] || [];
                          const secPos = Number(list[0]?.correct_score ?? pos);
                          const secNeg = Number(list[0]?.negative_score ?? neg);
                          const secMarks = list.reduce(
                            (acc, q) => acc + Number(q.correct_score ?? secPos),
                            0
                          );
                          const isQual = qualSet.has(sec.trim().toLowerCase());
                          const secSec = sectionTimers[sec];
                          return (
                            <tr key={sec}>
                              <td>
                                <strong>{sec}</strong>
                                {secSec ? ` (${Math.round(secSec / 60)}m locked)` : ""}
                                {isQual && (
                                  <span
                                    className="sp-badge"
                                    style={{ marginLeft: 6, fontSize: 10 }}
                                  >
                                    Qualifying
                                  </span>
                                )}
                              </td>
                              <td>{list.length}</td>
                              <td>
                                {secMarks} ({secPos > 0 ? `+${secPos}` : secPos}/Q)
                              </td>
                              <td>{secNeg > 0 ? `-${secNeg}` : "0"}</td>
                            </tr>
                          );
                        })
                      ) : (
                        <tr>
                          <td>
                            <strong>General</strong>{" "}
                            {bgStatus === "loading" && (
                              <span style={{ fontSize: 11, color: "var(--muted)" }}>
                                (Syncing sections...)
                              </span>
                            )}
                          </td>
                          <td>{totalQs > 0 ? totalQs : "..."}</td>
                          <td>
                            {totalMarksVal > 0 ? `${totalMarksVal} (${posStr}/Q)` : posStr}
                          </td>
                          <td>{negStr}</td>
                        </tr>
                      )}
                      <tr className="tot">
                        <td>Total</td>
                        <td>{totalQs > 0 ? totalQs : "..."}</td>
                        <td colSpan={2}>
                          Time: {effectiveDuration > 0 ? `${effectiveDuration} Mins` : "Untimed"}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="ws-frame">
                <div className="ws-frame-head">2. Timing &amp; Submission / समय और उत्तर जमा करना</div>
                <div className="ws-frame-body">
                  <ul>
                    <li>
                      The timer (top right) is controlled automatically; Remaining time appears at the top right. /{" "}
                      <span className="ws-hi">
                        ऊपरी दाएँ कोने में टाइमर प्रदर्शित है; शेष समय वहीं दिखेगा।
                      </span>
                    </li>
                    <li>
                      The exam auto-submits when time ends—no manual submission required. /{" "}
                      <span className="ws-hi">
                        समय समाप्त होने पर परीक्षा स्वतः सबमिट हो जाएगी—मैनुअल सबमिशन की आवश्यकता नहीं है।
                      </span>
                    </li>
                    {hasSectionTimers ? (
                      <li>
                        Section-Locked Timers are active—each section auto-advances when its section clock expires. /{" "}
                        <span className="ws-hi">
                          सेक्शन-लॉक्ड टाइमर सक्रिय हैं—प्रत्येक अनुभाग का समय समाप्त होने पर अगला अनुभाग स्वतः खुलेगा।
                        </span>
                      </li>
                    ) : (
                      <li>
                        Before clicking Final Submit, review your Answered, Unanswered, and Marked counts carefully. /{" "}
                        <span className="ws-hi">
                          अंतिम सबमिशन से पहले अपने उत्तरित, अनुत्तरित और समीक्षा हेतु चिह्नित प्रश्नों की संख्या ध्यानपूर्वक जाँच लें।
                        </span>
                      </li>
                    )}
                  </ul>
                </div>
              </div>

              <div className="ws-frame">
                <div className="ws-frame-head">3. Language / भाषा</div>
                <div className="ws-frame-body">
                  <ul>
                    <li>
                      If an optional comprehension/language section (Hindi or English) is included, only your chosen language section appears during the exam; it cannot be changed once started. /{" "}
                      <span className="ws-hi">
                        यदि वैकल्पिक भाषा अनुभाग (हिंदी या अंग्रेजी) लागू है, तो आपकी प्रारंभिक पसंद के अनुसार केवल वही अनुभाग दिखाई देगा; परीक्षा शुरू होने के बाद इसे बदला नहीं जा सकता।
                      </span>
                    </li>
                    <li>
                      Other MCQ sections may be displayed in English, Hindi, or both (Bilingual), based on your language selection. /{" "}
                      <span className="ws-hi">
                        अन्य MCQ अनुभाग अंग्रेजी, हिंदी या दोनों (द्विभाषी) में दिख सकते हैं—आपके द्वारा की गई भाषा चयन के आधार पर।
                      </span>
                    </li>
                    <li>
                      If you select English, questions appear in English; if you select Hindi, questions appear in Hindi; if you select Bilingual (EN+HI), both appear together. /{" "}
                      <span className="ws-hi">
                        यदि आप अंग्रेजी चुनते हैं तो प्रश्न अंग्रेजी में, हिंदी चुनने पर हिंदी में, और द्विभाषी चुनने पर दोनों भाषाओं में दिखेंगे।
                      </span>
                    </li>
                    <li>
                      You can switch your display language at any time during the examination from the top bar. /{" "}
                      <span className="ws-hi">
                        आप परीक्षा के दौरान भी ऊपर दिए गए विकल्प से भाषा चयन बदल सकते हैं।
                      </span>
                    </li>
                    <li>
                      For language-oriented sections (e.g. English Comprehension), questions will be displayed in their original language only. /{" "}
                      <span className="ws-hi">
                        भाषा आधारित अनुभागों में प्रश्न केवल उसी भाषा में प्रदर्शित होंगे।
                      </span>
                    </li>
                  </ul>
                </div>
              </div>

              <div className="ws-frame">
                <div className="ws-frame-head">4. Navigation / नेविगेशन (परीक्षा में चलना)</div>
                <div className="ws-frame-body">
                  <ul>
                    <li>
                      All sections are visible; you can move freely between sections or questions in any order by clicking section names (top) or question palette numbers. /{" "}
                      <span className="ws-hi">
                        सभी अनुभाग हमेशा दिखाई देते हैं; आप किसी भी अनुभाग या प्रश्न पर सीधे क्लिक करके जा सकते हैं।
                      </span>
                    </li>
                    <li>
                      Use <b>Previous</b> or <b>Save &amp; Next</b> to move between questions; use <b>Mark for Review</b> to flag questions you wish to revisit later. /{" "}
                      <span className="ws-hi">
                        प्रश्नों के बीच जाने के लिए Previous या Save &amp; Next का उपयोग करें; बाद में देखने के लिए Mark for Review बटन दबाएँ।
                      </span>
                    </li>
                    <li>
                      After the last question in a section, <b>Save &amp; Next</b> takes you to the next section. /{" "}
                      <span className="ws-hi">
                        किसी अनुभाग का अंतिम प्रश्न पूरा करने के बाद Save &amp; Next अगला अनुभाग खोलेगा।
                      </span>
                    </li>
                  </ul>
                </div>
              </div>

              <div className="ws-frame">
                <div className="ws-frame-head">5. Answering / उत्तर देना</div>
                <div className="ws-frame-body">
                  <ul>
                    <li>
                      Each question has four options, out of which only one is correct. Select or change your answer at any time before saving. /{" "}
                      <span className="ws-hi">
                        हर प्रश्न के चार विकल्प होते हैं, जिनमें से केवल एक ही सही होता है। सहेजने से पहले किसी भी समय अपना उत्तर चुनें या बदलें।
                      </span>
                    </li>
                    <li>
                      Answers are recorded when selected and saved with <b>Save &amp; Next</b> (or Clear Response / clicking the chosen option again to deselect). /{" "}
                      <span className="ws-hi">
                        विकल्प चुनने पर उत्तर दर्ज होता है और Save &amp; Next पर क्लिक करने के बाद सुरक्षित होता है।
                      </span>
                    </li>
                    <li>
                      <span className="ws-hi">
                        अगर उत्तर बदलना है, तो प्रश्न पर फिर से जाकर नया उत्तर चुनें या Clear करें।
                      </span>
                    </li>
                  </ul>
                </div>
              </div>

              <div className="ws-frame">
                <div className="ws-frame-head">6. Additional Notes / अतिरिक्त निर्देश</div>
                <div className="ws-frame-body">
                  <ul>
                    <li>
                      Maintain silence and focus during the exam without switching tabs unnecessarily. /{" "}
                      <span className="ws-hi">
                        परीक्षा के दौरान शांत और एकाग्र रहें तथा अनावश्यक रूप से टैब न बदलें।
                      </span>
                    </li>
                    <li>
                      The system saves responses automatically and auto-submits when time ends. /{" "}
                      <span className="ws-hi">
                        हर उत्तर स्वचालित रूप से सिस्टम में सुरक्षित होता है और समय समाप्त होने पर स्वतः जमा हो जाता है।
                      </span>
                    </li>
                    <li>
                      In case of a network drop or accidental reload, reopen the test and click <b>Continue</b> to resume from your saved progress. /{" "}
                      <span className="ws-hi">
                        नेटवर्क टूटने या पेज रीलोड होने की स्थिति में आप अपनी सुरक्षित प्रगति से परीक्षा पुनः जारी रख सकते हैं।
                      </span>
                    </li>
                    <li>
                      Only first attempts count toward All-India Rank &amp; Topper Leaderboards; re-attempts update your personal practice analysis. /{" "}
                      <span className="ws-hi">
                        रैंक और लीडरबोर्ड के लिए केवल पहला प्रयास गिना जाता है; पुनः प्रयास से आप अपना अभ्यास विश्लेषण देख सकते हैं।
                      </span>
                    </li>
                    <li>
                      Review full question-by-question solutions, Mistake Notebook entries, and time comparisons after submitting. /{" "}
                      <span className="ws-hi">
                        सबमिट करने के बाद आप विस्तृत समाधान, गलती नोटबुक और समय विश्लेषण देख सकते हैं।
                      </span>
                    </li>
                  </ul>
                  <div style={{ textAlign: "center", fontWeight: 800, marginTop: 10, fontSize: 13.5, letterSpacing: 0.4 }}>
                    GOOD LUCK.
                  </div>
                </div>
              </div>
            </div>

            <aside className="ws-photo-col">
              <div className="ws-photo-box">
                <div className="ws-photo-sil">
                  {candidateLabel ? candidateLabel.slice(0, 1).toUpperCase() : "👤"}
                </div>
                <div className="ws-photo-cap">
                  {candidateLabel ? `CANDIDATE: ${candidateLabel.toUpperCase()}` : "YOUR PHOTO WILL APPEAR HERE"}
                </div>
              </div>
              <div className="ws-photo-box">
                <div className="ws-photo-sil">👤</div>
                <div className="ws-photo-cap">YOUR PHOTO WILL APPEAR HERE</div>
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
                {readOnly ? "Close" : "Go to Tests"}
              </button>
              <button type="button" className="btn-blue" onClick={() => setPage(2)}>
                Next
              </button>
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="ws-p2-wrap">
            <div className="ws-intro-blue">
              The different symbols used in the next pages are shown below. Please go through them and understand their meaning before you start the test.
            </div>

            {iface === "tcs" ? (
              <div className="sym-card">
                <div className="sym-head-tcs">
                  <div>Symbol</div>
                  <div>Meaning</div>
                </div>
                <div className="sym-row-tcs">
                  <span className="ic-center"><span className="tcs-ico s-nv">1</span></span>
                  <span><strong>Not Visited</strong> — You have not visited the question yet.</span>
                </div>
                <div className="sym-row-tcs">
                  <span className="ic-center"><span className="tcs-ico s-na">2</span></span>
                  <span><strong>Not Answered</strong> — You have visited the question but not answered it.</span>
                </div>
                <div className="sym-row-tcs">
                  <span className="ic-center"><span className="tcs-ico s-ans">3</span></span>
                  <span><strong>Answered</strong> — You have answered the question (saved with Save &amp; Next).</span>
                </div>
                <div className="sym-row-tcs mr">
                  <span className="ic-center"><span className="tcs-ico s-mr">4</span></span>
                  <span>
                    <strong>Marked for Review</strong> — You have NOT answered the question, but marked it for review.
                    <br /><small style={{ color: "var(--muted)" }}>Not considered for evaluation.</small>
                  </span>
                </div>
                <div className="sym-row-tcs amr">
                  <span className="ic-center"><span className="tcs-ico s-amr">5</span></span>
                  <span>
                    <strong>Answered &amp; Marked for Review</strong> — You have answered the question and also marked it for review.
                    <br /><small style={{ color: "var(--emerald)" }}>Will be considered for evaluation.</small>
                  </span>
                </div>
              </div>
            ) : (
              <div className="sym-card">
                <div className="sym-head-ed">
                  <div>Symbol</div>
                  <div>Description</div>
                </div>
                <div className="sym-row-ed">
                  <span className="ic-center"><span style={{ width: 16, height: 16, borderRadius: "50%", border: "1.5px solid #64748b", display: "inline-block" }} /></span>
                  <span>Option Not chosen</span>
                </div>
                <div className="sym-row-ed">
                  <span className="ic-center"><span style={{ width: 16, height: 16, borderRadius: "50%", border: "2px solid #2563eb", background: "#2563eb", boxShadow: "inset 0 0 0 3px #fff", display: "inline-block" }} /></span>
                  <span>Option chosen as correct (By clicking on it again you can delete your option and choose another option if desired.)</span>
                </div>
                <div className="sym-row-ed">
                  <span className="ic-center"><span className="ed-btn nv" style={{ width: 30, height: 26, margin: 0 }}>12</span></span>
                  <span>Question number shown in blue color indicates that you have not yet attempted the question.</span>
                </div>
                <div className="sym-row-ed">
                  <span className="ic-center"><span className="ed-btn ans" style={{ width: 30, height: 26, margin: 0 }}>13</span></span>
                  <span>Question number shown in green color indicates that you have answered the question.</span>
                </div>
                <div className="sym-row-ed">
                  <span className="ic-center"><span className="ed-btn mr" style={{ width: 30, height: 26 }}>14</span></span>
                  <span>You have not yet answered the question, but marked it for coming back for review later, if time permits.</span>
                </div>
                <div className="sym-row-ed">
                  <span className="ic-center"><span className="ed-btn amr" style={{ width: 30, height: 26 }}>15</span></span>
                  <span>You have answered the question, but marked it for review later, if time permits.</span>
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
                  <span>By clicking on this button, you can mark the question for review later. Please note that if you answer the question and mark for review, the question will be treated as answered and evaluated even if you do not review it.</span>
                </div>
                <div className="sym-row-ed">
                  <span className="ic-center"><span style={{ background: "#e7e5e4", color: "#111827", border: "1px solid #a8a29e", padding: "3px 7px", borderRadius: 5, fontSize: 11, fontWeight: 700 }}>Unmark Review</span></span>
                  <span>By clicking on this button, you can unmark the question for review</span>
                </div>
              </div>
            )}
          </div>

          <div className="ws-footer ws-p2-foot">
            {!readOnly && bgStatus === "loading" && optionalGroups.length === 0 && (
              <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 4 }}>
                Checking sections &amp; options in background...
              </div>
            )}
            {!readOnly && optionalGroups.length > 0 && (
              <div style={{ display: "grid", gap: 8, width: "100%", maxWidth: 520, marginBottom: 4 }}>
                {optionalGroups.map((grp, idx) => (
                  <div
                    key={grp.join("-")}
                    style={{
                      border: "1px solid var(--border)",
                      borderRadius: 10,
                      padding: "10px 12px",
                      background: "var(--surface-2, var(--card))",
                    }}
                  >
                    <div style={{ fontWeight: 800, fontSize: 12.5, marginBottom: 6 }}>
                      Choose Optional Subject (Group {idx + 1}) — locked once you begin
                    </div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      {grp.map((optSec) => {
                        const chosen = (optionalSelection[idx] || grp[0]) === optSec;
                        return (
                          <button
                            key={optSec}
                            type="button"
                            className={`att-chip ${chosen ? "is-on" : ""}`}
                            onClick={() => onOptionalSelect?.(idx, optSec)}
                          >
                            {optSec} ({(sections[optSec] || []).length} Qs)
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
            {!readOnly && agreeErr && (
              <div
                role="alert"
                style={{
                  padding: "8px 12px",
                  borderRadius: 8,
                  background: "rgba(239, 68, 68, 0.12)",
                  border: "1px solid rgba(239, 68, 68, 0.45)",
                  color: "var(--rose)",
                  fontSize: 12.5,
                  fontWeight: 700,
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <AlertCircle size={14} /> Please confirm that you have read the instructions.
              </div>
            )}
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
                  I have read all the instructions carefully and have understood them. I agree not to cheat or use unfair means in this examination. I understand that using unfair means of any sort for my own or someone else&apos;s advantage will lead to my immediate disqualification. The decision of StudyPlanner will be final in these matters and cannot be appealed.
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
                disabled={!readOnly && (waitingBegin || bgStatus === "error")}
                style={
                  !readOnly && (waitingBegin || bgStatus === "error")
                    ? { opacity: 0.7, cursor: "not-allowed" }
                    : undefined
                }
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
                {readOnly
                  ? "Close & Return to Test"
                  : waitingBegin
                  ? "Preparing Test..."
                  : "I am ready to begin"}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
