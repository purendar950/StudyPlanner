"use client";

import { Languages, Sparkles } from "lucide-react";
import type { ActionPlan } from "@/lib/ai-diagnosis";
import { stagger } from "./motion";

export const PLAN_EXPAND_PROMPT =
  "Expand my 7-day plan above into a detailed day-by-day schedule: for each day give exact sub-topics to study, how many questions to practise, a free resource type (NCERT / previous-year papers / short notes), and a 5-minute end-of-day self-test. Keep the order of topics. Finish with the attempt strategy for my next mock.";

export const PLAN_HINDI_PROMPT =
  "Mera 7-din ka plan aur next mock ki attempt strategy (upar diya hai) simple Hindi / Hinglish mein samjhao: har din kya padhna hai, kitne questions lagane hain, aur exam hall mein kaun se rules follow karne hain. Short points mein.";

export function PlanTab({ plan, busy, onAsk }: { plan: ActionPlan; busy: boolean; onAsk: (prompt: string, label: string) => void }) {
  return (
    <div className="dx-stagger">
      <div className="dx-plan-head" style={stagger(0)}>
        <b>Your 7-day recovery plan</b>
        <span>{plan.headline}</span>
      </div>

      <ol className="dx-days">
        {plan.days.map((d, i) => {
          const mins = d.tasks.reduce((s, t) => s + t.mins, 0);
          return (
            <li key={d.day} className="dx-day" style={stagger(i + 1)}>
              <div className="dx-day-badge" aria-hidden="true">
                <small>Day</small>
                <b>{d.day}</b>
              </div>
              <div className="dx-day-body">
                <div className="dx-day-top">
                  <b>{d.title}</b>
                  <span className="dx-day-mins">{mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60 ? `${mins % 60}m` : ""}` : `${mins}m`}</span>
                </div>
                <div className="dx-day-focus">{d.focus}</div>
                <ul>
                  {d.tasks.map((t, k) => (
                    <li key={k}>
                      {t.text} <small>· {t.mins}m</small>
                    </li>
                  ))}
                </ul>
              </div>
            </li>
          );
        })}
      </ol>

      <section className="dx-card dx-strategy" style={stagger(9)} aria-labelledby="dx-strat-h">
        <h3 id="dx-strat-h" className="dx-h">Next-mock attempt strategy</h3>
        {plan.strategy.order.length > 1 && (
          <div className="dx-order" aria-label="Suggested section order">
            {plan.strategy.order.map((s, i) => (
              <span key={s}>
                <i>{i + 1}</i>
                {s}
              </span>
            ))}
          </div>
        )}
        <ul className="dx-rules">
          {plan.strategy.rules.map((r, i) => (
            <li key={i}>{r}</li>
          ))}
        </ul>
      </section>

      <div className="dx-plan-actions" style={stagger(10)}>
        <button type="button" className="dx-run" disabled={busy} onClick={() => onAsk(PLAN_EXPAND_PROMPT, "✨ Expand my 7-day plan")}>
          <Sparkles size={15} /> Expand with AI
        </button>
        <button type="button" className="dx-ghost" disabled={busy} onClick={() => onAsk(PLAN_HINDI_PROMPT, "🇮🇳 Plan in Hindi")}>
          <Languages size={15} /> हिंदी में समझाएं
        </button>
      </div>
    </div>
  );
}
