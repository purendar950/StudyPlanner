"use client";

import { FlaskConical, Globe2, Landmark, Leaf, Palette, Scale, Sprout, TrendingUp, Zap } from "lucide-react";
import "./general-awareness.css";

type Subject = { id: string; name: string; topics: number | null; tone: string; Icon: typeof Landmark };

const GROUPS: { title: string; cols: "five" | "four"; subjects: Subject[] }[] = [
  {
    title: "Social Science · 5 Subjects",
    cols: "five",
    subjects: [
      { id: "history", name: "History", topics: 44, tone: "rose", Icon: Landmark },
      { id: "art-culture", name: "Art and Culture", topics: 26, tone: "amber", Icon: Palette },
      { id: "polity", name: "Polity", topics: 44, tone: "blue", Icon: Scale },
      { id: "geography", name: "Geography", topics: 48, tone: "teal", Icon: Globe2 },
      { id: "economics", name: "Economics", topics: null, tone: "gold", Icon: TrendingUp },
    ],
  },
  {
    title: "Science & Tech · 4 Subjects",
    cols: "four",
    subjects: [
      { id: "physics", name: "Physics", topics: 39, tone: "violet", Icon: Zap },
      { id: "chemistry", name: "Chemistry", topics: 33, tone: "pink", Icon: FlaskConical },
      { id: "biology", name: "Biology", topics: 31, tone: "green", Icon: Leaf },
      { id: "environment", name: "Environment", topics: 10, tone: "lime", Icon: Sprout },
    ],
  },
];

export function GeneralAwarenessClient() {
  return (
    <div className="ga-page">
      {GROUPS.map((group, gi) => (
        <section className="ga-group" key={group.cols} aria-labelledby={"ga-" + group.cols}>
          <header className="ga-group-head">
            <h2 className="ga-group-title" id={"ga-" + group.cols}>{group.title}</h2>
            {gi === 0 && <span className="ga-dots" aria-hidden="true"><i className="on" /><i /></span>}
          </header>
          <div className={"ga-tray " + group.cols}>
            {group.subjects.map(({ id, name, topics, tone, Icon }) => (
              <button key={id} type="button" className="ga-subj" data-tone={tone} aria-label={name + (topics ? " — " + topics + " topics" : "")}>
                <span className="ga-subj-ico"><Icon size={34} strokeWidth={2} aria-hidden="true" /></span>
                <span className="ga-subj-name">{name}</span>
                {topics !== null && <span className="ga-subj-count">{topics} topics</span>}
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
