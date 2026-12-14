"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeftRight, Check, ChevronLeft, ChevronRight, RotateCcw, Shuffle } from "lucide-react";
import { getVocabItemState, type VocabProg, type VocabWordItem } from "@/lib/vocab-engine";
import { WordTitle } from "./VocabWordModal";

export function VocabFlashcardPane({
  deckSource,
  prog,
  initialFilter = "all",
  onToggleItem,
}: {
  deckSource: VocabWordItem[];
  prog: VocabProg;
  initialFilter?: "all" | "star" | "revise" | "known";
  onToggleItem: (id: string, st: "known" | "revise") => void;
}) {
  const [fMode, setFMode] = useState<"all" | "star" | "revise" | "known">(initialFilter);
  const [letterF, setLetterF] = useState("");
  const [idx, setIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [reverse, setReverse] = useState(false);
  const [shuffled, setShuffled] = useState(false);
  const [shuffleSeed, setShuffleSeed] = useState(0);

  const letters = useMemo(
    () => Array.from(new Set(deckSource.map((x) => x.l).filter(Boolean) as string[])).sort(),
    [deckSource]
  );

  const deck = useMemo(() => {
    let arr = deckSource.slice();
    if (fMode === "star") arr = arr.filter((x) => Boolean(x.st));
    else if (fMode === "revise") arr = arr.filter((x) => getVocabItemState(x.id, prog) !== "known");
    else if (fMode === "known") arr = arr.filter((x) => getVocabItemState(x.id, prog) === "known");
    if (letterF) arr = arr.filter((x) => x.l === letterF);
    if (shuffled && shuffleSeed > 0) {
      const copy = arr.slice();
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      arr = copy;
    }
    return arr;
  }, [deckSource, fMode, letterF, shuffled, shuffleSeed, prog]);

  const safeIdx = Math.min(idx, Math.max(0, deck.length - 1));
  const it = deck[safeIdx] || null;
  const knownCount = useMemo(
    () => deckSource.filter((x) => getVocabItemState(x.id, prog) === "known").length,
    [deckSource, prog]
  );
  const pct = deckSource.length ? Math.round((knownCount / deckSource.length) * 100) : 0;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space") {
        e.preventDefault();
        setFlipped((v) => !v);
      } else if (e.key === "ArrowRight" && safeIdx < deck.length - 1) {
        setIdx((i) => i + 1);
        setFlipped(false);
      } else if (e.key === "ArrowLeft" && safeIdx > 0) {
        setIdx((i) => i - 1);
        setFlipped(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [safeIdx, deck.length]);

  const st = it ? getVocabItemState(it.id, prog) : "";
  const showWordOnFront = (!reverse && !flipped) || (reverse && flipped);

  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div className="att-chips-row">
        <button
          type="button"
          className={`att-chip ${fMode === "all" ? "is-on" : ""}`}
          onClick={() => { setFMode("all"); setIdx(0); setFlipped(false); }}
        >
          All <span>{deckSource.length}</span>
        </button>
        <button
          type="button"
          className={`att-chip ${fMode === "star" ? "is-on" : ""}`}
          onClick={() => { setFMode("star"); setIdx(0); setFlipped(false); }}
        >
          ★ 4×+ <span>{deckSource.filter((x) => x.st).length}</span>
        </button>
        <button
          type="button"
          className={`att-chip ${fMode === "revise" ? "is-on" : ""}`}
          onClick={() => { setFMode("revise"); setIdx(0); setFlipped(false); }}
        >
          Unseen / Revise <span>{deckSource.length - knownCount}</span>
        </button>
        <button
          type="button"
          className={`att-chip ${fMode === "known" ? "is-on" : ""}`}
          onClick={() => { setFMode("known"); setIdx(0); setFlipped(false); }}
        >
          ✓ Known <span>{knownCount}</span>
        </button>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <select
          className="att-sort-sel"
          value={letterF}
          onChange={(e) => { setLetterF(e.target.value); setIdx(0); setFlipped(false); }}
        >
          <option value="">All Letters (A–Z)</option>
          {letters.map((l) => (
            <option key={l} value={l}>Letter {l}</option>
          ))}
        </select>

        <button
          type="button"
          className={`sp-btn ${shuffled ? "sp-btn-primary" : ""}`}
          style={{ padding: "6px 11px", fontSize: 12.5 }}
          onClick={() => {
            const next = !shuffled;
            setShuffled(next);
            if (next) setShuffleSeed((s) => s + 1);
            setIdx(0);
            setFlipped(false);
          }}
        >
          <Shuffle size={13} /> {shuffled ? "Shuffled" : "Shuffle"}
        </button>

        <button
          type="button"
          className={`sp-btn ${reverse ? "sp-btn-primary" : ""}`}
          style={{ padding: "6px 11px", fontSize: 12.5 }}
          onClick={() => { setReverse((v) => !v); setFlipped(false); }}
        >
          <ArrowLeftRight size={13} /> {reverse ? "Meaning → Word" : "Word → Meaning"}
        </button>
      </div>

      {!it ? (
        <div className="sp-card" style={{ textAlign: "center", padding: 32, color: "var(--muted)" }}>
          No flashcards match the current filter.
        </div>
      ) : (
        <div className="vm-fc-wrap">
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, color: "var(--muted)", marginBottom: 8 }}>
            <span>Card <b>{safeIdx + 1}</b> of <b>{deck.length}</b></span>
            <span>Mastered: <b>{knownCount}/{deckSource.length} ({pct}%)</b></span>
          </div>

          <div
            className={`vm-fc ${flipped ? "flipped" : ""}`}
            role="button"
            tabIndex={0}
            onClick={() => setFlipped((v) => !v)}
          >
            {showWordOnFront ? (
              <>
                <div style={{ display: "flex", gap: 6, alignItems: "center", justifyContent: "center", flexWrap: "wrap" }}>
                  <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
                    #{it.no}{it._tName ? ` · ${it._tName}` : ""}
                  </span>
                  {it.st ? <span className="vm-star">★ High-Freq</span> : null}
                  {it.r && it.r > 0 ? <span className="sp-badge sp-badge-new">{it.r}×</span> : null}
                  {st === "known" && <span className="sp-badge sp-badge-free">✓ Known</span>}
                  {st === "revise" && <span className="sp-badge sp-badge-pro">↺ Revise</span>}
                </div>
                <div style={{ fontSize: 24, fontWeight: 900, lineHeight: 1.3 }}>
                  <WordTitle entry={it} />
                </div>
              </>
            ) : (
              <div style={{ width: "100%", maxWidth: 520, textAlign: "left", display: "grid", gap: 8 }}>
                {Array.isArray(it.items) && it.items.length > 0 ? (
                  it.items.map(([w, em, hm], i) => (
                    <div key={i} className="vm-subrow">
                      <b>{w}</b> <span>{em}</span> {hm && <span className="vm-hi">· {hm}</span>}
                    </div>
                  ))
                ) : Array.isArray(it.senses) && it.senses.length > 0 ? (
                  it.senses.map(([em, hm], i) => (
                    <div key={i} className="vm-subrow">
                      <span>{i + 1}. {em}</span> {hm && <span className="vm-hi">· {hm}</span>}
                    </div>
                  ))
                ) : (
                  <>
                    <div style={{ fontSize: 14.5, lineHeight: 1.5 }}>
                      <b>{it.em || ""}</b>
                      {it.hm && <div className="vm-hi">{it.hm}</div>}
                    </div>
                    {Array.isArray(it.sw) && it.sw.length > 0 && (
                      <div className="vm-sim">
                        {it.sw.map(([sw, isB], i) => (
                          <span key={i} className={`vm-sim-btn ${isB ? "b" : ""}`}>{sw}</span>
                        ))}
                      </div>
                    )}
                    {Array.isArray(it.inc) && it.inc.length > 0 && (
                      <div style={{ fontSize: 12, color: "var(--rose)" }}>
                        ✗ Asked misspellings: {it.inc.join(", ")}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 8 }}>
              {flipped
                ? "Showing Answer · Tap card or press Space to flip back"
                : reverse
                  ? "Guess the Word/Idiom · Tap card or press Space"
                  : "Tap card or press Space to reveal Meaning + Hindi"}
            </div>
          </div>

          <div className="vm-fc-acts">
            <button
              type="button"
              className="sp-btn"
              disabled={safeIdx === 0}
              onClick={() => { setIdx((i) => Math.max(0, i - 1)); setFlipped(false); }}
            >
              <ChevronLeft size={14} /> Prev
            </button>
            <button
              type="button"
              className="sp-btn"
              style={{ borderColor: "var(--amber)", color: "var(--amber)" }}
              onClick={() => {
                if (getVocabItemState(it.id, prog) !== "revise") onToggleItem(it.id, "revise");
                if (safeIdx < deck.length - 1) setIdx((i) => i + 1);
                setFlipped(false);
              }}
            >
              <RotateCcw size={13} /> Revise Again
            </button>
            <button
              type="button"
              className="sp-btn sp-btn-primary"
              style={{ background: "var(--emerald)", borderColor: "var(--emerald)" }}
              onClick={() => {
                if (getVocabItemState(it.id, prog) !== "known") onToggleItem(it.id, "known");
                if (safeIdx < deck.length - 1) setIdx((i) => i + 1);
                setFlipped(false);
              }}
            >
              <Check size={14} /> Known (Next)
            </button>
            <button
              type="button"
              className="sp-btn"
              disabled={safeIdx >= deck.length - 1}
              onClick={() => { setIdx((i) => Math.min(deck.length - 1, i + 1)); setFlipped(false); }}
            >
              Next <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
