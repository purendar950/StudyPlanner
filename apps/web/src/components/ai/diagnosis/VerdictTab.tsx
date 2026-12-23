"use client";

import { useState } from "react";
import { Check, ChevronRight, Pencil, TrendingDown, TrendingUp, X } from "lucide-react";
import {
  WEAK_TAG_META,
  type ProgressInsight,
  type SectionStat,
  type Verdict,
  type WeakTopic,
} from "@/lib/ai-diagnosis";
import { CountUp, ScoreRing, Sparkline, StackBar, stagger } from "./motion";

export const DX_COLORS = {
  right: "var(--dx-good)",
  wrong: "var(--dx-bad)",
  neg: "var(--dx-neg)",
  skip: "var(--dx-warn)",
  slow: "var(--dx-slow)",
};

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ""));

function TargetEditor({ verdict, onSave }: { verdict: Verdict; onSave: (v: number | null) => void }) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState("");
  if (editing) {
    return (
      <form
        className="dx-target-form"
        onSubmit={(e) => {
          e.preventDefault();
          const n = Number(val);
          onSave(Number.isFinite(n) && n > 0 ? Math.min(n, verdict.maxScore) : null);
          setEditing(false);
        }}
      >
        <label className="dx-sr" htmlFor="dx-target-in">Target score</label>
        <input
          id="dx-target-in"
          type="number"
          inputMode="decimal"
          min={0}
          max={verdict.maxScore}
          step="0.5"
          autoFocus
          placeholder={`e.g. ${Math.round(verdict.maxScore * 0.6)}`}
          value={val}
          onChange={(e) => setVal(e.target.value)}
        />
        <button type="submit" className="dx-icon-btn" aria-label="Save target">
          <Check size={15} />
        </button>
        <button type="button" className="dx-icon-btn" aria-label="Cancel" onClick={() => setEditing(false)}>
          <X size={15} />
        </button>
      </form>
    );
  }
  if (verdict.target == null) {
    return (
      <button
        type="button"
        className="dx-target-set"
        onClick={() => {
          setVal("");
          setEditing(true);
        }}
      >
        🎯 Set your target score
        <small>Your expected cut-off / goal for this exam</small>
      </button>
    );
  }
  const met = (verdict.gap ?? 0) <= 0;
  return (
    <div className={`dx-target ${met ? "is-met" : ""}`}>
      <div className="dx-target-row">
        <span>Target</span>
        <b>{fmt(verdict.target)}</b>
        <button
          type="button"
          className="dx-icon-btn sm"
          aria-label="Edit target score"
          onClick={() => {
            setVal(String(verdict.target));
            setEditing(true);
          }}
        >
          <Pencil size={12} />
        </button>
      </div>
      <div className="dx-target-gap">
        {met ? `✓ Cleared by ${fmt(Math.abs(verdict.gap ?? 0))} marks` : `Need +${fmt(verdict.gap ?? 0)} marks`}
      </div>
    </div>
  );
}

