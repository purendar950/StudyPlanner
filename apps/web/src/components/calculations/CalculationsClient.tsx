"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  Calculator,
  Check,
  ChevronRight,
  Delete,
  Flame,
  HelpCircle,
  Lightbulb,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Table2,
  Trash2,
  Trophy,
  Volume2,
  VolumeX,
  X,
  Zap,
} from "lucide-react";
import {
  ALL_SPEED_TOPICS,
  applyDifficultyToConfig,
  buildReferenceRows,
  CFG_FIELDS,
  CHART_KEYS,
  generateSpeedQuestion,
  getDefaultConfig,
  loadSpeedProgress,
  PCT_TABLE,
  playCalcBeep,
  previewQuestionText,
  PYTH_TRIPLES,
  saveSpeedProgress,
  SPEED_SECTIONS,
  TOPIC_LABEL,
  TRIG_VALUES_TABLE,
  type SpeedConfigMap,
  type SpeedDifficulty,
  type SpeedMathProgress,
  type SpeedQuestion,
  type SpeedTargetMode,
  type TrigAngleLevel,
} from "@/lib/speed-math";
import { recordRecentVisit } from "@/lib/recent-tracker";
import { getLocalProfile } from "@/lib/supabase";

type MainTab = "practise" | "quiz" | "charts" | "progress";
type ScreenMode = "tabs" | "setup" | "chart" | "drill" | "result";
type ChartKey = "table" | "square" | "squareroot" | "cube" | "cuberoot" | "percentage" | "trig" | "alpha" | "pyth";

interface DrillState {
  key: string;
  name: string;
  index: number;
  score: number;
  streak: number;
  cur: SpeedQuestion;
  input: string;
  inA: string;
  inB: string;
  activeInput: "A" | "B";
  lock: boolean;
  qLeft: number; // 20s per question
  startedAt: number;
  diff: SpeedDifficulty;
  target: SpeedTargetMode;
  nq: number;
  seconds: number;
  tableType: 1 | 2 | 3 | null;
  angleLevel: TrigAngleLevel;
  useRange: boolean;
}

const QUESTION_SECONDS = 20;

