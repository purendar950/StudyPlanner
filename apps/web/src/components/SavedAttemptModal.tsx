"use client";

import { useMemo, useState } from "react";
import { Layers, Play, Shuffle, X } from "lucide-react";
import type { AssembledQuiz, QuizQuestion, TestInterfaceMode, TestRunMode } from "@/lib/types";

export interface SavedFlatItem {
  quid: string;
  subject: string;
  topic: string;
  q: QuizQuestion;
}

export function SavedAttemptModal({
  open,
  onClose,
  allItems,
  initialSubject,
  initialTopic,
  onStartQuiz,
}: {
  open: boolean;
  onClose: () => void;
  allItems: SavedFlatItem[];
  initialSubject: string | null;
  initialTopic: string | null;
  onStartQuiz: (runMode: TestRunMode, iface: TestInterfaceMode) => void;
}) {
  const [scope, setScope] = useState<"library" | "subject" | "topics">(
    initialTopic ? "topics" : initialSubject ? "subject" : "library"
  );
  const [selectedSubs, setSelectedSubs] = useState<Set<string>>(
    () => new Set(initialSubject ? [initialSubject] : [])
  );
  const [selectedTopics, setSelectedTopics] = useState<Set<string>>(
    () => new Set(initialSubject && initialTopic ? [`${initialSubject}|||${initialTopic}`] : [])
  );
  const [rangeMode, setRangeMode] = useState<"all" | "custom">("all");
  const [rangeFrom, setRangeFrom] = useState(1);
  const [rangeTo, setRangeTo] = useState(25);
  const [order, setOrder] = useState<"topic" | "random">("topic");
  const [runMode, setRunMode] = useState<TestRunMode>("practice");
  const [iface, setIface] = useState<TestInterfaceMode>("ediquity");
  const [mins, setMins] = useState(15);

  const subjectList = useMemo(() => {
    const map = new Map<string, number>();
    allItems.forEach((it) => map.set(it.subject, (map.get(it.subject) || 0) + 1));
    return Array.from(map.entries());
  }, [allItems]);

  const topicList = useMemo(() => {
    const map = new Map<string, { subject: string; topic: string; n: number }>();
    allItems.forEach((it) => {
      const k = `${it.subject}|||${it.topic}`;
      const cur = map.get(k) || { subject: it.subject, topic: it.topic, n: 0 };
      cur.n += 1;
      map.set(k, cur);
    });
    return Array.from(map.entries());
  }, [allItems]);

  const pool = useMemo(() => {
    if (scope === "library") return allItems;
    if (scope === "subject") {
      if (!selectedSubs.size) return allItems;
      return allItems.filter((it) => selectedSubs.has(it.subject));
    }
    if (!selectedTopics.size) return allItems;
    return allItems.filter((it) => selectedTopics.has(`${it.subject}|||${it.topic}`));
  }, [allItems, scope, selectedSubs, selectedTopics]);

  const sliced = useMemo(() => {
    let base = pool;
    if (rangeMode === "custom" && base.length > 0) {
      const lo = Math.max(1, Math.min(rangeFrom, base.length));
      const hi = Math.max(lo, Math.min(rangeTo, base.length));
      base = base.slice(lo - 1, hi);
    }
    if (order === "random") {
      const copy = base.slice();
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    }
    return base;
  }, [pool, rangeMode, rangeFrom, rangeTo, order]);

  if (!open) return null;

  const chunks = Math.ceil(pool.length / 25);

  const startTest = () => {
    if (!sliced.length) return;
    const sections: Record<string, QuizQuestion[]> = {};
    sliced.forEach((item, idx) => {
      const secName = order === "topic" ? item.subject || "Saved" : "Saved Mixed";
      if (!sections[secName]) sections[secName] = [];
      sections[secName].push({
        ...item.q,
        id: `sq_${idx + 1}`,
        quid: item.quid,
        subject: item.subject,
        topic: item.topic,
        correct_score: Number(item.q.correct_score ?? 2),
        negative_score: Number(item.q.negative_score ?? 0.5),
      });
    });

    const secOrder = Object.keys(sections);
    const customQuiz: AssembledQuiz = {
      meta: {
        id: "saved-custom",
        title:
          scope === "library"
            ? "Saved Questions Mock"
            : initialTopic
              ? `Saved · ${initialTopic}`
              : "Saved Topics Custom Mock",
        attemptsKey: "saved",
        type: "free",
        duration_seconds: Math.max(1, mins) * 60,
        section_order: secOrder,
        qualifying_sections: [],
        optional_subject: "",
      },
      sections,
    };

    try {
      sessionStorage.setItem("sp_saved_custom_quiz", JSON.stringify(customQuiz));
    } catch {}
    onStartQuiz(runMode, iface);
  };

  return (
    <div className="ai-pop-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ai-set-card" style={{ maxWidth: 520 }}>
        <div className="ai-pop-head">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span className="ai-pop-logo"><Play size={15} /></span>
            <div>
              <div className="ai-pop-title">Attempt Saved Questions as Test</div>
              <div className="ai-pop-sub">{sliced.length} questions selected · runs in full CBT/Practice Engine</div>
            </div>
          </div>
          <button type="button" className="ai-pop-iconbtn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="ai-set-body">
          <div className="ai-set-field">
            <label>Scope</label>
            <div className="ai-set-presets">
              <button type="button" className={`ai-pop-pill ${scope === "library" ? "is-accent" : ""}`} onClick={() => setScope("library")}>
                Whole Library ({allItems.length})
              </button>
              <button type="button" className={`ai-pop-pill ${scope === "subject" ? "is-accent" : ""}`} onClick={() => setScope("subject")}>
                By Subjects
              </button>
              <button type="button" className={`ai-pop-pill ${scope === "topics" ? "is-accent" : ""}`} onClick={() => setScope("topics")}>
                Pick Topics
              </button>
            </div>
          </div>

          {scope === "subject" && (
            <div className="ai-set-presets">
              {subjectList.map(([sub, n]) => {
                const on = selectedSubs.has(sub);
                return (
                  <button
                    key={sub}
                    type="button"
                    className={`ai-pop-pill ${on ? "is-accent" : ""}`}
                    onClick={() => {
                      const next = new Set(selectedSubs);
                      if (on) next.delete(sub); else next.add(sub);
                      setSelectedSubs(next);
                    }}
                  >
                    {sub} ({n})
                  </button>
                );
              })}
            </div>
          )}

          {scope === "topics" && (
            <div className="ai-set-presets" style={{ maxHeight: 130, overflowY: "auto" }}>
              {topicList.map(([k, info]) => {
                const on = selectedTopics.has(k);
                return (
                  <button
                    key={k}
                    type="button"
                    className={`ai-pop-pill ${on ? "is-accent" : ""}`}
                    onClick={() => {
                      const next = new Set(selectedTopics);
                      if (on) next.delete(k); else next.add(k);
                      setSelectedTopics(next);
                    }}
                  >
                    {info.subject} · {info.topic} ({info.n})
                  </button>
                );
              })}
            </div>
          )}

          <div className="ai-set-field">
            <label>Question Range ({pool.length} available)</label>
            <div className="ai-set-presets">
              <button type="button" className={`ai-pop-pill ${rangeMode === "all" ? "is-accent" : ""}`} onClick={() => setRangeMode("all")}>
                All ({pool.length})
              </button>
              <button type="button" className={`ai-pop-pill ${rangeMode === "custom" ? "is-accent" : ""}`} onClick={() => setRangeMode("custom")}>
                Custom Slice
              </button>
              {pool.length > 25 &&
                Array.from({ length: Math.min(chunks, 6) }).map((_, idx) => {
                  const s = idx * 25 + 1;
                  const e = Math.min((idx + 1) * 25, pool.length);
                  const active = rangeMode === "custom" && rangeFrom === s && rangeTo === e;
                  return (
                    <button
                      key={s}
                      type="button"
                      className={`ai-pop-pill ${active ? "is-accent" : ""}`}
                      onClick={() => {
                        setRangeMode("custom");
                        setRangeFrom(s);
                        setRangeTo(e);
                      }}
                    >
                      Q{s}-{e}
                    </button>
                  );
                })}
            </div>
            {rangeMode === "custom" && (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 4 }}>
                <input type="number" min={1} max={Math.max(1, pool.length)} value={rangeFrom} onChange={(e) => setRangeFrom(Number(e.target.value || 1))} />
                <input type="number" min={1} max={Math.max(1, pool.length)} value={rangeTo} onChange={(e) => setRangeTo(Number(e.target.value || 1))} />
              </div>
            )}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div className="ai-set-field">
              <label>Order</label>
              <div className="ai-set-presets">
                <button type="button" className={`ai-pop-pill ${order === "topic" ? "is-accent" : ""}`} onClick={() => setOrder("topic")}>
                  <Layers size={12} /> Topic-wise
                </button>
                <button type="button" className={`ai-pop-pill ${order === "random" ? "is-accent" : ""}`} onClick={() => setOrder("random")}>
                  <Shuffle size={12} /> Shuffled
                </button>
              </div>
            </div>

            <div className="ai-set-field">
              <label>Timer (Minutes)</label>
              <input
                type="number"
                min={1}
                max={240}
                value={mins}
                disabled={runMode === "practice_notimer"}
                onChange={(e) => setMins(Number(e.target.value || 15))}
              />
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div className="ai-set-field">
              <label>Test Mode</label>
              <select value={runMode} onChange={(e) => setRunMode(e.target.value as TestRunMode)}>
                <option value="practice">Practice (Instant Check)</option>
                <option value="practice_notimer">Practice (No Timer)</option>
                <option value="cbt">Exam CBT Mode</option>
              </select>
            </div>
            <div className="ai-set-field">
              <label>Interface</label>
              <select value={iface} onChange={(e) => setIface(e.target.value as TestInterfaceMode)}>
                <option value="ediquity">Ediquity Modern</option>
                <option value="tcs">TCS iON Classic</option>
              </select>
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 4 }}>
            <button type="button" className="sp-btn" onClick={onClose}>Cancel</button>
            <button type="button" className="sp-btn sp-btn-primary" disabled={!sliced.length} onClick={startTest}>
              <Play size={14} /> Start {sliced.length}Q Test
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
