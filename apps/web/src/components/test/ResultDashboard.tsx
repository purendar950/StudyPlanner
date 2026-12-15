"use client";

import { useMemo, useState } from "react";
import { Sparkles, Trophy, X } from "lucide-react";
import type { QuizQuestion, StoredResultRecord } from "@/lib/types";
import { AiTestReportModal } from "@/components/ai/AiTestReportModal";
import { useAiShortLabel } from "@/components/ai/FreeAiProviderStrip";

function fmtTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`
    : `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function DonutRing({
  pct,
  color,
  val,
  label,
  sub,
}: {
  pct: number;
  color: string;
  val: string;
  label: string;
  sub: string;
}) {
  const clamped = Math.max(0, Math.min(100, pct));
  const r = 42;
  const c = 2 * Math.PI * r;
  const offset = c - (clamped / 100) * c;
  return (
    <div className="res-ring-card">
      <div className="res-ring-box">
        <svg className="res-ring-svg" viewBox="0 0 100 100">
          <circle cx="50" cy="50" r={r} fill="none" stroke="var(--res-track)" strokeWidth="8" />
          <circle
            cx="50"
            cy="50"
            r={r}
            fill="none"
            stroke={color}
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={offset}
            transform="rotate(-90 50 50)"
          />
        </svg>
        <div className="res-ring-center">
          <span className="res-ring-val">{val}</span>
          <span className="res-ring-lbl">{label}</span>
        </div>
      </div>
      <div className="res-ring-sub">{sub}</div>
    </div>
  );
}

export interface AttemptListEntry {
  atNo: number;
  score: number;
  timeTaken: number;
  createdAt: string;
}

