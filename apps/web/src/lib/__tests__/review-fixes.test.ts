import { describe, expect, it } from "vitest";
import { PCT_TABLE } from "../speed-math";
import { computeSectionTimeTaken } from "../test-helpers";

describe("computeSectionTimeTaken (section-timed mocks)", () => {
  it("sums time used across timed sections instead of returning ~0", () => {
    const timers = { Reasoning: 900, Maths: 1200, English: 600 };
    const left = { Reasoning: 0, Maths: 300, English: 600 };
    // 900 + 900 + 0
    expect(computeSectionTimeTaken(timers, left)).toBe(1800);
  });

  it("treats unopened sections as unused and clamps bad values", () => {
    expect(computeSectionTimeTaken({ A: 600, B: 600 }, { A: 100 })).toBe(500);
    expect(computeSectionTimeTaken({ A: 600 }, { A: -50 })).toBe(600);
    expect(computeSectionTimeTaken({ A: 600 }, { A: 9999 })).toBe(0);
    expect(computeSectionTimeTaken({}, {})).toBe(0);
  });
});

describe("Speed Math percentage table", () => {
  it("every fraction maps to its correct percentage (rounded or truncated to 2dp)", () => {
    for (const [label, pctStr, n, d] of PCT_TABLE) {
      const shown = parseFloat(pctStr);
      const exact = (n / d) * 100;
      const rounded = Math.round(exact * 100) / 100;
      const truncated = Math.floor(exact * 100 + 1e-9) / 100;
      const ok = Math.abs(shown - rounded) < 1e-9 || Math.abs(shown - truncated) < 1e-9;
      expect(ok, `${label} shown as ${pctStr}, exact ${exact}`).toBe(true);
    }
  });

  it("fixes the 2/7 and 3/7 keys", () => {
    const row = (l: string) => PCT_TABLE.find((r) => r[0] === l)?.[1];
    expect(row("2/7")).toBe("28.57%");
    expect(row("3/7")).toBe("42.86%");
  });
});