export function CalculationsClient() {
  const [username, setUsername] = useState<string>("");
  const [prog, setProg] = useState<SpeedMathProgress>(() => loadSpeedProgress());
  const [mainTab, setMainTab] = useState<MainTab>("practise");
  const [screen, setScreen] = useState<ScreenMode>("tabs");
  const [topicQuery, setTopicQuery] = useState("");
  const [audioOn, setAudioOn] = useState(true);
  const [autoSubmitMcq, setAutoSubmitMcq] = useState(true);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);

  // Setup state
  const [setupKey, setSetupKey] = useState("addition");
  const [setupName, setSetupName] = useState("Addition");
  const [cfg, setCfg] = useState<SpeedConfigMap>(() => getDefaultConfig("addition"));
  const [diff, setDiff] = useState<SpeedDifficulty>("Medium");
  const [target, setTarget] = useState<SpeedTargetMode>("Questions");
  const [nq, setNq] = useState(10);
  const [useRange, setUseRange] = useState(false);
  const [angleLevel, setAngleLevel] = useState<TrigAngleLevel>("simple");

  // Charts state
  const [chartTab, setChartTab] = useState<ChartKey>("table");
  const [chartFrom, setChartFrom] = useState(2);
  const [chartTo, setChartTo] = useState(12);

  // Live Drill state
  const [drill, setDrill] = useState<DrillState | null>(null);
  const [hintShown, setHintShown] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; tone: "ok" | "bad" | "idle" }>({
    text: "",
    tone: "idle",
  });
  const [flashTone, setFlashTone] = useState<"good" | "bad" | null>(null);
  const [clockLeft, setClockLeft] = useState<number>(0);
  const [resultInfo, setResultInfo] = useState<{
    name: string;
    key: string;
    score: number;
    answered: number;
    nq: number;
    secondsLimit: number;
    elapsedSec: number;
  } | null>(null);

  const nextTimeoutRef = useRef<number | null>(null);
  const drillRef = useRef<DrillState | null>(null);
  drillRef.current = drill;

  useEffect(() => {
    const prof = getLocalProfile();
    const uname = prof?.username || "";
    setUsername(uname);
    setProg(loadSpeedProgress(uname));
    recordRecentVisit({
      id: "calculations-practice",
      title: "CALCULATIONS PRACTICE (SPEED MATH)",
      subtitle: "Speed Math",
      href: "/calculations",
      kind: "tool",
      icon: "calculator",
    });
  }, []);

  const clearScheduledNext = useCallback(() => {
    if (nextTimeoutRef.current !== null) {
      window.clearTimeout(nextTimeoutRef.current);
      nextTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => () => clearScheduledNext(), [clearScheduledNext]);

  const openSetup = useCallback(
    (key: string, name?: string) => {
      clearScheduledNext();
      setDrill(null);
      setSetupKey(key);
      setSetupName(name || TOPIC_LABEL[key] || key);
      setCfg(getDefaultConfig(key));
      setDiff("Medium");
      setTarget("Questions");
      setNq(10);
      setUseRange(false);
      setAngleLevel("simple");
      setScreen("setup");
    },
    [clearScheduledNext]
  );

  const finishDrill = useCallback(
    (finalDrill: DrillState) => {
      clearScheduledNext();
      const elapsedSec = Math.max(1, Math.round((Date.now() - finalDrill.startedAt) / 1000));
      setProg((prev) => {
        const next: SpeedMathProgress = {
          best: {
            ...prev.best,
            [finalDrill.key]: Math.max(prev.best[finalDrill.key] || 0, finalDrill.score),
          },
          attempts: {
            ...prev.attempts,
            [finalDrill.key]: (prev.attempts[finalDrill.key] || 0) + 1,
          },
          total: prev.total + finalDrill.index,
          correct: prev.correct + finalDrill.score,
          totalTimeSec: prev.totalTimeSec + elapsedSec,
        };
        saveSpeedProgress(next, username);
        return next;
      });
      playCalcBeep("ok", audioOn);
      setResultInfo({
        name: finalDrill.name,
        key: finalDrill.key,
        score: finalDrill.score,
        answered: finalDrill.index,
        nq: finalDrill.nq,
        secondsLimit: finalDrill.seconds,
        elapsedSec,
      });
      setDrill(null);
      setScreen("result");
    },
    [audioOn, clearScheduledNext, username]
  );

  const buildNextQuestionState = useCallback(
    (prev: DrillState, nextIndex: number, nextScore: number, nextStreak: number): DrillState => {
      const effectiveCfg =
        prev.key === "simplify" ? applyDifficultyToConfig(cfg, prev.diff) : cfg;
      const q = generateSpeedQuestion(prev.key, {
        cfg: effectiveCfg,
        diff: prev.diff,
        useRange: prev.useRange,
        tableType: prev.tableType,
        angleLevel: prev.angleLevel,
      });
      return {
        ...prev,
        index: nextIndex,
        score: nextScore,
        streak: nextStreak,
        cur: q,
        input: "",
        inA: "",
        inB: "",
        activeInput: "A",
        lock: false,
        qLeft: QUESTION_SECONDS,
      };
    },
    [cfg]
  );

  const startDrill = useCallback(
    (opts?: { tableType?: 1 | 2 | 3 | null; keyOverride?: string; nameOverride?: string }) => {
      clearScheduledNext();
      const useKey = opts?.keyOverride || setupKey;
      const useName = opts?.nameOverride || setupName;
      const useCfg = opts?.keyOverride ? getDefaultConfig(opts.keyOverride) : cfg;
      const effCfg = useKey === "simplify" ? applyDifficultyToConfig(useCfg, diff) : useCfg;
      const secLimit = target === "1 min" ? 60 : target === "2 min" ? 120 : 0;
      const tType = opts?.tableType ?? null;
      const firstQ = generateSpeedQuestion(useKey, {
        cfg: effCfg,
        diff,
        useRange,
        tableType: tType,
        angleLevel,
      });
      const initial: DrillState = {
        key: useKey,
        name: useName,
        index: 0,
        score: 0,
        streak: 0,
        cur: firstQ,
        input: "",
        inA: "",
        inB: "",
        activeInput: "A",
        lock: false,
        qLeft: QUESTION_SECONDS,
        startedAt: Date.now(),
        diff,
        target,
        nq,
        seconds: secLimit,
        tableType: tType,
        angleLevel,
        useRange,
      };
      setHintShown(false);
      setFeedback({ text: "", tone: "idle" });
      setFlashTone(null);
      setClockLeft(secLimit);
      setDrill(initial);
      setScreen("drill");
    },
    [angleLevel, cfg, clearScheduledNext, diff, nq, setupKey, setupName, target, useRange]
  );

  const submitAnswer = useCallback(
    (rawVal: string | null, timeout = false) => {
      const curState = drillRef.current;
      if (!curState || curState.lock) return;
      clearScheduledNext();

      let ok = false;
      if (!timeout) {
        if (curState.cur.twoInputs && curState.cur.product) {
          const aNum = Number(curState.inA);
          const bNum = Number(curState.inB);
          ok =
            curState.inA.trim() !== "" &&
            curState.inB.trim() !== "" &&
            aNum > 0 &&
            bNum > 0 &&
            aNum * bNum === curState.cur.product;
        } else {
          ok = String(rawVal ?? "").trim() === String(curState.cur.ans).trim();
        }
      }

      const nextScore = ok ? curState.score + 1 : curState.score;
      const nextStreak = ok ? curState.streak + 1 : 0;
      const nextIdx = curState.index + 1;

      setDrill((prev) =>
        prev ? { ...prev, lock: true, score: nextScore, streak: nextStreak } : prev
      );
      setFlashTone(ok ? "good" : "bad");
      window.setTimeout(() => setFlashTone(null), 500);
      playCalcBeep(ok ? "ok" : "bad", audioOn);

      if (ok) {
        setFeedback({ text: "✓ Correct! +1", tone: "ok" });
      } else {
        setFeedback({
          text: `${timeout ? "⏱ Time up! " : "✗ Incorrect · "}Answer: ${curState.cur.ans}`,
          tone: "bad",
        });
      }

      nextTimeoutRef.current = window.setTimeout(
        () => {
          const latest = drillRef.current;
          if (!latest) return;
          if (latest.seconds > 0 && Date.now() - latest.startedAt >= latest.seconds * 1000) {
            finishDrill({ ...latest, index: nextIdx, score: nextScore, streak: nextStreak });
            return;
          }
          if (latest.seconds === 0 && nextIdx >= latest.nq) {
            finishDrill({ ...latest, index: nextIdx, score: nextScore, streak: nextStreak });
            return;
          }
          setHintShown(false);
          setFeedback({ text: "", tone: "idle" });
          setDrill(buildNextQuestionState(latest, nextIdx, nextScore, nextStreak));
        },
        ok ? 360 : 1050
      );
    },
    [audioOn, buildNextQuestionState, clearScheduledNext, finishDrill]
  );

  const skipCurrent = useCallback(() => {
    const curState = drillRef.current;
    if (!curState || curState.lock) return;
    clearScheduledNext();
    const nextIdx = curState.index + 1;
    setDrill((prev) => (prev ? { ...prev, lock: true, streak: 0 } : prev));
    setFlashTone("bad");
    window.setTimeout(() => setFlashTone(null), 400);
    setFeedback({ text: `⏭ Skipped · Answer: ${curState.cur.ans}`, tone: "bad" });

    nextTimeoutRef.current = window.setTimeout(() => {
      const latest = drillRef.current;
      if (!latest) return;
      if (latest.seconds > 0 && Date.now() - latest.startedAt >= latest.seconds * 1000) {
        finishDrill({ ...latest, index: nextIdx, streak: 0 });
        return;
      }
      if (latest.seconds === 0 && nextIdx >= latest.nq) {
        finishDrill({ ...latest, index: nextIdx, streak: 0 });
        return;
      }
      setHintShown(false);
      setFeedback({ text: "", tone: "idle" });
      setDrill(buildNextQuestionState(latest, nextIdx, latest.score, 0));
    }, 850);
  }, [buildNextQuestionState, clearScheduledNext, finishDrill]);

  // 100ms ticker for 20s per-question bar + sprint countdown
  useEffect(() => {
    if (screen !== "drill" || !drill || drill.lock) return;
    const id = window.setInterval(() => {
      const curState = drillRef.current;
      if (!curState || curState.lock) return;
      if (curState.seconds > 0) {
        const rem = Math.max(0, Math.ceil(curState.seconds - (Date.now() - curState.startedAt) / 1000));
        setClockLeft(rem);
        if (rem <= 0) {
          finishDrill(curState);
          return;
        }
      }
      if (curState.qLeft <= 0.1) {
        submitAnswer(null, true);
      } else {
        setDrill((prev) =>
          prev && !prev.lock ? { ...prev, qLeft: Math.max(0, Number((prev.qLeft - 0.1).toFixed(1))) } : prev
        );
      }
    }, 100);
    return () => window.clearInterval(id);
  }, [drill?.index, drill?.lock, finishDrill, screen, submitAnswer]);

  const handlePadPress = useCallback(
    (token: string) => {
      const curState = drillRef.current;
      if (!curState || curState.lock) return;

      if (curState.cur.twoInputs && curState.cur.product) {
        const nextA = curState.activeInput === "A" ? `${curState.inA}${token}` : curState.inA;
        const nextB = curState.activeInput === "B" ? `${curState.inB}${token}` : curState.inB;
        setDrill((prev) =>
          prev ? { ...prev, inA: nextA, inB: nextB } : prev
        );
        if (nextA !== "" && nextB !== "" && Number(nextA) > 0 && Number(nextB) > 0 && Number(nextA) * Number(nextB) === curState.cur.product) {
          const updated = { ...curState, inA: nextA, inB: nextB };
          drillRef.current = updated;
          submitAnswer(null, false);
        }
        return;
      }

      const nextInput = `${curState.input}${token}`;
      setDrill((prev) => (prev ? { ...prev, input: nextInput } : prev));
      if (curState.cur.type === "num" && nextInput === curState.cur.ans) {
        submitAnswer(nextInput, false);
      }
    },
    [submitAnswer]
  );

  const handlePadDelete = useCallback(() => {
    const curState = drillRef.current;
    if (!curState || curState.lock) return;
    if (curState.cur.twoInputs) {
      setDrill((prev) => {
        if (!prev) return prev;
        return prev.activeInput === "A"
          ? { ...prev, inA: prev.inA.slice(0, -1) }
          : { ...prev, inB: prev.inB.slice(0, -1) };
      });
      return;
    }
    setDrill((prev) => (prev ? { ...prev, input: prev.input.slice(0, -1) } : prev));
  }, []);

  // Desktop keyboard input during drill
  useEffect(() => {
    if (screen !== "drill" || !drill || drill.cur.type === "mcq") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement && e.target.classList.contains("calc-dual-input")) {
        if (e.key === "Enter") {
          e.preventDefault();
          submitAnswer(drillRef.current?.input || "", false);
        }
        return;
      }
      if (/^[0-9/\-.]$/.test(e.key)) {
        e.preventDefault();
        handlePadPress(e.key);
      } else if (e.key === "Backspace") {
        e.preventDefault();
        handlePadDelete();
      } else if (e.key === "Enter") {
        e.preventDefault();
        submitAnswer(drillRef.current?.input || "", false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drill, handlePadDelete, handlePadPress, screen, submitAnswer]);

  const filteredSections = useMemo(() => {
    const q = topicQuery.trim().toLowerCase();
    if (!q) return SPEED_SECTIONS;
    return SPEED_SECTIONS.map((sec) => ({
      ...sec,
      items: sec.items.filter(
        (it) =>
          it.label.toLowerCase().includes(q) ||
          it.subtitle.toLowerCase().includes(q) ||
          sec.name.toLowerCase().includes(q)
      ),
    })).filter((sec) => sec.items.length > 0);
  }, [topicQuery]);

  const previewText = useMemo(() => {
    const effCfg = setupKey === "simplify" ? applyDifficultyToConfig(cfg, diff) : cfg;
    return previewQuestionText(setupKey, { cfg: effCfg, diff, useRange, angleLevel });
  }, [angleLevel, cfg, diff, setupKey, useRange]);

  const liveFields = useMemo(() => {
    const list = CFG_FIELDS[setupKey] || [];
    if (setupKey === "addition" || setupKey === "subtraction") {
      return list.filter((f) => (useRange ? f.key !== "digits" : f.key === "digits"));
    }
    return list;
  }, [setupKey, useRange]);

  const accuracyPct = prog.total > 0 ? Math.round((prog.correct / prog.total) * 100) : 0;
  const avgSecPerQ = prog.total > 0 && prog.totalTimeSec > 0 ? (prog.totalTimeSec / prog.total).toFixed(1) : "—";
  const practicedKeys = Object.keys(prog.best);
  const bestOverall = practicedKeys.length ? Math.max(...practicedKeys.map((k) => prog.best[k] || 0)) : 0;

  return (
    <div className="sp-container calc-page">
      {/* Header Bar */}
      <div className="calc-topbar">
        <div className="calc-topbar-left">
          <Link href="/" className="sp-btn calc-back-btn">
            <ArrowLeft size={15} /> Home
          </Link>
          <div className="calc-brand">
            <span className="calc-brand-ico" aria-hidden="true">
              <Calculator size={19} />
            </span>
            <div>
              <h1>Calculations Practice</h1>
              <p>25 Speed Math Drills · Tables, Roots, Trig, BODMAS &amp; Shortcuts</p>
            </div>
          </div>
        </div>

        <div className="calc-topbar-actions">
          <button
            type="button"
            className="sp-btn"
            style={{ padding: "8px 12px", fontSize: 12.5 }}
            onClick={() => setAudioOn((v) => !v)}
            title={audioOn ? "Sound On" : "Sound Off"}
          >
            {audioOn ? <Volume2 size={15} /> : <VolumeX size={15} />}
            <span>{audioOn ? "Sound On" : "Muted"}</span>
          </button>
          <button
            type="button"
            className="sp-btn sp-btn-primary"
            style={{ padding: "8px 12px", fontSize: 12.5 }}
            onClick={() => setSheetOpen(true)}
          >
            <BookOpen size={15} /> Formulas &amp; Cheat Sheet
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      {screen === "tabs" && (
        <div className="calc-tabs" role="tablist">
          {(
            [
              ["practise", "Practise", Sparkles],
              ["quiz", "Mixed Sprint", Zap],
              ["charts", "Reference Charts", Table2],
              ["progress", "Progress & Stats", BarChart3],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={mainTab === id}
              className={`calc-tab ${mainTab === id ? "is-on" : ""}`}
              onClick={() => setMainTab(id)}
            >
              <Icon size={15} />
              <span>{label}</span>
            </button>
          ))}
        </div>
      )}

      {/* TAB 1: PRACTISE */}
      {screen === "tabs" && mainTab === "practise" && (
        <div>
          <div className="calc-search-row">
            <div className="mmh-search" style={{ flex: 1 }}>
              <Search size={16} />
              <input
                type="text"
                placeholder="Search calculation topics (e.g. square root, tables, BODMAS, trig)..."
                value={topicQuery}
                onChange={(e) => setTopicQuery(e.target.value)}
              />
              {topicQuery && (
                <button
                  type="button"
                  className="sp-btn"
                  style={{ padding: "4px 8px", border: 0 }}
                  onClick={() => setTopicQuery("")}
                  aria-label="Clear search"
                >
                  <X size={14} />
                </button>
              )}
            </div>
            <button
              type="button"
              className="sp-btn sp-btn-primary"
              onClick={() => startDrill({ keyOverride: "recallmix", nameOverride: "Quick Recall Workout" })}
            >
              <Zap size={15} /> Quick Sprint
            </button>
          </div>

          {filteredSections.map((sec) => (
            <section key={sec.id} className="calc-sec">
              <div className="calc-sec-hdr">
                <span className="calc-sec-bar" />
                <span>{sec.name}</span>
                <small>{sec.items.length} topics</small>
              </div>
              <div className="calc-topic-grid">
                {sec.items.map((item) => {
                  const best = prog.best[item.key] || 0;
                  const att = prog.attempts[item.key] || 0;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      className="calc-topic-card"
                      onClick={() => openSetup(item.key, item.label)}
                    >
                      <span className={`calc-topic-sym tone-${item.tone}`}>{item.symbol}</span>
                      <span className="calc-topic-meta">
                        <b>{item.label}</b>
                        <small>{item.subtitle}</small>
                        {att > 0 && (
                          <em>
                            Best {best} · {att} {att === 1 ? "run" : "runs"}
                          </em>
                        )}
                      </span>
                      <ChevronRight size={17} className="calc-chev" />
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* TAB 2: MIXED SPRINT */}
      {screen === "tabs" && mainTab === "quiz" && (
        <div className="sp-card calc-sprint-hero">
          <div className="calc-sprint-ico">
            <Zap size={28} />
          </div>
          <h2>Mixed Speed Sprint</h2>
          <p>
            10 randomized questions with 20 seconds per question. Build rapid mental recall for SSC CGL, CHSL &amp; RRB CBT exams.
          </p>
          <div className="calc-sprint-btns">
            <button
              type="button"
              className="sp-btn sp-btn-primary"
              onClick={() => openSetup("recallmix", "Quick Recall Mixed Quiz")}
            >
              <Play size={15} /> Recall Mix (Squares, Roots, Trig, %)
            </button>
            <button
              type="button"
              className="sp-btn"
              onClick={() => openSetup("basicmix", "Arithmetic Basics Sprint")}
            >
              Basics Sprint (+, −, ×, ÷)
            </button>
            <button
              type="button"
              className="sp-btn"
              onClick={() => openSetup("miscmix", "Miscellaneous Speed Mix")}
            >
              Misc Mix (BODMAS, Series, HCF)
            </button>
          </div>
        </div>
      )}

      {/* TAB 3: CHARTS */}
      {screen === "tabs" && mainTab === "charts" && (
        <div className="sp-card">
          <div className="att-chips-row" style={{ marginBottom: 14 }}>
            {(
              [
                ["table", "Tables"],
                ["square", "Squares"],
                ["squareroot", "Square Roots"],
                ["cube", "Cubes"],
                ["cuberoot", "Cube Roots"],
                ["percentage", "Fraction ↔ %"],
                ["trig", "Trigonometry"],
                ["alpha", "Alphabets A–Z"],
                ["pyth", "Triples"],
              ] as Array<[ChartKey, string]>
            ).map(([ck, label]) => (
              <button
                key={ck}
                type="button"
                className={`att-chip ${chartTab === ck ? "is-on" : ""}`}
                onClick={() => setChartTab(ck)}
              >
                <span>{label}</span>
              </button>
            ))}
          </div>

          {chartTab === "table" && (
            <div>
              <div className="calc-cfg-strip" style={{ marginBottom: 14 }}>
                <label>
                  Tables from
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={chartFrom}
                    onChange={(e) => setChartFrom(Math.max(1, Math.min(50, Number(e.target.value) || 2)))}
                  />
                </label>
                <label>
                  to
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={chartTo}
                    onChange={(e) => setChartTo(Math.max(chartFrom, Math.min(50, Number(e.target.value) || chartFrom)))}
                  />
                </label>
              </div>
              <div className="calc-table-cols">
                {Array.from(
                  { length: Math.min(20, Math.max(1, chartTo - chartFrom + 1)) },
                  (_, idx) => chartFrom + idx
                ).map((num) => (
                  <div key={num} className="calc-table-col">
                    <div className="calc-table-col-h">Table of {num}</div>
                    {Array.from({ length: 10 }, (_, j) => (
                      <div key={j} className={`calc-chart-cell ${j % 2 ? "alt" : ""}`}>
                        {num} × {j + 1} = <b>{num * (j + 1)}</b>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          )}

          {chartTab === "percentage" && (
            <div className="calc-grid-cells">
              {PCT_TABLE.map(([fr, pct], i) => (
                <div key={fr} className={`calc-chart-cell ${i % 2 ? "alt" : ""}`}>
                  <b>{fr}</b> = {pct}
                </div>
              ))}
            </div>
          )}

          {chartTab === "trig" && (
            <div style={{ overflowX: "auto" }}>
              <table className="ws-table">
                <thead>
                  <tr>
                    <th>Angle</th>
                    <th>sin θ</th>
                    <th>cos θ</th>
                    <th>tan θ</th>
                  </tr>
                </thead>
                <tbody>
                  {TRIG_VALUES_TABLE.map((row) => (
                    <tr key={row.deg}>
                      <td><strong>{row.deg}°</strong></td>
                      <td>{row.sin}</td>
                      <td>{row.cos}</td>
                      <td>{row.tan}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {(chartTab === "square" ||
            chartTab === "squareroot" ||
            chartTab === "cube" ||
            chartTab === "cuberoot" ||
            chartTab === "alpha" ||
            chartTab === "pyth") && (
            <div className="calc-grid-cells">
              {buildReferenceRows(chartTab, { from: 2, to: 30 }).map((line, i) => (
                <div key={line} className={`calc-chart-cell ${i % 2 ? "alt" : ""}`}>
                  {line}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: PROGRESS & ANALYTICS */}
      {screen === "tabs" && mainTab === "progress" && (
        <div>
          <div className="calc-kpis">
            <div className="sp-card calc-kpi">
              <b>{prog.total}</b>
              <span>Questions Solved</span>
            </div>
            <div className="sp-card calc-kpi">
              <b style={{ color: "var(--emerald)" }}>{accuracyPct}%</b>
              <span>Accuracy Rate</span>
            </div>
            <div className="sp-card calc-kpi">
              <b>{avgSecPerQ === "—" ? "—" : `${avgSecPerQ}s`}</b>
              <span>Avg Speed / Question</span>
            </div>
            <div className="sp-card calc-kpi">
              <b style={{ color: "var(--amber)" }}>{bestOverall}</b>
              <span>Highest Topic Score</span>
            </div>
          </div>

          <div className="sp-card" style={{ marginTop: 14 }}>
            <div className="calc-sec-hdr" style={{ marginTop: 0, justifyContent: "space-between" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span className="calc-sec-bar" />
                <span>Topic Mastery Tracker</span>
              </div>
              <button
                type="button"
                className="sp-btn"
                style={{ padding: "6px 11px", fontSize: 12, color: "var(--rose)" }}
                onClick={() => setResetConfirmOpen(true)}
              >
                <Trash2 size={13} /> Reset Stats
              </button>
            </div>
            <div className="calc-prog-list">
              {ALL_SPEED_TOPICS.map((t) => {
                const best = prog.best[t.key] || 0;
                const att = prog.attempts[t.key] || 0;
                const pct = Math.min(100, best * 10);
                return (
                  <button
                    key={t.key}
                    type="button"
                    className="calc-prog-row"
                    onClick={() => openSetup(t.key, t.label)}
                  >
                    <span className={`calc-topic-sym tone-${t.tone}`} style={{ width: 34, height: 34, fontSize: 16 }}>
                      {t.symbol}
                    </span>
                    <span className="calc-prog-nm">
                      <b>{t.label}</b>
                      <small>{att} {att === 1 ? "session" : "sessions"}</small>
                    </span>
                    <span className="calc-prog-bar">
                      <i style={{ width: `${pct}%` }} />
                    </span>
                    <span className="calc-prog-pc">{best ? `${best}` : "—"}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* SETUP VIEW */}
      {screen === "setup" && (
        <div className="sp-card calc-setup">
          <div className="calc-setup-head">
            <div>
              <h2>{setupName}</h2>
              <p>Customize target, range, and difficulty before starting your speed drill.</p>
            </div>
            <button
              type="button"
              className="sp-btn"
              onClick={() => {
                setScreen("tabs");
                setMainTab("practise");
              }}
            >
              <ArrowLeft size={14} /> Topics
            </button>
          </div>

          <div className="calc-cfg-strip">
            <span className="calc-cfg-lbl">Practice Target:</span>
            {(["Questions", "1 min", "2 min"] as SpeedTargetMode[]).map((tMode) => (
              <button
                key={tMode}
                type="button"
                className={`att-chip ${target === tMode ? "is-on" : ""}`}
                onClick={() => setTarget(tMode)}
              >
                <span>{tMode}</span>
              </button>
            ))}
            {target === "Questions" && (
              <label className="calc-slider-lbl">
                <span>Questions: <b>{nq}</b></span>
                <input
                  type="range"
                  min={5}
                  max={30}
                  step={5}
                  value={nq}
                  onChange={(e) => setNq(Number(e.target.value) || 10)}
                />
              </label>
            )}
          </div>

          {(setupKey === "addition" || setupKey === "subtraction") && (
            <div className="calc-cfg-strip">
              <span className="calc-cfg-lbl">Input Style:</span>
              <button
                type="button"
                className={`att-chip ${!useRange ? "is-on" : ""}`}
                onClick={() => setUseRange(false)}
              >
                <span>By Digits</span>
              </button>
              <button
                type="button"
                className={`att-chip ${useRange ? "is-on" : ""}`}
                onClick={() => setUseRange(true)}
              >
                <span>Custom Number Range</span>
              </button>
            </div>
          )}

          {liveFields.length > 0 && (
            <div className="calc-cfg-strip">
              {liveFields.map((field) => (
                <label key={field.key}>
                  {field.label}
                  <input
                    type="number"
                    min={field.min ?? 1}
                    max={field.max ?? 99999}
                    value={cfg[field.key] ?? field.defaultValue}
                    onChange={(e) =>
                      setCfg((prev) => ({
                        ...prev,
                        [field.key]: Math.max(field.min ?? 1, parseInt(e.target.value, 10) || field.min || 1),
                      }))
                    }
                  />
                </label>
              ))}
            </div>
          )}

          {(setupKey === "simplify" || setupKey === "division" || setupKey === "series" || setupKey === "quadratic" || setupKey === "hcf") && (
            <div className="calc-cfg-strip">
              <span className="calc-cfg-lbl">Difficulty:</span>
              {(["Easy", "Medium", "Hard"] as SpeedDifficulty[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`att-chip ${diff === d ? "is-on" : ""}`}
                  onClick={() => setDiff(d)}
                >
                  <span>{d}</span>
                </button>
              ))}
            </div>
          )}

          {setupKey === "trig" && (
            <div className="calc-angle-grid">
              {(
                [
                  ["simple", "Simple Angles", "Base SSC angles: 0°, 30°, 45°, 60°, 90°"],
                  ["standard", "Standard Angles", "Quadrants 1–4 coverage up to 360°"],
                  ["bigger", "Bigger Angles", "Coterminal angles beyond 360° (390°–750°)"],
                ] as Array<[TrigAngleLevel, string, string]>
              ).map(([lvl, title, desc]) => (
                <button
                  key={lvl}
                  type="button"
                  className={`calc-angle-opt ${angleLevel === lvl ? "is-on" : ""}`}
                  onClick={() => setAngleLevel(lvl)}
                >
                  <span className={`calc-radio ${angleLevel === lvl ? "on" : ""}`} />
                  <span>
                    <b>{title}</b>
                    <small>{desc}</small>
                  </span>
                </button>
              ))}
            </div>
          )}

          {setupKey === "table" || setupKey === "multiplication" ? (
            <div className="calc-action-grid">
              <button
                type="button"
                className="calc-action-tile tone-blue"
                onClick={() => startDrill({ tableType: 1 })}
              >
                <div className="inner">
                  {cfg.from1 ?? 2} × {cfg.to1 ?? 1} = ?
                </div>
                <span>Type 1 · Direct Product</span>
              </button>
              <button
                type="button"
                className="calc-action-tile tone-emerald"
                onClick={() => startDrill({ tableType: 2 })}
              >
                <div className="inner">
                  {cfg.from1 ?? 2} × ? = {(cfg.from1 ?? 2) * (cfg.to1 ?? 1)}
                </div>
                <span>Type 2 · Missing Multiplier</span>
              </button>
              <button
                type="button"
                className="calc-action-tile tone-violet"
                onClick={() => startDrill({ tableType: 3 })}
              >
                <div className="inner">
                  ? × ? = {(cfg.from1 ?? 2) * (cfg.to1 ?? 1)}
                </div>
                <span>Type 3 · Dual Factors</span>
              </button>
            </div>
          ) : (
            <div className="calc-preview-card">
              <small>Sample Question Preview</small>
              <div className="calc-preview-q">{previewText}</div>
              <button
                type="button"
                className="sp-btn sp-btn-primary"
                style={{ minWidth: 210 }}
                onClick={() => startDrill()}
              >
                <Play size={16} /> Start Practice
              </button>
            </div>
          )}

          {CHART_KEYS.has(setupKey) && (
            <div className="calc-setup-foot">
              <button
                type="button"
                className="sp-btn"
                onClick={() => {
                  setChartTab(setupKey === "multiplication" ? "table" : (setupKey as ChartKey));
                  setMainTab("charts");
                  setScreen("tabs");
                }}
              >
                <Table2 size={15} /> View {setupName} Reference Chart
              </button>
            </div>
          )}
        </div>
      )}

      {/* DRILL VIEW */}
      {screen === "drill" && drill && (
        <div className="sp-card calc-drill">
          <div className="calc-drill-top">
            <button
              type="button"
              className="sp-btn"
              style={{ padding: "7px 11px", fontSize: 12.5 }}
              onClick={() => {
                clearScheduledNext();
                setDrill(null);
                setScreen("setup");
              }}
            >
              <ArrowLeft size={14} /> Exit
            </button>
            <button
              type="button"
              className={`sp-btn ${hintShown ? "sp-btn-primary" : ""}`}
              style={{ padding: "7px 11px", fontSize: 12.5 }}
              onClick={() => setHintShown((h) => !h)}
            >
              <Lightbulb size={14} /> {hintShown ? "Hide Hint" : "Hint"}
            </button>
            <div className="calc-hint-box">
              {hintShown ? drill.cur.hint : "Tap Hint for shortcut step"}
            </div>
          </div>

          <div className="calc-drill-stats">
            <div className="calc-stat">
              <b>{drill.seconds > 0 ? `${clockLeft}s` : `${drill.index + 1}/${drill.nq}`}</b>
              <span>{drill.seconds > 0 ? "Time Left" : "Question"}</span>
            </div>
            <div className="calc-stat">
              <b style={{ color: "var(--emerald)" }}>{drill.score}</b>
              <span>Score</span>
            </div>
            <div className="calc-stat">
              <b style={{ color: "var(--amber)" }}>
                <Flame size={14} style={{ verticalAlign: "-2px", marginRight: 2 }} />
                {drill.streak}
              </b>
              <span>Streak</span>
            </div>
          </div>

          <div className={`calc-qbox ${flashTone === "good" ? "is-good" : flashTone === "bad" ? "is-bad" : ""}`}>
            <div className="calc-q-meta">{drill.name}</div>
            <div className="calc-q-expr">
              {drill.cur.mixedParts ? (
                <>
                  <span>{drill.cur.mixedParts.prefix}</span>
                  <span>{drill.cur.mixedParts.frac1.whole}</span>
                  <span className="calc-frac">
                    <span>{drill.cur.mixedParts.frac1.num}</span>
                    <span>{drill.cur.mixedParts.frac1.den}</span>
                  </span>
                  <span>{drill.cur.mixedParts.frac1.suffix}</span>
                  <span>{drill.cur.mixedParts.frac2.whole}</span>
                  <span className="calc-frac">
                    <span>{drill.cur.mixedParts.frac2.num}</span>
                    <span>{drill.cur.mixedParts.frac2.den}</span>
                  </span>
                  <span>{drill.cur.mixedParts.frac2.suffix}</span>
                  <span>{drill.cur.mixedParts.total}</span>
                </>
              ) : (
                drill.cur.q
              )}
            </div>

            {drill.cur.twoInputs ? (
              <div className="calc-dual-wrap">
                <input
                  className={`calc-dual-input ${drill.activeInput === "A" ? "is-active" : ""}`}
                  value={drill.inA}
                  inputMode="numeric"
                  readOnly
                  onClick={() => setDrill((prev) => (prev ? { ...prev, activeInput: "A" } : prev))}
                  placeholder="?"
                />
                <span style={{ fontWeight: 900, fontSize: 22 }}>×</span>
                <input
                  className={`calc-dual-input ${drill.activeInput === "B" ? "is-active" : ""}`}
                  value={drill.inB}
                  inputMode="numeric"
                  readOnly
                  onClick={() => setDrill((prev) => (prev ? { ...prev, activeInput: "B" } : prev))}
                  placeholder="?"
                />
              </div>
            ) : (
              <div className="calc-ans-box">{drill.input || "?"}</div>
            )}

            <div className="calc-timer-bar">
              <i style={{ width: `${Math.max(0, Math.min(100, (drill.qLeft / QUESTION_SECONDS) * 100))}%` }} />
            </div>
          </div>

          <div className={`calc-feedback ${feedback.tone}`}>
            {feedback.text}
          </div>

          {drill.cur.type === "mcq" && drill.cur.choices ? (
            <div>
              <div className="calc-mcq-bar">
                <button type="button" className="sp-btn" onClick={skipCurrent}>
                  Skip
                </button>
                <label className="calc-auto-lbl">
                  <input
                    type="checkbox"
                    checked={autoSubmitMcq}
                    onChange={(e) => setAutoSubmitMcq(e.target.checked)}
                  />
                  Auto Submit
                </label>
                <button
                  type="button"
                  className="sp-btn sp-btn-emerald"
                  onClick={() => submitAnswer(drill.input, false)}
                >
                  <Check size={15} /> Submit
                </button>
              </div>
              <div className="calc-opts-grid">
                {drill.cur.choices.map((choice, idx) => {
                  const active = drill.input === choice;
                  return (
                    <button
                      key={`${choice}-${idx}`}
                      type="button"
                      className={`calc-opt-btn ${active ? "is-selected" : ""}`}
                      onClick={() => {
                        setDrill((prev) => (prev ? { ...prev, input: choice } : prev));
                        if (autoSubmitMcq) submitAnswer(choice, false);
                      }}
                    >
                      <span className="calc-opt-tag">{"ABCD"[idx]}</span>
                      <span>{choice}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="calc-keypad-wrap">
              <div className="calc-keypad-grid">
                {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
                  <button
                    key={d}
                    type="button"
                    className="calc-key"
                    onClick={() => handlePadPress(d)}
                  >
                    {d}
                  </button>
                ))}
                {drill.cur.fraction ? (
                  <button type="button" className="calc-key alt" onClick={() => handlePadPress("/")}>
                    /
                  </button>
                ) : drill.cur.trigPad ? (
                  <button type="button" className="calc-key alt" onClick={() => handlePadPress("√")}>
                    √
                  </button>
                ) : (
                  <button type="button" className="calc-key alt" onClick={() => handlePadPress("-")}>
                    −
                  </button>
                )}
                <button type="button" className="calc-key" onClick={() => handlePadPress("0")}>
                  0
                </button>
                <button type="button" className="calc-key del" onClick={handlePadDelete} aria-label="Backspace">
                  <Delete size={19} />
                </button>
              </div>
              <div className="calc-keypad-actions">
                <button type="button" className="sp-btn" onClick={skipCurrent}>
                  Skip
                </button>
                <button
                  type="button"
                  className="sp-btn sp-btn-emerald"
                  style={{ flex: 2 }}
                  onClick={() => submitAnswer(drill.input, false)}
                >
                  <Check size={16} /> Check Answer
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* RESULT SUMMARY */}
      {screen === "result" && resultInfo && (
        <div className="sp-card calc-result">
          <div className="calc-result-ico">
            <Trophy size={32} />
          </div>
          <h2>{resultInfo.name} Complete</h2>
          <div className="calc-result-big">
            {resultInfo.score}
            {resultInfo.secondsLimit === 0 && <span>/{resultInfo.nq}</span>}
          </div>
          <div className="calc-stars">
            {resultInfo.score >= 9 ? "★★★" : resultInfo.score >= 6 ? "★★☆" : resultInfo.score >= 3 ? "★☆☆" : "☆☆☆"}
          </div>
          <p>
            {resultInfo.answered > 0
              ? `${Math.round((resultInfo.score / resultInfo.answered) * 100)}% accuracy`
              : "0% accuracy"}{" "}
            · {resultInfo.elapsedSec}s total ({resultInfo.answered} solved)
          </p>
          <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap", marginTop: 14 }}>
            <button type="button" className="sp-btn sp-btn-primary" onClick={() => startDrill()}>
              <RotateCcw size={15} /> Try Again
            </button>
            <button type="button" className="sp-btn" onClick={() => openSetup(resultInfo.key, resultInfo.name)}>
              Configure Topic
            </button>
            <button
              type="button"
              className="sp-btn"
              onClick={() => {
                setScreen("tabs");
                setMainTab("practise");
              }}
            >
              All Topics
            </button>
          </div>
        </div>
      )}

      {/* CHEAT SHEET MODAL (replaces dev reference screenshots modal) */}
      {sheetOpen && (
        <div
          className="sp-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSheetOpen(false);
          }}
        >
          <div className="sp-modal-card" style={{ maxWidth: 640 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <HelpCircle size={18} color="var(--primary)" />
                <h3 style={{ margin: 0, fontSize: 16 }}>SSC &amp; Railway Calculation Cheat Sheet</h3>
              </div>
              <button type="button" className="sp-btn" style={{ padding: "5px 9px" }} onClick={() => setSheetOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <div style={{ display: "grid", gap: 12, fontSize: 13 }}>
              <div className="calc-sheet-box">
                <b>Key Fraction ↔ % Equivalents</b>
                <div className="calc-grid-cells" style={{ marginTop: 8 }}>
                  {PCT_TABLE.slice(0, 12).map(([fr, pct], i) => (
                    <div key={fr} className={`calc-chart-cell ${i % 2 ? "alt" : ""}`}>
                      {fr} = {pct}
                    </div>
                  ))}
                </div>
              </div>
              <div className="calc-sheet-box">
                <b>EJOTY &amp; Reverse Alphabet Rule</b>
                <p style={{ margin: "6px 0 0", color: "var(--muted)" }}>
                  E = 5 · J = 10 · O = 15 · T = 20 · Y = 25 · Opposite letter position = <code>27 − position</code>.
                </p>
              </div>
              <div className="calc-sheet-box">
                <b>Pythagorean Triples for Fast Mensuration &amp; Trig</b>
                <div className="calc-grid-cells" style={{ marginTop: 8 }}>
                  {PYTH_TRIPLES.slice(0, 8).map((t, i) => (
                    <div key={t.join("-")} className={`calc-chart-cell ${i % 2 ? "alt" : ""}`}>
                      ({t[0]}, {t[1]}, {t[2]})
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* IN-APP RESET PROGRESS CONFIRMATION MODAL (never native confirm()) */}
      {resetConfirmOpen && (
        <div
          className="sp-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setResetConfirmOpen(false);
          }}
        >
          <div className="sp-modal-card" style={{ maxWidth: 420 }}>
            <h3 style={{ margin: "0 0 8px", fontSize: 16 }}>Reset Calculations Progress?</h3>
            <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--muted)" }}>
              This will clear your saved best scores, session counts, accuracy, and speed stats on this browser.
            </p>
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button type="button" className="sp-btn" onClick={() => setResetConfirmOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="sp-btn"
                style={{ background: "var(--rose)", borderColor: "var(--rose)", color: "#fff" }}
                onClick={() => {
                  const empty: SpeedMathProgress = { best: {}, attempts: {}, total: 0, correct: 0, totalTimeSec: 0 };
                  setProg(empty);
                  saveSpeedProgress(empty, username);
                  setResetConfirmOpen(false);
                }}
              >
                Reset All Stats
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
