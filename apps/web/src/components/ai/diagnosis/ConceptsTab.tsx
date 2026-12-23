"use client";

import { useState } from "react";
import { Brain, MessageCircle } from "lucide-react";
import {
  noteKey,
  plainText,
  questionDetail,
  questionLabel,
  type ConceptGroup,
  type ConceptNote,
} from "@/lib/ai-diagnosis";
import type { AnalyzedQuestion } from "@/lib/analysis";
import { stagger } from "./motion";

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ""));

export const CAUSE_COLORS: Record<string, string> = {
  "Concept gap": "#f43f5e",
  Misread: "#06b6d4",
  "Mixed up": "#8b5cf6",
  Calculation: "#f97316",
  Recall: "#ec4899",
  "Not attempted": "#f59e0b",
  "Too slow": "#3b82f6",
};

type Filter = "wrong" | "slow" | "skipped";

function optText(q: AnalyzedQuestion, n: number | string): string {
  const k = Number(n);
  const o = [q.q.option_1, q.q.option_2, q.q.option_3, q.q.option_4, q.q.option_5][k - 1];
  return plainText(o) || String(n);
}

export function ConceptsTab({
  groups,
  lists,
  notes,
  multiSection,
  busy,
  step,
  error,
  onRun,
  onAsk,
}: {
  groups: ConceptGroup[];
  lists: Record<Filter, AnalyzedQuestion[]>;
  notes: Record<string, ConceptNote>;
  multiSection: boolean;
  busy: boolean;
  step: string;
  error: string;
  onRun: (qs: AnalyzedQuestion[]) => void;
  onAsk: (prompt: string, label: string) => void;
}) {
  const [filter, setFilter] = useState<Filter>("wrong");
  const [limit, setLimit] = useState(15);
  const primary = [...lists.wrong, ...lists.slow];
  const pendingPrimary = primary.filter((q) => !notes[noteKey(q)]);
  const pendingSkipped = lists.skipped.filter((q) => !notes[noteKey(q)]);
  const done = primary.length - pendingPrimary.length;
  const shown = lists[filter];

  return (
    <div className="dx-stagger">
      <section className="dx-ai-box" style={stagger(0)}>
        <div className="dx-ai-icon"><Brain size={20} /></div>
        <div className="dx-ai-copy">
          <b>Find the concept behind every mistake</b>
          <span>
            AI reads each wrong / slow question and groups them by the concept you're missing, with a one-line rule to remember. Results are saved on this device.
          </span>
        </div>
        {pendingPrimary.length > 0 ? (
          <button type="button" className="dx-run" disabled={busy} onClick={() => onRun(pendingPrimary)}>
            {step || `Diagnose ${pendingPrimary.length}${groups.length ? " more" : ""} mistake${pendingPrimary.length === 1 ? "" : "s"}`}
          </button>
        ) : primary.length > 0 ? (
          <div className="dx-ok">✓ {done} mistakes diagnosed</div>
        ) : null}
        {pendingPrimary.length === 0 && pendingSkipped.length > 0 && (
          <button type="button" className="dx-ghost" disabled={busy} onClick={() => onRun(pendingSkipped.slice(0, 40))}>
            {step || `Also check ${Math.min(40, pendingSkipped.length)} skipped question${pendingSkipped.length === 1 ? "" : "s"}`}
          </button>
        )}
        {busy && step && (
          <div className="dx-progress" role="progressbar" aria-label="Diagnosis progress">
            <i />
          </div>
        )}
        {error && <p className="dx-error" role="alert">{error}</p>}
      </section>

      {groups.length > 0 && (
        <h3 className="dx-h" style={stagger(1)}>
          {groups.length} concept{groups.length === 1 ? "" : "s"} to fix
        </h3>
      )}
      {groups.map((g, i) => (
        <article key={g.key} className="dx-concept" style={{ ...stagger(i + 2), ["--c" as string]: CAUSE_COLORS[g.cause] || "#6366f1" }}>
          <header>
            <b>{g.concept}</b>
            <span className="dx-pill">{g.cause}</span>
          </header>
          <div className="dx-concept-meta">
            {g.topic} · {g.qs.length} question{g.qs.length === 1 ? "" : "s"}
            {g.marksLost > 0 && <> · −{fmt(g.marksLost)} marks</>}
          </div>
          {g.why && <p>{g.why}</p>}
          {g.fix && <div className="dx-rule">💡 {g.fix}</div>}
          <div className="dx-qchips">
            {g.qs.map((q) => (
              <span key={q.id}>{questionLabel(q, multiSection)}</span>
            ))}
          </div>
          <button
            type="button"
            className="dx-ghost"
            disabled={busy}
            onClick={() =>
              onAsk(
                `Explain the concept "${g.concept}" (${g.topic}) from basics for a government job aspirant, with a memory trick. Then give 2 exam-style practice questions with answers at the end.\nMy mistakes on it:\n${g.qs
                  .slice(0, 3)
                  .map((q) => questionDetail(q, questionLabel(q, multiSection)))
                  .join("\n\n")}`,
                `Explain: ${g.concept}`
              )
            }
          >
            <MessageCircle size={14} /> Explain + 2 practice Qs
          </button>
        </article>
      ))}

      <section className="dx-card" style={stagger(groups.length + 2)} aria-labelledby="dx-qr-h">
        <h3 id="dx-qr-h" className="dx-h">Question review</h3>
        <div className="dx-chips" role="group" aria-label="Filter questions">
          {(
            [
              ["wrong", "Wrong", "#f43f5e"],
              ["slow", "Slow", "#3b82f6"],
              ["skipped", "Skipped", "#f59e0b"],
            ] as const
          ).map(([k, label, c]) => (
            <button
              key={k}
              type="button"
              className="dx-chip"
              style={{ ["--c" as string]: c }}
              aria-pressed={filter === k}
              onClick={() => {
                setFilter(k);
                setLimit(15);
              }}
            >
              {label} {lists[k].length}
            </button>
          ))}
        </div>
        {shown.length === 0 && <p className="dx-muted">Nothing here.</p>}
        {shown.slice(0, limit).map((q) => {
          const n = notes[noteKey(q)];
          const label = questionLabel(q, multiSection);
          return (
            <details key={q.id} className="dx-q">
              <summary>
                <span className="dx-q-label">{label}</span>
                <span className="dx-q-text">{plainText(q.q.question) || "[figure]"}</span>
                {n && <span className="dx-pill" style={{ ["--c" as string]: CAUSE_COLORS[n.cause] }}>{n.cause}</span>}
              </summary>
              <div className="dx-q-body">
                <div className="dx-q-meta">{q.topic} · {q.t}s{q.avg ? ` (peers ${q.avg}s)` : ""}{q.pc != null ? ` · ${q.pc}% got it right` : ""}</div>
                {q.st === "wrong" && <div className="dx-q-bad">✗ {optText(q, q.my)}</div>}
                {q.st === "right" && <div className="dx-q-bad">⏳ Correct, but took {q.t}s</div>}
                <div className="dx-q-good">✓ {optText(q, q.ans)}</div>
                {n && (
                  <div className="dx-q-note">
                    <b>{n.concept}</b>
                    {n.why && <div>{n.why}</div>}
                    {n.fix && <div>💡 {n.fix}</div>}
                  </div>
                )}
                <button
                  type="button"
                  className="dx-ghost"
                  disabled={busy}
                  onClick={() => onAsk(`Teach me this from basics, then give 2 similar practice questions.\n${questionDetail(q, label)}`, `Explain ${label}`)}
                >
                  <MessageCircle size={14} /> Explain this
                </button>
              </div>
            </details>
          );
        })}
        {shown.length > limit && (
          <button type="button" className="dx-link center" onClick={() => setLimit((l) => l + 25)}>
            Show more ({shown.length - limit} left)
          </button>
        )}
      </section>
    </div>
  );
}
