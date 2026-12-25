"use client";
import { BLACKBOOK } from "./blackbook-links";
import "./tabs.css";

export type CaTab = "Daily" | "Monthly" | "Quiz";
const TABS: CaTab[] = ["Daily", "Monthly", "Quiz"];

export function CurrentAffairsTabs({
  active,
  onSelect,
}: {
  active: CaTab;
  onSelect: (tab: CaTab) => void;
}) {
  return (
    <div className="ca-tabsbar" role="navigation" aria-label="Current affairs sections">
      <div className="ca-tabs">
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            className={"ca-tab" + (active === t ? " on" : "")}
            aria-current={active === t ? "page" : undefined}
            onClick={() => onSelect(t)}
          >
            {t}
          </button>
        ))}
      </div>
      <a className="ca-tab-pill" href={BLACKBOOK} target="_blank" rel="noopener noreferrer">
        Latest on Blackbook ↗
      </a>
    </div>
  );
}
