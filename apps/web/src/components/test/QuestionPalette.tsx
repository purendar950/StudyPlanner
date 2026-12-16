"use client";

import type { Dispatch, RefObject, SetStateAction } from "react";
import { Filter, X } from "lucide-react";
import type { QuizQuestion, SolutionPaletteScope, TestInterfaceMode } from "@/lib/types";

export interface PaletteCounts {
  nv: number;
  na: number;
  ans: number;
  mr: number;
  amr: number;
  right: number;
  wrong: number;
  skip: number;
}

export type QuizPalFilter = "all" | "ans" | "na" | "nv" | "mr" | "amr";
export type SolPalFilter = "all" | "right" | "wrong" | "skip";

interface QuestionPaletteProps {
  iface: TestInterfaceMode;
  viewMode: "quiz" | "solution";
  mobPalOpen: boolean;
  setMobPalOpen: (open: boolean) => void;
  setPalCollapsed: (c: boolean) => void;
  edFilterOpen: boolean;
  setEdFilterOpen: Dispatch<SetStateAction<boolean>>;
  counts: PaletteCounts;
  palFilter: QuizPalFilter;
  setPalFilter: Dispatch<SetStateAction<QuizPalFilter>>;
  solFilter: SolPalFilter;
  setSolFilter: Dispatch<SetStateAction<SolPalFilter>>;
  activeSection: string;
  setActiveSection: (s: string) => void;
  sectionNames: string[];
  hasSectionTimers: boolean;
  isPractice: boolean;
  submitting: boolean;
  paletteScope: SolutionPaletteScope | null;
  setPaletteScope: (s: SolutionPaletteScope | null) => void;
  setViewMode: (v: "welcome" | "quiz" | "result" | "solution") => void;
  activeQuestions: QuizQuestion[];
  sections: Record<string, QuizQuestion[]>;
  currentQ: QuizQuestion | null;
  qIdx: number;
  setQIdx: (idx: number) => void;
  getQuestionState: (q: QuizQuestion) => string;
  palGridRef: RefObject<HTMLDivElement | null>;
  onOpenSubmitSection: () => void;
  onOpenSubmitTest: () => void;
}