export function ResultDashboard({
  quizTitle,
  totalDurationSec,
  sectionNames,
  sections,
  answers,
  qTime,
  record,
  attemptList,
  onSelectAttempt,
  onBack,
  onViewSolutions,
  onReattempt,
  onRetryWrong,
}: {
  quizTitle: string;
  totalDurationSec: number;
  sectionNames: string[];
  sections: Record<string, QuizQuestion[]>;
  answers: Record<string, string>;
  qTime: Record<string, number>;
  record: StoredResultRecord;
  attemptList: AttemptListEntry[];
  onSelectAttempt: (atNo: number) => void;
  onBack: () => void;
  onViewSolutions: (filter?: "all" | "right" | "wrong" | "skip") => void;
  onReattempt: () => void;
  onRetryWrong: () => void;
}) {
  const { payload, rankData, toppersList } = record;
  const [cutoffOverride, setCutoffOverride] = useState<number | null>(null);
  const [cmpScope, setCmpScope] = useState<string>("overall");
  const [modalMode, setModalMode] = useState<"topics" | "questions" | null>(null);
  const [aiDiagOpen, setAiDiagOpen] = useState(false);
  const aiShortLabel = useAiShortLabel();

  const metrics = useMemo(() => {
    const allQs = sectionNames.flatMap((n) => sections[n] || []);
    let hastyWrong = 0;
    let timeSink = 0;
    let sureShot = 0;
    let slowRight = 0;
    let negLost = 0;
    let timedCount = 0;
    let wrongOrSkipCount = 0;

    const topicMap = new Map<string, { name: string; r: number; w: number; sk: number; n: number; sec: number }>();

    for (const sName of sectionNames) {
      for (const q of sections[sName] || []) {
        const ans = answers[q.id];
        const t = qTime[q.id] || 0;
        if (t > 0) timedCount++;
        const isRight = ans && ans === String(q.answer);
        const isWrong = Boolean(ans && !isRight);
        const isSkip = !ans;
        const neg = Number(q.negative_score ?? 0.5);

        if (!isRight) wrongOrSkipCount++;
        if (isWrong) {
          negLost += neg;
          if (t > 0 && t < 10) hastyWrong++;
          if (t >= 45) timeSink++;
        } else if (isRight) {
          if (t > 0 && t <= 25) sureShot++;
          if (t >= 45) slowRight++;
        } else if (isSkip && t >= 45) {
          timeSink++;
        }

        const tp = q.topic || sName;
        const cur = topicMap.get(tp) || { name: tp, r: 0, w: 0, sk: 0, n: 0, sec: 0 };
        cur.n++;
        cur.sec += t;
        if (isRight) cur.r++;
        else if (isWrong) cur.w++;
        else cur.sk++;
        topicMap.set(tp, cur);
      }
    }

    const topics = Array.from(topicMap.values())
      .map((t) => ({
        ...t,
        scorePct: t.n ? Math.round((t.r / t.n) * 100) : 0,
        tier: t.n && t.r / t.n >= 0.75 ? "strong" : t.n && t.r / t.n >= 0.45 ? "moderate" : "weak",
      }))
      .sort((a, b) => a.scorePct - b.scorePct);

    const total = allQs.length;
    const att = payload.correct + payload.wrong;
    const skip = Math.max(0, total - att);
    const acc = att ? +((payload.correct / att) * 100).toFixed(1) : 0;
    const avgPace = timedCount > 0 ? +(payload.timeTaken / timedCount).toFixed(1) : 0;
    const potGain = +(hastyWrong * (2 + 0.5)).toFixed(2);
    const potScore = +(payload.score + potGain).toFixed(2);

    return {
      total,
      att,
      skip,
      acc,
      avgPace,
      timedCount,
      hastyWrong,
      timeSink,
      sureShot,
      slowRight,
      negLost: +negLost.toFixed(2),
      potGain,
      potScore,
      wrongOrSkipCount,
      topics,
      strongCnt: topics.filter((t) => t.tier === "strong").length,
      modCnt: topics.filter((t) => t.tier === "moderate").length,
      weakCnt: topics.filter((t) => t.tier === "weak").length,
    };
  }, [sectionNames, sections, answers, qTime, payload]);

  const cutoff = cutoffOverride ?? +(payload.total * 0.65).toFixed(1);
  const passedCut = payload.score >= cutoff;
  const diffCut = +(payload.score - cutoff).toFixed(2);
  const scorePct = payload.total > 0 ? Math.max(0, Math.round((payload.score / payload.total) * 100)) : 0;
  const attPct = metrics.total > 0 ? Math.round((metrics.att / metrics.total) * 100) : 0;
  const timePct = totalDurationSec > 0 ? Math.min(100, Math.round((payload.timeTaken / totalDurationSec) * 100)) : 0;
  const pacePct = metrics.avgPace > 0 ? Math.min(100, Math.round((Math.min(60, metrics.avgPace) / 60) * 100)) : 0;
  const weakFocus = metrics.topics.filter((t) => t.scorePct < 100).slice(0, 3);

  const activeSecName = cmpScope.startsWith("sec:") ? cmpScope.slice(4) : null;
  const activeSecStat = activeSecName ? payload.sections[activeSecName] : null;
  const cmpUserScore = activeSecStat ? activeSecStat.score : payload.score;
  const cmpMaxScore = activeSecStat ? activeSecStat.total : payload.total;
  const cmpUserAcc = activeSecStat
    ? activeSecStat.correct + activeSecStat.wrong > 0
      ? +((activeSecStat.correct / (activeSecStat.correct + activeSecStat.wrong)) * 100).toFixed(1)
      : 0
    : metrics.acc;
  const cmpUserTime = activeSecStat ? activeSecStat.timeTaken : payload.timeTaken;
  const cmpCutScore = +(cmpMaxScore * (cutoff / Math.max(1, payload.total))).toFixed(2);

  // Real Topper (#1) & Average Comparison
  const topperOne = toppersList[0] || null;
  const topperSec = activeSecName && topperOne?.sections ? topperOne.sections[activeSecName] : null;
  const cmpTopScore = activeSecName
    ? (typeof topperSec?.score === "number" ? topperSec.score : +(cmpMaxScore * 0.9).toFixed(2))
    : (typeof topperOne?.score === "number" ? topperOne.score : rankData.topperScore ?? +(cmpMaxScore * 0.9).toFixed(2));
  const cmpTopAcc = (() => {
    if (activeSecName && topperSec) {
      const c = Number(topperSec.correct || 0);
      const w = Number(topperSec.wrong || 0);
      return c + w > 0 ? +((c / (c + w)) * 100).toFixed(1) : 90;
    }
    if (topperOne) {
      const attT = Number(topperOne.correct || 0) + Number(topperOne.wrong || 0);
      return attT > 0 ? +((Number(topperOne.correct || 0) / attT) * 100).toFixed(1) : 90;
    }
    return 90;
  })();
  const cmpTopTime = activeSecName
    ? Number(topperSec?.timeTaken || 0)
    : Number(topperOne?.timeTaken || 0);

  const cmpAvgScore = activeSecName
    ? +(cmpMaxScore * ((rankData.avgScore ?? payload.score) / Math.max(1, payload.total))).toFixed(2)
    : (rankData.avgScore ?? payload.score);
  const cmpAvgAcc = rankData.avgAcc ?? metrics.acc;
  const cmpAvgTime = rankData.avgTime ?? payload.timeTaken;
  const maxTimeCmp = Math.max(1, cmpUserTime, cmpTopTime, cmpAvgTime);
  const gapToTopper = +(cmpTopScore - cmpUserScore).toFixed(2);
  const maxBucketCount = Math.max(1, ...(rankData.buckets || []).map((b) => b.count));

  return (
    <div className="res-wrap">
      <div className="res-topbar">
        <button type="button" className="sp-btn" onClick={onBack}>
          ← Go to Tests
        </button>
        <div className="res-top-right">
          {attemptList.length > 0 && (
            <select
              className="res-att-sel"
              value={payload.atNo || attemptList[0]?.atNo || 1}
              onChange={(e) => onSelectAttempt(Number(e.target.value))}
            >
              {attemptList.map((a) => (
                <option key={a.atNo} value={a.atNo}>
                  Attempt #{a.atNo} · {a.score}/{payload.total}
                </option>
              ))}
            </select>
          )}
          <button type="button" className="sp-btn ai-trigger-btn" onClick={() => setAiDiagOpen(true)}>
            <Sparkles size={15} /> AI Diagnosis · {aiShortLabel}
          </button>
          <button type="button" className="sp-btn sp-btn-primary" onClick={() => onViewSolutions("all")}>
            📖 Solution
          </button>
        </div>
      </div>

      <div className="res-title-row">
        <div className="res-title-main">
          <h2>{quizTitle}</h2>
          <div className="res-title-sub">
            <span>Attempt #{payload.atNo || 1}</span>
            <span>·</span>
            <span>Rank {rankData.rank}/{rankData.total}</span>
            <span>·</span>
            <span>Percentile {rankData.percentile}%</span>
            {rankData.avgScore !== null && (
              <>
                <span>·</span>
                <span>Avg {rankData.avgScore}</span>
              </>
            )}
          </div>
        </div>
        <div className="res-sub-acts">
          {metrics.wrongOrSkipCount > 0 && (
            <button type="button" className="sp-btn" onClick={onRetryWrong}>
              🔁 Retry {metrics.wrongOrSkipCount} Wrong/Skip
            </button>
          )}
          <button type="button" className="sp-btn" onClick={onReattempt}>
            ↺ Reattempt
          </button>
        </div>
      </div>

      {/* All-India Rank, Percentile & Topper Gap Strip */}
      <div className="att-stats-grid" style={{ marginBottom: 14 }}>
        <div className="att-stat">
          <b style={{ color: "var(--primary)" }}>
            #{rankData.rank || 1} <small style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)" }}>/ {Math.max(1, rankData.total)}</small>
          </b>
          <span>All-India Rank</span>
        </div>
        <div className="att-stat">
          <b style={{ color: "var(--emerald)" }}>{rankData.percentile}%</b>
          <span>Percentile</span>
        </div>
        <div className="att-stat">
          <b style={{ color: "var(--amber)" }}>
            {topperOne ? topperOne.score : (rankData.topperScore ?? payload.score)}
            <small style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)" }}>/{payload.total}</small>
          </b>
          <span>Topper #1 Score</span>
        </div>
        <div className="att-stat">
          <b>{rankData.avgScore !== null ? rankData.avgScore : payload.score}</b>
          <span>Class Average</span>
        </div>
        <div className="att-stat">
          <b style={{ color: topperOne && topperOne.score > payload.score ? "var(--rose)" : "var(--emerald)" }}>
            {topperOne && topperOne.score > payload.score
              ? `-${+(topperOne.score - payload.score).toFixed(2)}`
              : "Rank #1 🏆"}
          </b>
          <span>Gap to Topper</span>
        </div>
        <div className="att-stat">
          <b>{rankData.avgAcc !== null && rankData.avgAcc !== undefined ? `${rankData.avgAcc}%` : `${metrics.acc}%`}</b>
          <span>Avg Accuracy</span>
        </div>
      </div>

      {/* 6 SVG Donut Rings */}
      <section className="res-panel">
        <div className="res-sec-head">
          <h3>Overall Performance</h3>
          <button
            type="button"
            className={`res-cutoff-pill ${passedCut ? "pass" : ""}`}
            onClick={() => {
              const raw = prompt("Set custom Target Cut Off marks:", String(cutoff));
              if (raw !== null && !Number.isNaN(Number(raw))) setCutoffOverride(Number(raw));
            }}
          >
            {passedCut ? "✓ Cut Off Cleared" : "Cut Off"}: {cutoff} ✎
          </button>
        </div>
        <div className="res-rings-grid">
          <DonutRing pct={scorePct} color="#10b981" val={`${payload.score}/${payload.total}`} label="Score" sub={`${scorePct}% of max`} />
          <DonutRing pct={attPct} color="#2563eb" val={`${metrics.att}/${metrics.total}`} label="Attempted" sub={`${metrics.skip} skipped`} />
          <DonutRing pct={metrics.acc} color="#ec4899" val={`${metrics.acc}%`} label="Accuracy" sub={`${payload.correct}✓ · ${payload.wrong}✗`} />
          <DonutRing
            pct={payload.total ? Math.min(100, (metrics.negLost / payload.total) * 100) : 0}
            color="#7c3aed"
            val={`-${metrics.negLost}`}
            label="Negative Lost"
            sub={`Rank #${rankData.rank}/${rankData.total}`}
          />
          <DonutRing
            pct={pacePct}
            color="#f59e0b"
            val={metrics.avgPace > 0 ? `${metrics.avgPace}s/Q` : "N/A"}
            label="Avg Pace"
            sub={`${metrics.timedCount} Qs timed`}
          />
          <DonutRing
            pct={timePct}
            color="#ef4444"
            val={fmtTime(payload.timeTaken)}
            label="Time Spent"
            sub={`of ${fmtTime(totalDurationSec)}`}
          />
        </div>
      </section>

      {/* Diagnostic Banner */}
      <div className={`res-diag ${passedCut ? "good" : payload.score >= cutoff * 0.8 ? "warn" : ""}`}>
        <div className="res-diag-ic">{passedCut ? "🏆" : "🎯"}</div>
        <div className="res-diag-body">
          <h4 className="res-diag-title">
            {passedCut
              ? "Target Cut Off Cleared — Strong Run!"
              : payload.score >= cutoff * 0.8
              ? "Close to Target Cut Off — Small Polish Needed"
              : "Below Target Cut Off — High-Gain Topics Ahead"}
          </h4>
          <p className="res-diag-sub">
            {diffCut >= 0 ? `${diffCut} marks above` : `${Math.abs(diffCut)} marks below`} your Target Cut Off ({cutoff}/{payload.total}).
          </p>
          <div className="res-diag-bullets">
            <div className="res-diag-bullet">
              <span>📚</span>
              <div>
                <b>Focus on:</b>{" "}
                {weakFocus.length ? weakFocus.map((t) => `${t.name} (${t.r}/${t.n})`).join(", ") : "All topics mastered at 100%!"}
              </div>
            </div>
            <div className="res-diag-bullet">
              <span>🎯</span>
              <div>
                {metrics.hastyWrong > 0 ? (
                  <>
                    <b>{metrics.hastyWrong} hasty mistake(s)</b> (&lt;10s) cost potential marks — slowing down lifts score to <b>{metrics.potScore}/{payload.total}</b>.
                  </>
                ) : (
                  <>
                    <b>{payload.wrong} wrong answer(s)</b> deducted <b>-{metrics.negLost}</b> negative marks.
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Section Wise Table */}
      <section className="res-panel">
        <div className="res-sec-head">
          <h3>Section Wise Table</h3>
        </div>
        <div className="res-tbl-scroll">
          <table className="res-table">
            <thead>
              <tr>
                <th>Section</th>
                <th>Marks</th>
                <th>Correct</th>
                <th>Wrong</th>
                <th>Skip</th>
                <th>Accuracy</th>
                <th>Time</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(payload.sections).map(([name, s]) => {
                const sAtt = s.correct + s.wrong;
                const sAcc = sAtt > 0 ? ((s.correct / sAtt) * 100).toFixed(1) : "0.0";
                return (
                  <tr key={name}>
                    <td><b>{name}</b></td>
                    <td><b>{s.score}</b>/{s.total}</td>
                    <td className="res-num-ok">{s.correct}</td>
                    <td className="res-num-bad">{s.wrong}</td>
                    <td>{s.unattempted}</td>
                    <td><b>{sAcc}%</b></td>
                    <td>{fmtTime(s.timeTaken)}</td>
                  </tr>
                );
              })}
              <tr className="total-row">
                <td>Total</td>
                <td>{payload.score}/{payload.total}</td>
                <td className="res-num-ok">{payload.correct}</td>
                <td className="res-num-bad">{payload.wrong}</td>
                <td>{metrics.skip}</td>
                <td>{metrics.acc}%</td>
                <td>{fmtTime(payload.timeTaken)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Topic Snapshot + Question Insights */}
      <div className="res-two-col">
        <div className="res-panel">
          <div className="res-card-subhead">
            <div className="res-card-ic">📊</div>
            <div>
              <h4>Topic Snapshot</h4>
              <span>{metrics.topics.length} topic(s) in this test</span>
            </div>
          </div>
          <div className="res-snap-pills">
            <div className="res-snap-pill strong"><strong>{metrics.strongCnt}</strong><small>Strong</small></div>
            <div className="res-snap-pill moderate"><strong>{metrics.modCnt}</strong><small>Moderate</small></div>
            <div className="res-snap-pill weak"><strong>{metrics.weakCnt}</strong><small>Weak</small></div>
          </div>
          <div className="res-focus-lbl">Focus First</div>
          <div className="res-focus-list">
            {weakFocus.length ? (
              weakFocus.map((t) => (
                <div key={t.name} className="res-focus-row">
                  <span className="res-focus-name">{t.name}</span>
                  <div className="res-focus-track">
                    <div className="res-focus-fill" style={{ width: `${Math.max(4, t.scorePct)}%`, background: t.scorePct < 40 ? "#ef4444" : "#f59e0b" }} />
                  </div>
                  <span className="res-focus-cnt">{t.r}/{t.n}</span>
                </div>
              ))
            ) : (
              <div style={{ fontSize: 12.5, color: "var(--emerald)", fontWeight: 700 }}>Every topic scored 100%!</div>
            )}
          </div>
          <button type="button" className="res-cta-dark" onClick={() => setModalMode("topics")}>
            View topic analysis →
          </button>
        </div>

        <div className="res-panel">
          <div className="res-card-subhead">
            <div className="res-card-ic">⚡</div>
            <div>
              <h4>Question Insights</h4>
              <span>Based on your real time &amp; accuracy</span>
            </div>
          </div>
          <div className="res-ins-grid">
            <button type="button" className="res-ins-tile ins-amber" onClick={() => onViewSolutions("wrong")}>
              <span className="it-ic">⚠️</span><strong>{metrics.hastyWrong}</strong><small>Hasty Wrong (&lt;10s)</small>
            </button>
            <button type="button" className="res-ins-tile ins-rose" onClick={() => onViewSolutions("wrong")}>
              <span className="it-ic">⏳</span><strong>{metrics.timeSink}</strong><small>Time Sinks (≥45s)</small>
            </button>
            <button type="button" className="res-ins-tile ins-mint" onClick={() => onViewSolutions("right")}>
              <span className="it-ic">⚡</span><strong>{metrics.sureShot}</strong><small>Sure-Shot (≤25s)</small>
            </button>
            <button type="button" className="res-ins-tile ins-blue" onClick={() => onViewSolutions("right")}>
              <span className="it-ic">🐢</span><strong>{metrics.slowRight}</strong><small>Slow Correct (≥45s)</small>
            </button>
            <button type="button" className="res-ins-tile ins-violet" onClick={() => onViewSolutions("wrong")}>
              <span className="it-ic">💸</span><strong>-{metrics.negLost}</strong><small>{payload.wrong} Wrong Marks</small>
            </button>
            <button type="button" className="res-ins-tile ins-slate" onClick={() => onViewSolutions("skip")}>
              <span className="it-ic">⏭️</span><strong>{metrics.skip}</strong><small>Skipped</small>
            </button>
          </div>
          <button type="button" className="res-cta-dark" onClick={() => setModalMode("questions")}>
            View question analysis →
          </button>
        </div>
      </div>

      {/* Compare With Topper, Average & Cut Off */}
      <section className="res-panel">
        <div className="res-sec-head">
          <h3>Compare With Topper &amp; Average</h3>
          <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 700 }}>
            {gapToTopper > 0 ? `${gapToTopper} marks behind #1` : "Matching #1 Score 🏆"}
          </span>
        </div>
        <div className="res-cmp-tabs">
          <button type="button" className={`sp-btn ${cmpScope === "overall" ? "sp-btn-primary" : ""}`} style={{ padding: "5px 12px", fontSize: 12 }} onClick={() => setCmpScope("overall")}>
            Overall
          </button>
          {sectionNames.map((n) => (
            <button key={n} type="button" className={`sp-btn ${cmpScope === `sec:${n}` ? "sp-btn-primary" : ""}`} style={{ padding: "5px 12px", fontSize: 12 }} onClick={() => setCmpScope(`sec:${n}`)}>
              {n}
            </button>
          ))}
        </div>
        <div className="res-cmp-legend">
          <span><i style={{ background: "#2563eb" }} /> YOU</span>
          <span><i style={{ background: "#10b981" }} /> TOPPER #1</span>
          <span><i style={{ background: "#f59e0b" }} /> AVERAGE</span>
          <span><i style={{ background: "#7c3aed" }} /> CUT OFF</span>
        </div>
        <div className="res-cmp-list">
          <div className="res-cmp-row">
            <div className="res-cmp-lbl">Score</div>
            <div className="res-cmp-bars">
              <div className="res-cmp-track"><div className="res-cmp-fill" style={{ width: `${cmpMaxScore ? Math.max(2, (cmpUserScore / cmpMaxScore) * 100) : 2}%`, background: "#2563eb" }} /></div>
              <div className="res-cmp-track"><div className="res-cmp-fill" style={{ width: `${cmpMaxScore ? Math.max(2, (cmpTopScore / cmpMaxScore) * 100) : 2}%`, background: "#10b981" }} /></div>
              <div className="res-cmp-track"><div className="res-cmp-fill" style={{ width: `${cmpMaxScore ? Math.max(2, (cmpAvgScore / cmpMaxScore) * 100) : 2}%`, background: "#f59e0b" }} /></div>
              <div className="res-cmp-track"><div className="res-cmp-fill" style={{ width: `${cmpMaxScore ? Math.max(2, (cmpCutScore / cmpMaxScore) * 100) : 2}%`, background: "#7c3aed" }} /></div>
            </div>
            <div className="res-cmp-vals">
              <span>{cmpUserScore}</span>
              <span style={{ color: "#10b981" }}>{cmpTopScore}</span>
              <span style={{ color: "#d97706" }}>{cmpAvgScore}</span>
              <span style={{ color: "#7c3aed" }}>{cmpCutScore}</span>
            </div>
          </div>
          <div className="res-cmp-row">
            <div className="res-cmp-lbl">Accuracy</div>
            <div className="res-cmp-bars">
              <div className="res-cmp-track"><div className="res-cmp-fill" style={{ width: `${Math.max(2, cmpUserAcc)}%`, background: "#2563eb" }} /></div>
              <div className="res-cmp-track"><div className="res-cmp-fill" style={{ width: `${Math.max(2, cmpTopAcc)}%`, background: "#10b981" }} /></div>
              <div className="res-cmp-track"><div className="res-cmp-fill" style={{ width: `${Math.max(2, cmpAvgAcc)}%`, background: "#f59e0b" }} /></div>
              <div className="res-cmp-track"><div className="res-cmp-fill" style={{ width: "65%", background: "#7c3aed" }} /></div>
            </div>
            <div className="res-cmp-vals">
              <span>{cmpUserAcc}%</span>
              <span style={{ color: "#10b981" }}>{cmpTopAcc}%</span>
              <span style={{ color: "#d97706" }}>{cmpAvgAcc}%</span>
              <span style={{ color: "#7c3aed" }}>65%</span>
            </div>
          </div>
          <div className="res-cmp-row">
            <div className="res-cmp-lbl">Time</div>
            <div className="res-cmp-bars">
              <div className="res-cmp-track"><div className="res-cmp-fill" style={{ width: `${Math.max(4, (cmpUserTime / maxTimeCmp) * 100)}%`, background: "#2563eb" }} /></div>
              <div className="res-cmp-track"><div className="res-cmp-fill" style={{ width: `${Math.max(4, (cmpTopTime / maxTimeCmp) * 100)}%`, background: "#10b981" }} /></div>
              <div className="res-cmp-track"><div className="res-cmp-fill" style={{ width: `${Math.max(4, (cmpAvgTime / maxTimeCmp) * 100)}%`, background: "#f59e0b" }} /></div>
            </div>
            <div className="res-cmp-vals">
              <span>{fmtTime(cmpUserTime)}</span>
              <span style={{ color: "#10b981" }}>{cmpTopTime > 0 ? fmtTime(cmpTopTime) : "—"}</span>
              <span style={{ color: "#d97706" }}>{cmpAvgTime > 0 ? fmtTime(cmpAvgTime) : "—"}</span>
            </div>
          </div>
        </div>

        {(rankData.buckets || []).length > 0 && (
          <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--border)" }}>
            <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 8, color: "var(--muted)" }}>
              Score Distribution Across {Math.max(1, rankData.total)} Attempt(s)
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 8, alignItems: "end" }}>
              {(rankData.buckets || []).map((b, bi) => {
                const userPct = payload.total > 0 ? Math.max(0, Math.min(100, (payload.score / payload.total) * 100)) : 0;
                const isMine = Math.min(4, Math.floor(userPct / 20)) === bi;
                const barH = Math.max(6, Math.round((b.count / maxBucketCount) * 44));
                return (
                  <div key={b.label} style={{ textAlign: "center", display: "grid", gap: 4 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: isMine ? "var(--primary)" : "var(--muted)" }}>{b.count}</div>
                    <div style={{ height: 48, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
                      <div
                        style={{
                          width: "70%",
                          height: barH,
                          borderRadius: 6,
                          background: isMine ? "var(--primary)" : "var(--surface-2)",
                          border: `1px solid ${isMine ? "var(--primary)" : "var(--border)"}`,
                        }}
                      />
                    </div>
                    <div style={{ fontSize: 10.5, fontWeight: isMine ? 800 : 600, color: isMine ? "var(--primary)" : "var(--muted)" }}>
                      {b.label}{isMine ? " • You" : ""}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Toppers Leaderboard */}
      <section className="res-panel">
        <div className="res-sec-head">
          <h3 style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Trophy size={16} color="var(--amber)" /> Toppers Leaderboard (Top 10)
          </h3>
          <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 700 }}>
            Your Rank: #{rankData.rank || 1} of {Math.max(1, rankData.total)}
          </span>
        </div>
        {toppersList.length === 0 ? (
          <div style={{ fontSize: 13, color: "var(--muted)" }}>Submit an online attempt to appear on the leaderboard.</div>
        ) : (
          <div style={{ display: "grid", gap: 8 }}>
            {toppersList.map((t, i) => {
              const tAtt = Number(t.correct || 0) + Number(t.wrong || 0);
              const tAcc = tAtt > 0 ? Math.round((Number(t.correct || 0) / tAtt) * 100) : 0;
              const isMe = t.name === payload.name && Math.abs(t.score - payload.score) < 0.01;
              return (
                <div
                  key={`${t.name}-${i}`}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 10,
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: isMe ? "color-mix(in srgb, var(--primary) 12%, var(--surface-2))" : "var(--surface-2)",
                    border: isMe ? "1px solid var(--primary)" : "1px solid var(--border)",
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span className={`sp-badge ${i === 0 ? "sp-badge-pro" : ""}`}>#{i + 1}</span>
                    <span style={{ fontWeight: 800, fontSize: 13.5 }}>
                      {t.name} {isMe ? "(You)" : ""}
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: 12, fontSize: 12.5, alignItems: "center", flexWrap: "wrap" }}>
                    <b style={{ color: i === 0 ? "var(--emerald)" : "var(--text)" }}>
                      {t.score}/{payload.total}
                    </b>
                    {tAtt > 0 && (
                      <span style={{ color: "var(--muted)" }}>
                        {t.correct}✓ · {t.wrong}✗ ({tAcc}%)
                      </span>
                    )}
                    <span style={{ color: "var(--muted)" }}>{fmtTime(t.timeTaken)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Modal for Topic / Question Breakdown */}
      {modalMode && (
        <div className="res-modal-ov" onClick={(e) => { if (e.target === e.currentTarget) setModalMode(null); }}>
          <div className="res-modal">
            <div className="res-modal-head">
              <strong style={{ flex: 1 }}>{modalMode === "topics" ? "Topic-Wise Breakdown" : "Question-Wise Timing & Status"}</strong>
              <button type="button" onClick={() => setModalMode(null)} style={{ border: 0, background: "transparent", cursor: "pointer", color: "var(--text)" }}>
                <X size={18} />
              </button>
            </div>
            <div style={{ padding: 16, overflowY: "auto", display: "grid", gap: 8 }}>
              {modalMode === "topics"
                ? metrics.topics.map((t) => (
                    <div key={t.name} style={{ display: "flex", justifyContent: "space-between", padding: "10px 12px", borderRadius: 10, background: "var(--surface-2)" }}>
                      <span><b>{t.name}</b> ({t.r}✓ / {t.w}✗ / {t.sk} skip)</span>
                      <b>{t.scorePct}%</b>
                    </div>
                  ))
                : sectionNames.flatMap((sName) =>
                    (sections[sName] || []).map((q, idx) => {
                      const ans = answers[q.id];
                      const st = !ans ? "Skipped" : ans === String(q.answer) ? "Correct" : "Wrong";
                      const qs = record.questionStats?.[q.id];
                      const qTot = qs ? qs.correct + qs.wrong + qs.skip : 0;
                      const peerRight = qTot > 0 && qs ? `${Math.round((qs.correct / qTot) * 100)}% peers right · ` : "";
                      return (
                        <div key={q.id} style={{ display: "flex", justifyContent: "space-between", padding: "9px 12px", borderRadius: 10, background: "var(--surface-2)", fontSize: 13 }}>
                          <span><b>{sName} Q{idx + 1}</b> · {q.topic || "General"}</span>
                          <span>{peerRight}{st} · {qTime[q.id] || 0}s</span>
                        </div>
                      );
                    })
                  )}
            </div>
          </div>
        </div>
      )}

      <AiTestReportModal
        open={aiDiagOpen}
        onClose={() => setAiDiagOpen(false)}
        quizTitle={quizTitle}
        sectionNames={sectionNames}
        sections={sections}
        answers={answers}
        qTime={qTime}
        score={payload.score}
        maxScore={payload.total}
        right={payload.correct}
        wrong={payload.wrong}
        skip={metrics.skip}
      />
    </div>
  );
}
