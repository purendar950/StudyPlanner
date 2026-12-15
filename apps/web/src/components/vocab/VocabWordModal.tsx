"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Play, RotateCcw, Send, Settings2, Sparkles, Volume2, X } from "lucide-react";
import { callAiChat, formatAiMarkdown, getActiveProviderLabel, type ChatMsg } from "@/lib/ai-client";
import {
  buildVocabWordAiContext,
  getVocabEntryState,
  normVocabKey,
  type VocabMasterRecord,
  type VocabProg,
  type VocabQuizQuestion,
} from "@/lib/vocab-engine";
import { MathText } from "@/components/MathText";
import { AiSettingsModal } from "@/components/ai/AiSettingsModal";
import { FreeAiProviderStrip, useAiShortLabel } from "@/components/ai/FreeAiProviderStrip";

export function WordTitle({ entry }: { entry: { w: string; ul?: Array<[string, number | boolean]> | null } }) {
  if (Array.isArray(entry.ul) && entry.ul.length) {
    return (
      <>
        {entry.ul.map(([seg, isUl], i) =>
          isUl ? (
            <u key={i} className="vm-ul">
              {seg}
            </u>
          ) : (
            <span key={i}>{seg}</span>
          )
        )}
      </>
    );
  }
  return <>{entry.w}</>;
}