export function QuestionPalette({
  iface,
  viewMode,
  mobPalOpen,
  setMobPalOpen,
  setPalCollapsed,
  edFilterOpen,
  setEdFilterOpen,
  counts,
  palFilter,
  setPalFilter,
  solFilter,
  setSolFilter,
  activeSection,
  setActiveSection,
  sectionNames,
  hasSectionTimers,
  isPractice,
  submitting,
  paletteScope,
  setPaletteScope,
  setViewMode,
  activeQuestions,
  sections,
  currentQ,
  qIdx,
  setQIdx,
  getQuestionState,
  palGridRef,
  onOpenSubmitSection,
  onOpenSubmitTest,
}: QuestionPaletteProps) {
  return (
    <aside className={`cbt-pal ${mobPalOpen ? "mob-open" : ""}`}>
      {mobPalOpen && (
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "10px 14px",
            borderBottom: "1px solid var(--border)",
            fontWeight: 800,
          }}
        >
          <span>Question Palette</span>
          <button
            type="button"
            onClick={() => setMobPalOpen(false)}
            style={{ border: 0, background: "transparent", cursor: "pointer", color: "var(--text)" }}
          >
            <X size={18} />
          </button>
        </div>
      )}

      <div className={`pal-legend ${iface === "ediquity" && edFilterOpen && viewMode === "quiz" ? "ed-open" : ""}`}>
        {viewMode === "solution" ? (
          <>
            <button
              type="button"
              className={`lg ${solFilter === "right" ? "on" : ""}`}
              onClick={() => setSolFilter((prev) => (prev === "right" ? "all" : "right"))}
              title="Filter Correct (click again to show all)"
            >
              <span className="tcs-ico s-ans" style={{ width: 34, height: 29, fontSize: 12 }}>
                {counts.right}
              </span>
              <span>Correct</span>
            </button>
            <button
              type="button"
              className={`lg ${solFilter === "wrong" ? "on" : ""}`}
              onClick={() => setSolFilter((prev) => (prev === "wrong" ? "all" : "wrong"))}
              title="Filter Incorrect (click again to show all)"
            >
              <span className="tcs-ico s-na" style={{ width: 34, height: 29, fontSize: 12 }}>
                {counts.wrong}
              </span>
              <span>Incorrect</span>
            </button>
            <button
              type="button"
              className={`lg full ${solFilter === "skip" ? "on" : ""}`}
              onClick={() => setSolFilter((prev) => (prev === "skip" ? "all" : "skip"))}
              title="Filter Not Attempted (click again to show all)"
            >
              <span className="tcs-ico s-nv" style={{ width: 30, height: 29, fontSize: 12 }}>
                {counts.skip}
              </span>
              <span>Not Attempted</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className={`lg ${palFilter === "ans" ? "on" : ""}`}
              onClick={() => setPalFilter((prev) => (prev === "ans" ? "all" : "ans"))}
              title="Filter Answered (click again to show all)"
            >
              <span className="tcs-ico s-ans" style={{ width: 34, height: 29, fontSize: 12 }}>
                {counts.ans + counts.right}
              </span>
              <span>Answered</span>
            </button>
            <button
              type="button"
              className={`lg ${palFilter === "na" ? "on" : ""}`}
              onClick={() => setPalFilter((prev) => (prev === "na" ? "all" : "na"))}
              title="Filter Not Answered (click again to show all)"
            >
              <span className="tcs-ico s-na" style={{ width: 34, height: 29, fontSize: 12 }}>
                {counts.na + counts.wrong}
              </span>
              <span>Not Answered</span>
            </button>
            <button
              type="button"
              className={`lg ${palFilter === "nv" ? "on" : ""}`}
              onClick={() => setPalFilter((prev) => (prev === "nv" ? "all" : "nv"))}
              title="Filter Not Visited (click again to show all)"
            >
              <span className="tcs-ico s-nv" style={{ width: 30, height: 29, fontSize: 12 }}>
                {counts.nv}
              </span>
              <span>Not Visited</span>
            </button>
            <button
              type="button"
              className={`lg ${palFilter === "mr" ? "on" : ""}`}
              onClick={() => setPalFilter((prev) => (prev === "mr" ? "all" : "mr"))}
              title="Filter Marked for Review (click again to show all)"
            >
              <span className="tcs-ico s-mr" style={{ width: 30, height: 29, fontSize: 12 }}>
                {counts.mr}
              </span>
              <span>Marked for Review</span>
            </button>
            <button
              type="button"
              className={`lg full ${palFilter === "amr" ? "on" : ""}`}
              onClick={() => setPalFilter((prev) => (prev === "amr" ? "all" : "amr"))}
              title="Filter Answered & Marked for Review (click again to show all)"
            >
              <span className="tcs-ico s-amr" style={{ width: 30, height: 29, fontSize: 12 }}>
                {counts.amr}
              </span>
              <span>Answered &amp; Marked for Review (will also be evaluated)</span>
            </button>
          </>
        )}
      </div>

      <div className="pal-sec-lbl">
        {iface === "ediquity" ? (
          <>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <button
                type="button"
                className="ed-tri-btn"
                title="Collapse palette"
                onClick={() => setPalCollapsed(true)}
              >
                ▶
              </button>
              <button
                type="button"
                className={`ed-filter-toggle ${edFilterOpen ? "on" : ""}`}
                onClick={() => setEdFilterOpen((o) => !o)}
              >
                <Filter size={12} /> Filter
              </button>
            </div>
            <span>{activeSection.toUpperCase()}</span>
          </>
        ) : (
          <>
            <span>SECTION: {activeSection}</span>
            {viewMode === "solution" && (
              <select
                value={solFilter}
                onChange={(e) => setSolFilter(e.target.value as SolPalFilter)}
                style={{
                  fontSize: 11.5,
                  borderRadius: 6,
                  padding: "2px 6px",
                  background: "var(--surface)",
                  color: "var(--text)",
                  border: "1px solid var(--border)",
                }}
              >
                <option value="all">All</option>
                <option value="right">Correct</option>
                <option value="wrong">Wrong</option>
                <option value="skip">Skipped</option>
              </select>
            )}
          </>
        )}
      </div>

      {iface === "ediquity" && edFilterOpen && viewMode === "solution" && (
        <div className="pal-filters">
          {(["all", "right", "wrong", "skip"] as const).map((f) => (
            <button key={f} type="button" className={solFilter === f ? "on" : ""} onClick={() => setSolFilter(f)}>
              {f === "all" ? "All" : f === "right" ? "Correct" : f === "wrong" ? "Wrong" : "Skipped"}
            </button>
          ))}
        </div>
      )}

      <div className="tcs-choose">Choose a Question</div>

      <div className="pal-grid" ref={palGridRef}>
        {viewMode === "solution" && paletteScope
          ? paletteScope.groups.map((grp) => {
              const isCurGrp = !!currentQ && grp.items.some((x) => x.id === currentQ.id);
              return (
                <div key={grp.key} style={{ display: "contents" }}>
                  <div className={`ta-pal-grp ${isCurGrp ? "cur" : ""}`}>
                    <b>{grp.name}</b>
                    {grp.status && <span className={`ta-tier-pill tier-${grp.status}`}>{grp.status}</span>}
                    <small>{grp.sub}</small>
                  </div>
                  {grp.items.map((item) => {
                    const targetQ = (sections[item.sName] || [])[item.qIdxInSec];
                    if (!targetQ) return null;
                    const st = getQuestionState(targetQ);
                    const curCls = currentQ?.id === targetQ.id ? "current" : "";
                    if (iface === "tcs") {
                      const tcsCls = st === "right" ? "s-ans" : st === "wrong" ? "s-na" : "s-nv";
                      return (
                        <button
                          key={`${grp.key}-${item.id}`}
                          type="button"
                          className={`tcs-ico ${tcsCls} ${curCls}`}
                          onClick={() => {
                            setActiveSection(item.sName);
                            setQIdx(item.qIdxInSec);
                            setMobPalOpen(false);
                          }}
                        >
                          {item.qNo}
                        </button>
                      );
                    }
                    const edCls = st === "right" ? "sol-right" : st === "wrong" ? "sol-wrong" : "sol-skip";
                    return (
                      <button
                        key={`${grp.key}-${item.id}`}
                        type="button"
                        className={`ed-btn ${edCls} ${curCls}`}
                        onClick={() => {
                          setActiveSection(item.sName);
                          setQIdx(item.qIdxInSec);
                          setMobPalOpen(false);
                        }}
                      >
                        {item.qNo}
                      </button>
                    );
                  })}
                </div>
              );
            })
          : activeQuestions.map((q, idx) => {
              const st = getQuestionState(q);
              if (viewMode === "quiz" && palFilter !== "all") {
                if (palFilter === "ans" && st !== "ans" && st !== "right") return null;
                if (palFilter === "na" && st !== "na" && st !== "wrong") return null;
                if (palFilter === "nv" && st !== "nv") return null;
                if (palFilter === "mr" && st !== "mr") return null;
                if (palFilter === "amr" && st !== "amr") return null;
              }
              if (viewMode === "solution" && solFilter !== "all" && st !== solFilter) return null;

              const curCls = idx === qIdx ? "current" : "";

              if (iface === "tcs") {
                const tcsCls =
                  st === "right" || st === "ans"
                    ? "s-ans"
                    : st === "wrong" || st === "na"
                    ? "s-na"
                    : st === "mr"
                    ? "s-mr"
                    : st === "amr"
                    ? "s-amr"
                    : "s-nv";
                return (
                  <button
                    key={q.id}
                    type="button"
                    className={`tcs-ico ${tcsCls} ${curCls}`}
                    onClick={() => {
                      setQIdx(idx);
                      setMobPalOpen(false);
                    }}
                  >
                    {idx + 1}
                  </button>
                );
              }

              const edCls =
                st === "right" ? "sol-right" : st === "wrong" ? "sol-wrong" : st === "skip" ? "sol-skip" : st;
              return (
                <button
                  key={q.id}
                  type="button"
                  className={`ed-btn ${edCls} ${curCls}`}
                  onClick={() => {
                    setQIdx(idx);
                    setMobPalOpen(false);
                  }}
                >
                  {idx + 1}
                </button>
              );
            })}
      </div>

      {iface === "ediquity" && (() => {
        const ansCnt = viewMode === "solution" ? counts.right + counts.wrong : counts.ans + counts.amr + counts.right;
        const notAnsCnt = viewMode === "solution" ? counts.skip : counts.na + counts.nv + counts.wrong;
        return (
          <div className="ed-analysis-box">
            <div className="ed-analysis-hd">{activeSection} Analysis</div>
            <table className="ed-analysis-tbl">
              <tbody>
                <tr>
                  <td>Answered</td>
                  <td>
                    <span className="ed-cnt-badge">{ansCnt}</span>
                  </td>
                </tr>
                <tr>
                  <td>Not Answered</td>
                  <td>
                    <span className="ed-cnt-badge">{notAnsCnt}</span>
                  </td>
                </tr>
                <tr>
                  <td>Mark for Review</td>
                  <td>
                    <span className="ed-cnt-badge">{counts.mr}</span>
                  </td>
                </tr>
                <tr>
                  <td>Answered &amp; Marked for Review</td>
                  <td>
                    <span className="ed-cnt-badge">{counts.amr}</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        );
      })()}

      <div className="pal-foot">
        {viewMode === "solution" ? (
          <button
            type="button"
            className="sp-btn sp-btn-primary"
            style={{ width: "100%" }}
            onClick={() => {
              setPaletteScope(null);
              setViewMode("result");
            }}
          >
            Go to Analysis
          </button>
        ) : hasSectionTimers && sectionNames.indexOf(activeSection) < sectionNames.length - 1 ? (
          <button type="button" className="sp-btn sp-btn-primary" style={{ width: "100%" }} onClick={onOpenSubmitSection}>
            Submit Section →
          </button>
        ) : (
          <button
            type="button"
            className="sp-btn sp-btn-primary"
            style={{ width: "100%" }}
            disabled={submitting}
            onClick={onOpenSubmitTest}
          >
            {submitting ? "Submitting..." : isPractice ? "Finish & Summary" : "Submit Test"}
          </button>
        )}
      </div>
    </aside>
  );
}
