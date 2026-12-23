"use client";

import { MessageCircle } from "lucide-react";
import { WEAK_TAG_META, type WeakTag, type WeakTopic } from "@/lib/ai-diagnosis";
import type { AnalyzedTopic } from "@/lib/analysis";
import { StackBar, stagger } from "./motion";
import { DX_COLORS } from "./VerdictTab";

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ""));

function topicPrompt(t: WeakTopic): string {
  const why =
    t.primary === "not_attempted"
      ? `I skipped ${t.s} of ${t.n} questions in it.`
      : t.primary === "slow"
        ? `I answer it correctly but too slowly (${t.slowCount} slow questions, avg ${t.avgTime}s).`
        : `I got ${t.w} of ${t.attempted} attempted questions wrong (accuracy ${t.acc}%).`;
  return `Help me fix my weak topic "${t.name}" for my government job exam. ${why}\n1. Explain the core concepts that are tested most often, from basics, with exam-style shortcuts.\n2. List the 5 most frequently asked question patterns.\n3. Give me 5 practice questions (with answers and one-line explanations at the end).`;
}

export function TopicsTab({
  weak,
  strong,
  busy,
  onAsk,
}: {
  weak: WeakTopic[];
  strong: AnalyzedTopic[];
  busy: boolean;
  onAsk: (prompt: string, label: string) => void;
}) {
  const tagCounts = weak.reduce<Partial<Record<WeakTag, number>>>((m, t) => ({ ...m, [t.primary]: (m[t.primary] || 0) + 1 }), {});
  return (
    <div className="dx-stagger">
      <div className="dx-intro" style={stagger(0)}>
        Ranked by <b>marks at stake</b>. Each topic is tagged by <i>why</i> you lost marks — so you know whether to learn it, fix concepts, or build speed.
        <div className="dx-tag-legend">
          {(Object.keys(WEAK_TAG_META) as WeakTag[]).map((k) => (
            <span key={k} className="dx-pill" style={{ ["--c" as string]: WEAK_TAG_META[k].color }} title={WEAK_TAG_META[k].hint}>
              {WEAK_TAG_META[k].label} {tagCounts[k] ? `· ${tagCounts[k]}` : ""}
            </span>
          ))}
        </div>
      </div>

      {weak.length === 0 && (
        <div className="dx-empty" style={stagger(1)}>
          🎉 No weak topics in this mock. Keep your accuracy and push speed with full mocks.
        </div>
      )}

      {weak.map((t, i) => {
        const meta = WEAK_TAG_META[t.primary];
        return (
          <article key={t.key} className="dx-topic" style={{ ...stagger(i + 1), ["--c" as string]: meta.color }}>
            <header className="dx-topic-head">
              <span className="dx-rank">{i + 1}</span>
              <div className="dx-topic-title">
                <b>{t.name}</b>
                {t.subj && <small>{t.subj}</small>}
              </div>
              <div className="dx-gain-box" title="Marks between your score and the topic maximum">
                <b>+{fmt(t.recoverable)}</b>
                <small>marks at stake</small>
              </div>
            </header>
            <div className="dx-tags">
              {t.tags.map((k) => (
                <span key={k} className="dx-pill" style={{ ["--c" as string]: WEAK_TAG_META[k].color }}>{WEAK_TAG_META[k].label}</span>
              ))}
            </div>
            <StackBar
              label={`${t.r} right, ${t.w} wrong, ${t.s} skipped`}
              parts={[
                { v: t.r, color: DX_COLORS.right },
                { v: t.w, color: DX_COLORS.wrong },
                { v: t.s, color: DX_COLORS.skip },
              ]}
            />
            <dl className="dx-topic-stats">
              <div>
                <dt>Attempted</dt>
                <dd>{t.attempted}/{t.n}</dd>
              </div>
              <div>
                <dt>Accuracy</dt>
                <dd>
                  {t.acc == null ? "—" : `${t.acc}%`}
                  {t.peerAcc != null && <small className={t.acc != null && t.acc >= t.peerAcc ? "ok" : "bad"}> peers {t.peerAcc}%</small>}
                </dd>
              </div>
              <div>
                <dt>{t.negLost > 0 ? "Negative" : "Avg time"}</dt>
                <dd>{t.negLost > 0 ? `−${fmt(t.negLost)}` : `${t.avgTime}s`}</dd>
              </div>
            </dl>
            <p className="dx-hint">{meta.hint}</p>
            <button type="button" className="dx-ghost" disabled={busy} onClick={() => onAsk(topicPrompt(t), `Fix ${t.name}`)}>
              <MessageCircle size={14} /> Teach me + 5 practice Qs
            </button>
          </article>
        );
      })}

      {strong.length > 0 && (
        <section className="dx-card" style={stagger(weak.length + 1)}>
          <h3 className="dx-h">Strong — keep revising lightly</h3>
          <div className="dx-tags">
            {strong.slice(0, 10).map((t) => (
              <span key={t.key} className="dx-pill" style={{ ["--c" as string]: DX_COLORS.right }}>
                ✓ {t.topic} · {t.acc}%
              </span>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