export function VocabWordModal({
  entry,
  byKey,
  qbank,
  prog,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onToggleState,
  onJumpWord,
  stackBackWord,
  onPopStack,
  onLaunchPyqs,
  onClose,
}: {
  entry: VocabMasterRecord | null;
  byKey: Map<string, VocabMasterRecord>;
  qbank: Record<string, VocabQuizQuestion>;
  prog: VocabProg;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onToggleState: (ids: string[], st: "known" | "revise") => void;
  onJumpWord: (targetKey: string, currentWord: string) => void;
  stackBackWord?: string;
  onPopStack?: () => void;
  onLaunchPyqs: (word: string, qids: string[]) => void;
  onClose: () => void;
}) {
  const [pyqPicks, setPyqPicks] = useState<Record<string, number>>({});
  const [aiOpen, setAiOpen] = useState(false);
  const [aiMsgs, setAiMsgs] = useState<ChatMsg[]>([]);
  const [aiInput, setAiInput] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [providerLabel, setProviderLabel] = useState("🌸 Pollinations AI (Free Default)");
  const aiShortLabel = useAiShortLabel();

  useEffect(() => {
    setPyqPicks({});
    setAiMsgs([]);
    setAiInput("");
    setAiOpen(false);
  }, [entry?.key]);

  useEffect(() => {
    const sync = () => setProviderLabel(getActiveProviderLabel());
    sync();
    window.addEventListener("spAiConfigUpdated", sync);
    return () => window.removeEventListener("spAiConfigUpdated", sync);
  }, [aiOpen, settingsOpen]);

  useEffect(() => {
    if (!entry) return;
    const onKey = (e: KeyboardEvent) => {
      if (aiOpen || settingsOpen) return;
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft" && hasPrev) onPrev();
      else if (e.key === "ArrowRight" && hasNext) onNext();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [entry, aiOpen, settingsOpen, hasPrev, hasNext, onPrev, onNext, onClose]);

  const aiCtx = useMemo(() => (entry ? buildVocabWordAiContext(entry, qbank) : null), [entry, qbank]);

  if (!entry) return null;

  const st = getVocabEntryState(entry.ids, prog);
  const pyqList = (entry.quizIds || []).map((qid) => ({ qid, q: qbank[qid] })).filter((x) => Boolean(x.q));

  const speakWord = () => {
    try {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(entry.w);
        u.lang = "en-IN";
        u.rate = 0.9;
        window.speechSynthesis.speak(u);
      }
    } catch {}
  };

  const askVocabAi = async (prompt: string, display?: string) => {
    if (!aiCtx || !prompt.trim() || aiBusy) return;
    const nextHist: ChatMsg[] = [...aiMsgs, { role: "user", content: prompt.trim(), display: display || prompt.trim() }];
    setAiMsgs(nextHist);
    setAiInput("");
    setAiBusy(true);
    try {
      const res = await callAiChat([
        { role: "system", content: aiCtx.sysPrompt },
        ...nextHist.map((m) => ({ role: m.role, content: m.content })),
      ]);
      setAiMsgs((prev) => [...prev, { role: "assistant", content: res.reply }]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "AI request failed";
      setAiMsgs((prev) => [...prev, { role: "assistant", content: `⚠️ **Error:** ${msg}` }]);
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <>
      <div className="ai-pop-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div className="ai-pop-card">
          <div className="ai-pop-head" style={{ alignItems: "flex-start" }}>
            <div style={{ minWidth: 0, flex: 1 }}>
              {stackBackWord && onPopStack && (
                <button
                  type="button"
                  className="sp-btn"
                  style={{ padding: "3px 9px", fontSize: 11.5, marginBottom: 6 }}
                  onClick={onPopStack}
                >
                  <ArrowLeft size={12} /> Back to {stackBackWord}
                </button>
              )}
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <h3 style={{ margin: 0, fontSize: 21, fontWeight: 800 }}>
                  <WordTitle entry={entry} />
                </h3>
                <button
                  type="button"
                  className="ai-pop-iconbtn"
                  style={{ width: 28, height: 28 }}
                  title="Pronounce"
                  onClick={speakWord}
                >
                  <Volume2 size={14} />
                </button>
                {entry.st ? <span className="vm-star">★ High-Freq</span> : null}
                {entry.r > 0 && <span className="sp-badge sp-badge-new">Asked {entry.r}×</span>}
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                {entry.records.map((r, i) => (
                  <span key={i} className="sp-badge sp-badge-free">
                    {r.icon} {r.topicName} #{r.item.no}
                  </span>
                ))}
              </div>
            </div>
            <button type="button" className="ai-pop-iconbtn" onClick={onClose} aria-label="Close">
              <X size={16} />
            </button>
          </div>

          <div className="ai-pop-body">
            {entry.records.map((r, ri) => {
              const it = r.item;
              return (
                <div key={ri} className="vm-msec">
                  <div className="vm-msec-hd">
                    <span>{r.icon} {r.topicName}</span>
                    <span>#{it.no}{it.r ? ` · ${it.r}×` : ""}</span>
                  </div>

                  {Array.isArray(it.items) && it.items.length > 0 ? (
                    <div style={{ display: "grid", gap: 5 }}>
                      {it.items.map(([w, em, hm], ii) => {
                        const lk = normVocabKey(w);
                        const canJump = lk !== entry.key && byKey.has(lk);
                        return (
                          <div key={ii} className="vm-subrow">
                            {canJump ? (
                              <button type="button" className="vm-wbtn-lnk" style={{ fontWeight: 800 }} onClick={() => onJumpWord(lk, entry.w)}>
                                {w} ↗
                              </button>
                            ) : (
                              <b>{w}</b>
                            )}
                            <span>{em}</span>
                            {hm && <span className="vm-hi">· {hm}</span>}
                          </div>
                        );
                      })}
                    </div>
                  ) : Array.isArray(it.senses) && it.senses.length > 0 ? (
                    <div style={{ display: "grid", gap: 5 }}>
                      {it.senses.map(([em, hm], si) => (
                        <div key={si} className="vm-subrow">
                          <span style={{ color: "var(--muted)" }}>{si + 1}.</span>
                          <span>{em}</span>
                          {hm && <span className="vm-hi">· {hm}</span>}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <>
                      <div style={{ fontSize: 14, lineHeight: 1.5 }}>
                        <b>{it.em || ""}</b>
                        {it.hm && <div className="vm-hi">{it.hm}</div>}
                      </div>

                      {Array.isArray(it.sw) && it.sw.length > 0 && (
                        <div style={{ marginTop: 4 }}>
                          <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 4 }}>
                            Similar words (bold = exam-tested · tap to open):
                          </div>
                          <div className="vm-sim">
                            {it.sw.map(([sw, isB], si) => {
                              const sk = normVocabKey(sw);
                              const linked = byKey.has(sk);
                              return (
                                <button
                                  key={si}
                                  type="button"
                                  className={`vm-sim-btn ${isB ? "b" : ""}`}
                                  onClick={() => {
                                    if (linked) onJumpWord(sk, entry.w);
                                  }}
                                >
                                  {sw}{linked ? " ↗" : ""}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {Array.isArray(it.inc) && it.inc.length > 0 && (
                        <div style={{ fontSize: 12, color: "var(--rose)", marginTop: 4 }}>
                          ✗ <b>Asked misspellings:</b> {it.inc.join(", ")}
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}

            {pyqList.length > 0 && (
              <div className="vm-msec">
                <div className="vm-msec-hd">
                  <span>🎯 Matching SSC 2025–26 PYQs ({pyqList.length})</span>
                  <button
                    type="button"
                    className="sp-btn sp-btn-primary"
                    style={{ padding: "4px 10px", fontSize: 11.5 }}
                    onClick={() => onLaunchPyqs(entry.w, pyqList.map((x) => x.qid))}
                  >
                    <Play size={12} /> Launch in CBT ({pyqList.length})
                  </button>
                </div>

                {pyqList.slice(0, 4).map(({ qid, q }) => {
                  const picked = pyqPicks[qid];
                  const ans = Number(q.a) || 0;
                  return (
                    <div key={qid} className="ai-pyq-card">
                      <MathText className="ai-pyq-q" html={q.q} />
                      <div className="ai-pyq-opts">
                        {q.o.map((opt, oi) => {
                          let cls = "ai-pyq-opt";
                          if (picked !== undefined) {
                            if (oi === ans) cls += " is-right";
                            else if (oi === picked) cls += " is-wrong";
                          }
                          return (
                            <button
                              key={oi}
                              type="button"
                              className={cls}
                              onClick={() => setPyqPicks((prev) => ({ ...prev, [qid]: oi }))}
                            >
                              <span className="ai-pyq-letter">{String.fromCharCode(65 + oi)}</span>
                              <span>{opt}</span>
                            </button>
                          );
                        })}
                      </div>
                      {picked !== undefined && q.s && (
                        <div className="ai-pyq-sol">
                          <MathText html={q.s} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="ai-pop-foot" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <div style={{ display: "flex", gap: 6 }}>
              <button type="button" className="sp-btn" disabled={!hasPrev} onClick={onPrev}>
                <ChevronLeft size={14} /> Prev
              </button>
              <button type="button" className="sp-btn" disabled={!hasNext} onClick={onNext}>
                Next <ChevronRight size={14} />
              </button>
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <button
                type="button"
                className="sp-btn ai-trigger-btn"
                onClick={() => {
                  setAiOpen(true);
                  if (aiMsgs.length === 0 && aiCtx?.pills[0]) {
                    askVocabAi(aiCtx.pills[0].prompt, aiCtx.pills[0].label);
                  }
                }}
              >
                <Sparkles size={14} /> AI Tutor · {aiShortLabel}
              </button>
              <button
                type="button"
                className={`sp-btn ${st === "revise" ? "sp-btn-primary" : ""}`}
                onClick={() => onToggleState(entry.ids, "revise")}
              >
                <RotateCcw size={13} /> Revise
              </button>
              <button
                type="button"
                className="sp-btn"
                style={st === "known" ? { background: "var(--emerald)", borderColor: "var(--emerald)", color: "#fff" } : undefined}
                onClick={() => onToggleState(entry.ids, "known")}
              >
                <Check size={13} /> Known
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Nested Vocab Word AI Tutor Modal */}
      {aiOpen && aiCtx && (
        <div className="ai-pop-overlay" style={{ zIndex: 155 }} onClick={(e) => { if (e.target === e.currentTarget) setAiOpen(false); }}>
          <div className="ai-pop-card">
            <div className="ai-pop-head">
              <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                <span className="ai-pop-logo"><Sparkles size={15} /></span>
                <div style={{ minWidth: 0 }}>
                  <div className="ai-pop-title">{entry.w} — Vocab AI Tutor</div>
                  <div className="ai-pop-sub">{providerLabel}</div>
                </div>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <button type="button" className="ai-pop-iconbtn" onClick={() => setSettingsOpen(true)} title="AI Provider Settings">
                  <Settings2 size={15} />
                </button>
                <button type="button" className="ai-pop-iconbtn" onClick={() => setAiOpen(false)}>
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="ai-pop-body">
              <FreeAiProviderStrip onOpenSettings={() => setSettingsOpen(true)} />
              <div className="ai-pop-pills">
                {aiCtx.pills.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={aiBusy}
                    className="ai-pop-pill"
                    onClick={() => askVocabAi(p.prompt, p.label)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div className="ai-pop-msgs">
                {aiMsgs.map((m, idx) => (
                  <div key={idx} className={`ai-pop-msg ${m.role === "user" ? "is-user" : "is-bot"}`}>
                    {m.role === "user" ? (
                      <span>{m.display || m.content}</span>
                    ) : (
                      <MathText className="ai-md-body" html={formatAiMarkdown(m.content)} />
                    )}
                  </div>
                ))}
                {aiBusy && (
                  <div className="ai-pop-msg is-bot">
                    <span className="ai-typing">Generating vocab tricks & drills...</span>
                  </div>
                )}
              </div>
            </div>

            <div className="ai-pop-foot">
              <form
                className="ai-pop-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  askVocabAi(aiInput);
                }}
              >
                <input
                  type="text"
                  placeholder={`Ask anything about "${entry.w}"...`}
                  value={aiInput}
                  onChange={(e) => setAiInput(e.target.value)}
                  disabled={aiBusy}
                />
                <button type="submit" disabled={aiBusy || !aiInput.trim()}>
                  <Send size={15} />
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      <AiSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </>
  );
}