export function VerdictTab({
  title,
  verdict: v,
  weak,
  sections,
  progress,
  currentId,
  onSaveTarget,
  onGo,
}: {
  title: string;
  verdict: Verdict;
  weak: WeakTopic[];
  sections: SectionStat[];
  progress: ProgressInsight;
  currentId: string;
  onSaveTarget: (v: number | null) => void;
  onGo: (tab: "topics" | "plan") => void;
}) {
  const lostTotal = v.wrongForgone + v.negLost + v.skippedForgone;
  const scored = Math.max(0, v.maxScore - lostTotal);
  const spark = progress.mocks.map((m) => (m.max > 0 ? Math.round((m.score / m.max) * 1000) / 10 : 0));
  const prevMocks = progress.mocks.filter((m) => m.id !== currentId);

  return (
    <div className="dx-stagger">
      <section className="dx-hero" style={stagger(0)} aria-label="Score verdict">
        <ScoreRing value={Math.max(0, v.score)} max={v.maxScore} target={v.target}>
          <b><CountUp value={v.score} decimals={Number.isInteger(v.score) ? 0 : 2} /></b>
          <span>of {v.maxScore}</span>
        </ScoreRing>
        <div className="dx-hero-side">
          <div className="dx-hero-kicker">{title}</div>
          <TargetEditor verdict={v} onSave={onSaveTarget} />
          {v.quickWin > 0 && (
            <div className="dx-quickwin" title="Easy-for-peers misses and hasty wrong answers you can realistically fix">
              ⚡ <b>+{fmt(v.quickWin)}</b> quick-win marks recoverable
            </div>
          )}
        </div>
      </section>

      <div className="dx-kpis" style={stagger(1)}>
        <div className="dx-kpi">
          <b><CountUp value={v.attemptRate} suffix="%" /></b>
          <span>Attempted<small>{v.attempted} of {v.totalQ}</small></span>
        </div>
        <div className="dx-kpi" style={{ ["--c" as string]: v.accuracy >= 75 ? DX_COLORS.right : v.accuracy >= 55 ? DX_COLORS.skip : DX_COLORS.wrong }}>
          <b><CountUp value={v.accuracy} suffix="%" /></b>
          <span>Accuracy<small>on attempted</small></span>
        </div>
        <div className="dx-kpi" style={{ ["--c" as string]: DX_COLORS.neg }}>
          <b><CountUp value={v.negLost} decimals={Number.isInteger(v.negLost) ? 0 : 2} prefix="−" /></b>
          <span>Negative<small>{v.wrong} wrong</small></span>
        </div>
        <div className="dx-kpi" style={{ ["--c" as string]: DX_COLORS.skip }}>
          <b><CountUp value={v.skipped} /></b>
          <span>Skipped<small>{fmt(v.skippedForgone)} marks left</small></span>
        </div>
      </div>

      <section className="dx-card" style={stagger(2)} aria-labelledby="dx-lost-h">
        <h3 id="dx-lost-h" className="dx-h">Where your {v.maxScore} marks went</h3>
        <StackBar
          height={14}
          label="Marks breakdown"
          parts={[
            { v: scored, color: DX_COLORS.right, title: "Kept" },
            { v: v.wrongForgone, color: DX_COLORS.wrong, title: "Wrong answers" },
            { v: v.negLost, color: DX_COLORS.neg, title: "Negative marking" },
            { v: v.skippedForgone, color: DX_COLORS.skip, title: "Not attempted" },
          ]}
        />
        <ul className="dx-legend">
          <li style={{ ["--c" as string]: DX_COLORS.right }}><i />Scored<b>{fmt(v.score)}</b></li>
          <li style={{ ["--c" as string]: DX_COLORS.skip }}><i />Not attempted<b>{fmt(v.skippedForgone)}</b></li>
          <li style={{ ["--c" as string]: DX_COLORS.wrong }}><i />Wrong answers<b>{fmt(v.wrongForgone)}</b></li>
          <li style={{ ["--c" as string]: DX_COLORS.neg }}><i />Negative marks<b>−{fmt(v.negLost)}</b></li>
        </ul>
        {(v.slowCount > 0 || v.hastyWrong > 0) && (
          <p className="dx-note-line">
            {v.slowCount > 0 && <>⏳ {v.slowCount} slow question{v.slowCount === 1 ? "" : "s"} (+{Math.round(v.slowExtraSec / 60)} min over par). </>}
            {v.hastyWrong > 0 && <>⚡ {v.hastyWrong} hasty wrong (−{fmt(v.hastyLost)} marks).</>}
          </p>
        )}
      </section>

      {sections.length > 0 && (
        <section className="dx-card" style={stagger(3)} aria-labelledby="dx-sec-h">
          <h3 id="dx-sec-h" className="dx-h">Sections</h3>
          {sections.map((s) => (
            <div key={s.name} className="dx-sec">
              <div className="dx-sec-top">
                <span className="dx-sec-name">{s.name}</span>
                {s.attempted === 0 ? (
                  <span className="dx-pill" style={{ ["--c" as string]: DX_COLORS.skip }}>Not attempted</span>
                ) : (
                  <b className="dx-sec-acc">{s.acc}% acc</b>
                )}
              </div>
              <StackBar
                label={`${s.r} right, ${s.w} wrong, ${s.s} skipped`}
                parts={[
                  { v: s.r, color: DX_COLORS.right },
                  { v: s.w, color: DX_COLORS.wrong },
                  { v: s.s, color: DX_COLORS.skip },
                ]}
              />
              <div className="dx-sec-meta">
                {fmt(s.score)}/{fmt(s.max)} marks · attempted {s.attempted}/{s.n}
              </div>
            </div>
          ))}
          <ul className="dx-legend inline">
            <li style={{ ["--c" as string]: DX_COLORS.right }}><i />Right</li>
            <li style={{ ["--c" as string]: DX_COLORS.wrong }}><i />Wrong</li>
            <li style={{ ["--c" as string]: DX_COLORS.skip }}><i />Skipped</li>
          </ul>
        </section>
      )}

      {weak.length > 0 && (
        <section className="dx-card" style={stagger(4)} aria-labelledby="dx-top-h">
          <div className="dx-h-row">
            <h3 id="dx-top-h" className="dx-h">Fix these first</h3>
            <button type="button" className="dx-link" onClick={() => onGo("topics")}>
              All weak topics <ChevronRight size={14} />
            </button>
          </div>
          {weak.slice(0, 3).map((t, i) => (
            <div key={t.key} className="dx-mini">
              <span className="dx-rank">{i + 1}</span>
              <div className="dx-mini-body">
                <b>{t.name}</b>
                <span className="dx-pill" style={{ ["--c" as string]: WEAK_TAG_META[t.primary].color }}>{WEAK_TAG_META[t.primary].label}</span>
              </div>
              <span className="dx-gain">+{fmt(t.recoverable)}</span>
            </div>
          ))}
          <button type="button" className="dx-cta" onClick={() => onGo("plan")}>
            See my 7-day plan <ChevronRight size={16} />
          </button>
        </section>
      )}

      <section className="dx-card" style={stagger(5)} aria-labelledby="dx-prog-h">
        <h3 id="dx-prog-h" className="dx-h">Progress across mocks</h3>
        {prevMocks.length === 0 ? (
          <p className="dx-muted">
            This is your first diagnosed mock for this exam. Take your next mock and open AI Diagnosis again — your score trend and recurring weak topics will appear here.
          </p>
        ) : (
          <>
            <div className="dx-prog">
              <Sparkline values={spark} label={`Score % trend: ${spark.join(", ")}`} />
              <div className="dx-prog-stats">
                <Delta label="Score" value={progress.scorePctDelta} unit=" pts" />
                <Delta label="Accuracy" value={progress.accDelta} unit=" pts" />
                <Delta label="Attempts" value={progress.attemptDelta} unit=" pts" />
              </div>
            </div>
            <div className="dx-muted small">
              Last {progress.mocks.length} mocks · best {progress.bestScorePct}% of max
            </div>
            {progress.recurring.length > 0 && (
              <div className="dx-recur">
                <div className="dx-sub-h">Keeps coming back</div>
                {progress.recurring.slice(0, 5).map((r) => (
                  <div key={r.topic} className="dx-recur-row">
                    <span>{r.topic}</span>
                    <span className="dx-dots" aria-label={`weak in ${r.weakIn} of last ${r.of} mocks`}>
                      {Array.from({ length: r.of }, (_, i) => (
                        <i key={i} className={i < r.weakIn ? "on" : ""} />
                      ))}
                    </span>
                    <small>weak in {r.weakIn} of {r.of}</small>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function Delta({ label, value, unit }: { label: string; value: number | null; unit: string }) {
  if (value == null) return null;
  const up = value > 0;
  const flat = value === 0;
  return (
    <div className={`dx-delta ${flat ? "" : up ? "up" : "down"}`}>
      {flat ? "→" : up ? <TrendingUp size={14} /> : <TrendingDown size={14} />}
      <b>
        {up ? "+" : ""}
        {value}
        {unit}
      </b>
      <span>{label}</span>
    </div>
  );
}
