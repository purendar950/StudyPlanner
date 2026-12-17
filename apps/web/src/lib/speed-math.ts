export type TopicTone =
  | "blue"
  | "teal"
  | "emerald"
  | "amber"
  | "violet"
  | "rose";

export interface SpeedTopicItem {
  key: string;
  label: string;
  symbol: string;
  subtitle: string;
  tone: TopicTone;
}

export interface SpeedSection {
  id: string;
  name: string;
  items: SpeedTopicItem[];
}

export interface SpeedConfigField {
  key: string;
  label: string;
  defaultValue: number;
  min?: number;
  max?: number;
}

export type SpeedDifficulty = "Easy" | "Medium" | "Hard";
export type SpeedTargetMode = "Questions" | "1 min" | "2 min";
export type TrigAngleLevel = "simple" | "standard" | "bigger";

export interface MixedFractionPart {
  whole: number;
  num: number;
  den: number;
  suffix: string;
}

export interface SpeedQuestion {
  q: string;
  ans: string;
  hint: string;
  type: "num" | "mcq";
  choices?: string[];
  trigPad?: boolean;
  fraction?: boolean;
  allowNeg?: boolean;
  twoInputs?: boolean;
  product?: number;
  mixedParts?: {
    prefix: string;
    frac1: MixedFractionPart;
    frac2: MixedFractionPart;
    total: number;
  };
}

export type SpeedConfigMap = Record<string, number>;

export interface SpeedMathProgress {
  best: Record<string, number>;
  attempts: Record<string, number>;
  total: number;
  correct: number;
  totalTimeSec: number;
}

export const SPEED_SECTIONS: SpeedSection[] = [
  {
    id: "top-topics",
    name: "Top Topics",
    items: [
      { key: "squareroot", label: "Square Root", symbol: "√", subtitle: "Perfect squares root drill", tone: "blue" },
      { key: "cuberoot", label: "Cube Root", symbol: "∛", subtitle: "Fast cube root recall", tone: "emerald" },
      { key: "table", label: "Tables", symbol: "×", subtitle: "Type 1 · 2 · 3 factor drills", tone: "amber" },
      { key: "trig", label: "Trigonometry", symbol: "∿", subtitle: "sin · cos · tan angle values", tone: "teal" },
      { key: "percentage", label: "Percentage", symbol: "%", subtitle: "% ↔ fraction speed conversion", tone: "violet" },
      { key: "fraction", label: "Fraction", symbol: "½", subtitle: "Percentage to fraction MCQs", tone: "blue" },
      { key: "diadd", label: "DI Addition", symbol: "▤", subtitle: "3-digit data-interpretation sums", tone: "rose" },
      { key: "recallmix", label: "Quick Recall Workout", symbol: "⚡", subtitle: "Mixed speed recall sprint", tone: "amber" },
    ],
  },
  {
    id: "basics",
    name: "Basics",
    items: [
      { key: "addition", label: "Addition", symbol: "+", subtitle: "Digit or range addition", tone: "emerald" },
      { key: "subtraction", label: "Subtraction", symbol: "−", subtitle: "Digit or range subtraction", tone: "rose" },
      { key: "multiplication", label: "Multiplication", symbol: "×", subtitle: "Custom range product drills", tone: "blue" },
      { key: "division", label: "Division", symbol: "÷", subtitle: "Exact quotient speed practice", tone: "teal" },
      { key: "complexity", label: "Complexity", symbol: "≋", subtitle: "a × b + a quick factoring", tone: "violet" },
      { key: "basicmix", label: "Basics Workout", symbol: "⚡", subtitle: "All arithmetic basics mixed", tone: "amber" },
    ],
  },
  {
    id: "misc",
    name: "Miscellaneous",
    items: [
      { key: "simplify", label: "Simplification", symbol: "≈", subtitle: "BODMAS & mixed fraction %", tone: "rose" },
      { key: "series", label: "Number Series", symbol: "⋯", subtitle: "Arithmetic pattern next term", tone: "blue" },
      { key: "quadratic", label: "Quadratic Equation", symbol: "x²", subtitle: "Find larger root mentally", tone: "violet" },
      { key: "miscmix", label: "Miscellaneous Mix", symbol: "⚡", subtitle: "Simplification · Series · HCF", tone: "amber" },
      { key: "hcf", label: "HCF & LCM", symbol: "⊓", subtitle: "Fast common divisor detection", tone: "teal" },
      { key: "approx", label: "Approximation", symbol: "~", subtitle: "Nearest 10 estimation drill", tone: "emerald" },
    ],
  },
  {
    id: "quick-recall",
    name: "Quick Recall",
    items: [
      { key: "square", label: "Square", symbol: "x²", subtitle: "Custom range n² recall", tone: "violet" },
      { key: "cube", label: "Cube", symbol: "x³", subtitle: "Custom range n³ recall", tone: "blue" },
    ],
  },
  {
    id: "shortcuts",
    name: "Speed Shortcuts",
    items: [
      { key: "pyth", label: "Pythagorean Triples", symbol: "△", subtitle: "Instant hypotenuse triples", tone: "teal" },
      { key: "alpha", label: "Alphabets Number", symbol: "A", subtitle: "A=1..Z=26 & EJOTY recall", tone: "amber" },
      { key: "formula", label: "Algebra Identities", symbol: "∑", subtitle: "Essential exam expansions", tone: "emerald" },
    ],
  },
];

export const ALL_SPEED_TOPICS: SpeedTopicItem[] = SPEED_SECTIONS.flatMap((s) => s.items);

export const TOPIC_LABEL: Record<string, string> = Object.fromEntries(
  ALL_SPEED_TOPICS.map((item) => [item.key, item.label])
);

export const CFG_FIELDS: Record<string, SpeedConfigField[]> = {
  addition: [
    { key: "digits", label: "Number of Digits", defaultValue: 2, min: 1, max: 5 },
    { key: "from", label: "From", defaultValue: 10, min: 1, max: 9999 },
    { key: "to", label: "To", defaultValue: 99, min: 2, max: 99999 },
  ],
  subtraction: [
    { key: "digits", label: "Number of Digits", defaultValue: 2, min: 1, max: 5 },
    { key: "from", label: "From", defaultValue: 10, min: 1, max: 9999 },
    { key: "to", label: "To", defaultValue: 99, min: 2, max: 99999 },
  ],
  diadd: [{ key: "digits", label: "Number of Digits", defaultValue: 3, min: 2, max: 5 }],
  complexity: [{ key: "digits", label: "Number of Digits", defaultValue: 2, min: 1, max: 3 }],
  multiplication: [
    { key: "from1", label: "From", defaultValue: 2, min: 1, max: 99 },
    { key: "from2", label: "to", defaultValue: 15, min: 1, max: 99 },
    { key: "to1", label: "Multiplied By", defaultValue: 2, min: 1, max: 30 },
    { key: "to2", label: "to", defaultValue: 12, min: 1, max: 30 },
  ],
  table: [
    { key: "from1", label: "From", defaultValue: 2, min: 1, max: 50 },
    { key: "from2", label: "to", defaultValue: 15, min: 1, max: 50 },
    { key: "to1", label: "Multiplied By", defaultValue: 1, min: 1, max: 20 },
    { key: "to2", label: "to", defaultValue: 10, min: 1, max: 20 },
  ],
  square: [
    { key: "from", label: "From", defaultValue: 2, min: 1, max: 99 },
    { key: "to", label: "To", defaultValue: 30, min: 2, max: 100 },
  ],
  squareroot: [
    { key: "from", label: "From", defaultValue: 2, min: 1, max: 99 },
    { key: "to", label: "To", defaultValue: 30, min: 2, max: 100 },
  ],
  cube: [
    { key: "from", label: "From", defaultValue: 2, min: 1, max: 30 },
    { key: "to", label: "To", defaultValue: 15, min: 2, max: 40 },
  ],
  cuberoot: [
    { key: "from", label: "From", defaultValue: 2, min: 1, max: 30 },
    { key: "to", label: "To", defaultValue: 15, min: 2, max: 40 },
  ],
  alpha: [
    { key: "from", label: "From (1=A)", defaultValue: 1, min: 1, max: 26 },
    { key: "to", label: "To (26=Z)", defaultValue: 26, min: 1, max: 26 },
  ],
};

export const CHART_KEYS = new Set([
  "square",
  "squareroot",
  "cube",
  "cuberoot",
  "multiplication",
  "table",
  "percentage",
  "trig",
  "alpha",
  "pyth",
]);

export const PCT_TABLE: Array<[string, string, number, number]> = [
  ["1/2", "50%", 1, 2],
  ["1/3", "33.33%", 1, 3],
  ["2/3", "66.66%", 2, 3],
  ["1/4", "25%", 1, 4],
  ["3/4", "75%", 3, 4],
  ["1/5", "20%", 1, 5],
  ["2/5", "40%", 2, 5],
  ["3/5", "60%", 3, 5],
  ["4/5", "80%", 4, 5],
  ["1/6", "16.66%", 1, 6],
  ["5/6", "83.33%", 5, 6],
  ["1/7", "14.28%", 1, 7],
  ["2/7", "28.56%", 2, 7],
  ["3/7", "42.84%", 3, 7],
  ["4/7", "57.14%", 4, 7],
  ["5/7", "71.43%", 5, 7],
  ["1/8", "12.5%", 1, 8],
  ["3/8", "37.5%", 3, 8],
  ["5/8", "62.5%", 5, 8],
  ["7/8", "87.5%", 7, 8],
  ["1/9", "11.11%", 1, 9],
  ["2/9", "22.22%", 2, 9],
  ["4/9", "44.44%", 4, 9],
  ["5/9", "55.55%", 5, 9],
  ["1/10", "10%", 1, 10],
  ["3/10", "30%", 3, 10],
  ["1/11", "9.09%", 1, 11],
  ["2/11", "18.18%", 2, 11],
  ["3/11", "27.27%", 3, 11],
  ["4/11", "36.36%", 4, 11],
  ["5/11", "45.45%", 5, 11],
  ["7/11", "63.63%", 7, 11],
  ["1/12", "8.33%", 1, 12],
  ["5/12", "41.66%", 5, 12],
  ["11/12", "91.66%", 11, 12],
  ["1/14", "7.14%", 1, 14],
  ["3/14", "21.42%", 3, 14],
  ["1/16", "6.25%", 1, 16],
  ["7/16", "43.75%", 7, 16],
  ["9/16", "56.25%", 9, 16],
  ["1/40", "2.5%", 1, 40],
];

export const TRIG_VALUES_TABLE: Array<{
  deg: number;
  sin: string;
  cos: string;
  tan: string;
}> = [
  { deg: 0, sin: "0", cos: "1", tan: "0" },
  { deg: 30, sin: "1/2", cos: "√3/2", tan: "1/√3" },
  { deg: 45, sin: "1/√2", cos: "1/√2", tan: "1" },
  { deg: 60, sin: "√3/2", cos: "1/2", tan: "√3" },
  { deg: 90, sin: "1", cos: "0", tan: "Not Defined" },
  { deg: 120, sin: "√3/2", cos: "-1/2", tan: "-√3" },
  { deg: 135, sin: "1/√2", cos: "-1/√2", tan: "-1" },
  { deg: 150, sin: "1/2", cos: "-√3/2", tan: "-1/√3" },
  { deg: 180, sin: "0", cos: "-1", tan: "0" },
  { deg: 210, sin: "-1/2", cos: "-√3/2", tan: "1/√3" },
  { deg: 225, sin: "-1/√2", cos: "-1/√2", tan: "1" },
  { deg: 240, sin: "-√3/2", cos: "-1/2", tan: "√3" },
  { deg: 270, sin: "-1", cos: "0", tan: "Not Defined" },
  { deg: 300, sin: "-√3/2", cos: "1/2", tan: "-√3" },
  { deg: 315, sin: "-1/√2", cos: "1/√2", tan: "-1" },
  { deg: 330, sin: "-1/2", cos: "√3/2", tan: "-1/√3" },
  { deg: 360, sin: "0", cos: "1", tan: "0" },
];

export const PYTH_TRIPLES: Array<[number, number, number]> = [
  [3, 4, 5],
  [5, 12, 13],
  [8, 15, 17],
  [7, 24, 25],
  [9, 40, 41],
  [11, 60, 61],
  [12, 35, 37],
  [20, 21, 29],
  [6, 8, 10],
  [9, 12, 15],
  [10, 24, 26],
  [15, 20, 25],
];

export function randInt(a: number, b: number): number {
  const lo = Math.ceil(Math.min(a, b));
  const hi = Math.floor(Math.max(a, b));
  return Math.floor(Math.random() * (hi - lo + 1)) + lo;
}

function pick<T>(arr: T[]): T {
  return arr[randInt(0, arr.length - 1)];
}

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randInt(0, i);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildMcqChoices(ans: string, distractors: string[]): string[] {
  const unique = Array.from(new Set([ans, ...distractors.filter((d) => d && d !== ans)]));
  while (unique.length < 4) {
    const parsed = Number(ans);
    if (Number.isFinite(parsed)) {
      const candidate = String(parsed + randInt(-9, 9) || parsed + 3);
      if (!unique.includes(candidate)) unique.push(candidate);
    } else {
      unique.push(`${ans} `);
    }
  }
  return shuffle(unique.slice(0, 4));
}

export function getDefaultConfig(topicKey: string): SpeedConfigMap {
  const fields = CFG_FIELDS[topicKey] || [];
  const out: SpeedConfigMap = {};
  for (const f of fields) out[f.key] = f.defaultValue;
  return out;
}

export function applyDifficultyToConfig(
  cfg: SpeedConfigMap,
  diff: SpeedDifficulty
): SpeedConfigMap {
  const next = { ...cfg };
  if (diff === "Easy") {
    if (next.from !== undefined && next.to !== undefined) {
      next.to = Math.max(next.from, Math.min(next.to, next.from + 6));
    }
    if (next.digits) next.digits = Math.max(1, next.digits - 1);
    if (next.from2 !== undefined && next.from1 !== undefined) {
      next.from2 = Math.max(next.from1, Math.min(next.from2, next.from1 + 5));
    }
    if (next.to2 !== undefined) next.to2 = Math.min(next.to2, 8);
  } else if (diff === "Hard") {
    if (next.to !== undefined) next.to = next.to + 10;
    if (next.digits) next.digits = Math.min(5, next.digits + 1);
    if (next.from2 !== undefined) next.from2 = Math.min(50, next.from2 + 5);
    if (next.to2 !== undefined) next.to2 = Math.min(20, next.to2 + 5);
  }
  return next;
}

export function trigVal(fn: "sin" | "cos" | "tan", deg: number): string | null {
  const r = ((deg % 360) + 360) % 360;
  const map: Record<number, [string, string, string | null]> = {
    0: ["0", "1", "0"],
    30: ["1/2", "√3/2", "1/√3"],
    45: ["1/√2", "1/√2", "1"],
    60: ["√3/2", "1/2", "√3"],
    90: ["1", "0", null],
    120: ["√3/2", "-1/2", "-√3"],
    135: ["1/√2", "-1/√2", "-1"],
    150: ["1/2", "-√3/2", "-1/√3"],
    180: ["0", "-1", "0"],
    210: ["-1/2", "-√3/2", "1/√3"],
    225: ["-1/√2", "-1/√2", "1"],
    240: ["-√3/2", "-1/2", "√3"],
    270: ["-1", "0", null],
    300: ["-√3/2", "1/2", "-√3"],
    315: ["-1/√2", "1/√2", "-1"],
    330: ["-1/2", "√3/2", "-1/√3"],
  };
  const v = map[r];
  if (!v) return null;
  return v[fn === "sin" ? 0 : fn === "cos" ? 1 : 2];
}

function pctForward(): SpeedQuestion {
  const row = pick(PCT_TABLE);
  const k = randInt(2, 20);
  const nVal = row[3] * k;
  const v = row[2] * k;
  return {
    q: `${row[1]} of ${nVal} = ?`,
    ans: String(v),
    type: "num",
    hint: `${row[0]} × ${nVal} = ${v}`,
  };
}

function pctReverse(): SpeedQuestion {
  const row = pick(PCT_TABLE);
  return {
    q: `${row[0]} = ?`,
    ans: row[1],
    type: "mcq",
    choices: buildMcqChoices(
      row[1],
      PCT_TABLE.filter((x) => x[0] !== row[0]).map((x) => x[1])
    ),
    hint: `${row[0]} = ${row[1]}`,
  };
}

function pctToFraction(): SpeedQuestion {
  const row = pick(PCT_TABLE);
  return {
    q: `${row[1]} = ? (fraction)`,
    ans: row[0],
    type: "num",
    fraction: true,
    hint: `${row[1]} = ${row[0]}`,
  };
}

function pctCalc(): SpeedQuestion {
  const p = randInt(2, 99);
  const k = randInt(1, 10);
  const base = 100 * k;
  const v = p * k;
  return {
    q: `${p}% of ${base} = ?`,
    ans: String(v),
    type: "num",
    hint: `(${p}/100) × ${base} = ${v}`,
  };
}

function pctTerm() {
  for (let i = 0; i < 300; i++) {
    const d = pick([2, 3, 4, 5, 8, 17]);
    const m = randInt(4, 18);
    const n = randInt(1, d - 1);
    const N = pick([56, 100, 150, 153, 200, 300, 400, 900]);
    if (N % d !== 0) continue;
    const v = ((m * d + n) * (N / d)) / 100;
    if (Number.isInteger(v) && v >= 5 && v <= 120) return { m, n, d, N, v };
  }
  return { m: 12, n: 1, d: 2, N: 56, v: 7 };
}

function simplifyPatternA(easy: boolean): SpeedQuestion {
  const a = easy ? randInt(1, 20) : randInt(10, 90);
  const b = easy ? randInt(1, 20) : randInt(10, 90);
  const c = easy ? randInt(2, 6) : randInt(10, 90);
  const d = easy ? randInt(2, 5) : randInt(2, 9);
  const ans = a + b + c * d;
  return {
    q: `${a} + ${b} + ${c} × ${d} = ?`,
    ans: String(ans),
    type: "mcq",
    choices: buildMcqChoices(String(ans), [ans - 35, ans - 10, ans + 24].map(String)),
    hint: `BODMAS first: ${c} × ${d} = ${c * d}. Then ${a} + ${b} + ${c * d} = ${ans}`,
  };
}

function simplifyPatternB(hard: boolean): SpeedQuestion {
  const a = hard ? randInt(20, 60) : randInt(10, 30);
  const b = hard ? randInt(6, 15) : randInt(2, 12);
  const t1 = pctTerm();
  const t2 = pctTerm();
  const k = hard ? randInt(3, 12) : randInt(2, 9);
  const x = hard ? randInt(20, 45) : randInt(15, 30);
  const first = a * b;
  const second = t1.v;
  const third = t2.v * k;
  const total = first + second + third + x;
  const qText = `${a} × ${b} + ${t1.m} ${t1.n}/${t1.d}% of ${t1.N} + ${t2.m} ${t2.n}/${t2.d}% of ${t2.N} × ${k} + ? = ${total}`;
  return {
    q: qText,
    ans: String(x),
    type: "mcq",
    choices: buildMcqChoices(String(x), [x - 1, x + 4, x - 10].map(String)),
    mixedParts: {
      prefix: `${a} × ${b} + `,
      frac1: { whole: t1.m, num: t1.n, den: t1.d, suffix: `% of ${t1.N} + ` },
      frac2: { whole: t2.m, num: t2.n, den: t2.d, suffix: `% of ${t2.N} × ${k} + ? = ` },
      total,
    },
    hint: `BODMAS: ${a}×${b}=${first}; ${t1.m} ${t1.n}/${t1.d}% of ${t1.N}=${second}; ${t2.m} ${t2.n}/${t2.d}% of ${t2.N}×${k}=${third}. So ? = ${total} − ${first + second + third} = ${x}`,
  };
}

export interface GenerateOptions {
  cfg?: SpeedConfigMap;
  diff?: SpeedDifficulty;
  useRange?: boolean;
  tableType?: 1 | 2 | 3 | null;
  angleLevel?: TrigAngleLevel;
}

function getBounds(cfg: SpeedConfigMap, k1: string, k2: string, def1: number, def2: number): [number, number] {
  const v1 = Math.max(1, Number(cfg[k1] ?? def1));
  const v2 = Math.max(1, Number(cfg[k2] ?? def2));
  return [Math.min(v1, v2), Math.max(v1, v2)];
}

export function generateSpeedQuestion(
  topicKey: string,
  opts: GenerateOptions = {}
): SpeedQuestion {
  const cfg = opts.cfg ?? getDefaultConfig(topicKey);
  const diff = opts.diff ?? "Medium";
  const useRange = Boolean(opts.useRange);

  switch (topicKey) {
    case "addition": {
      let a: number;
      let b: number;
      if (useRange) {
        const [lo, hi] = getBounds(cfg, "from", "to", 10, 99);
        a = randInt(lo, hi);
        b = randInt(lo, hi);
      } else {
        const d = Math.max(1, Math.min(5, cfg.digits || 2));
        const lo = Math.pow(10, d - 1);
        const hi = Math.pow(10, d) - 1;
        a = randInt(lo, hi);
        b = randInt(lo, hi);
      }
      return { q: `${a} + ${b} = ?`, ans: String(a + b), type: "num", hint: `${a} + ${b} = ${a + b}` };
    }

    case "subtraction": {
      let a: number;
      let b: number;
      if (useRange) {
        const [lo, hi] = getBounds(cfg, "from", "to", 10, 99);
        a = randInt(lo, hi);
        b = randInt(lo, a);
      } else {
        const d = Math.max(1, Math.min(5, cfg.digits || 2));
        const lo = Math.pow(10, d - 1);
        const hi = Math.pow(10, d) - 1;
        a = randInt(lo, hi);
        b = randInt(lo, a);
      }
      return { q: `${a} − ${b} = ?`, ans: String(a - b), type: "num", hint: `${a} − ${b} = ${a - b}` };
    }

    case "multiplication":
    case "table": {
      // Fixed bug: honors configured from1..from2 & to1..to2 in both multiplication and table drills
      const [f1, f2] = getBounds(cfg, "from1", "from2", 2, 15);
      const [t1, t2] = getBounds(cfg, "to1", "to2", 1, 12);
      const a = randInt(f1, f2);
      const b = randInt(t1, t2);
      const p = a * b;
      const tMode = opts.tableType || 1;
      if (tMode === 2) {
        return { q: `${a} × ? = ${p}`, ans: String(b), type: "num", hint: `${p} ÷ ${a} = ${b}` };
      }
      if (tMode === 3) {
        return {
          q: `? × ? = ${p}`,
          ans: `${a}×${b}`,
          product: p,
          twoInputs: true,
          type: "num",
          hint: `Factors: ${a} × ${b} = ${p}`,
        };
      }
      return { q: `${a} × ${b} = ?`, ans: String(p), type: "num", hint: `${a} × ${b} = ${p}` };
    }

    case "division": {
      const hiDiv = diff === "Hard" ? 25 : diff === "Easy" ? 9 : 16;
      const hiQuot = diff === "Hard" ? 25 : diff === "Easy" ? 12 : 18;
      const b = randInt(2, hiDiv);
      const q = randInt(2, hiQuot);
      return { q: `${b * q} ÷ ${b} = ?`, ans: String(q), type: "num", hint: `${b} × ${q} = ${b * q}` };
    }

    case "square": {
      const [lo, hi] = getBounds(cfg, "from", "to", 2, 30);
      const n = randInt(lo, hi);
      return { q: `${n}² = ?`, ans: String(n * n), type: "num", hint: `${n} × ${n} = ${n * n}` };
    }

    case "squareroot": {
      const [lo, hi] = getBounds(cfg, "from", "to", 2, 30);
      const n = randInt(lo, hi);
      return { q: `√${n * n} = ?`, ans: String(n), type: "num", hint: `${n}² = ${n * n}` };
    }

    case "cube": {
      const [lo, hi] = getBounds(cfg, "from", "to", 2, 15);
      const n = randInt(lo, hi);
      return { q: `${n}³ = ?`, ans: String(n * n * n), type: "num", hint: `${n} × ${n} × ${n} = ${n * n * n}` };
    }

    case "cuberoot": {
      const [lo, hi] = getBounds(cfg, "from", "to", 2, 15);
      const n = randInt(lo, hi);
      return { q: `∛${n * n * n} = ?`, ans: String(n), type: "num", hint: `${n}³ = ${n * n * n}` };
    }

    case "trig": {
      const level = opts.angleLevel || "simple";
      const angles =
        level === "simple"
          ? [0, 30, 45, 60, 90]
          : level === "standard"
          ? [0, 30, 45, 60, 90, 120, 135, 150, 180, 210, 225, 240, 270, 300, 315, 330, 360]
          : [390, 420, 435, 450, 480, 510, 540, 630, 720, 750];
      const vals = ["0", "1", "-1", "1/2", "-1/2", "√3/2", "-√3/2", "1/√2", "-1/√2", "√3", "-√3", "1/√3", "-1/√3"];
      let fn: "sin" | "cos" | "tan" = "sin";
      let deg = 30;
      let val: string | null = "1/2";
      for (let i = 0; i < 60; i++) {
        fn = pick(["sin", "cos", "tan"]);
        deg = pick(angles);
        val = trigVal(fn, deg);
        if (val !== null) break;
      }
      const safeVal = val ?? "1/2";
      return {
        q: `${fn} ${deg}° = ?`,
        ans: safeVal,
        type: "mcq",
        trigPad: true,
        choices: buildMcqChoices(safeVal, vals),
        hint: `${fn} ${deg}° = ${safeVal}`,
      };
    }

    case "percentage":
      return pick([pctForward, pctReverse, pctToFraction, pctCalc])();

    case "fraction": {
      const pairs: Array<[string, string]> = [
        ["12.5%", "1/8"],
        ["25%", "1/4"],
        ["50%", "1/2"],
        ["20%", "1/5"],
        ["75%", "3/4"],
        ["33.33%", "1/3"],
        ["16.66%", "1/6"],
        ["14.28%", "1/7"],
      ];
      const picked = pick(pairs);
      return {
        q: `${picked[0]} = ?`,
        ans: picked[1],
        type: "mcq",
        choices: buildMcqChoices(picked[1], pairs.map((x) => x[1])),
        hint: `${picked[0]} = ${picked[1]}`,
      };
    }

    case "diadd": {
      const d = Math.max(2, Math.min(5, cfg.digits || 3));
      const lo = Math.pow(10, d - 1);
      const hi = Math.pow(10, d) - 1;
      const a = randInt(lo, hi);
      const b = randInt(lo, hi);
      return { q: `${a} + ${b} = ?`, ans: String(a + b), type: "num", hint: `${a} + ${b} = ${a + b}` };
    }

    case "complexity": {
      const d = Math.max(1, Math.min(3, cfg.digits || 2));
      const n = d === 1 ? randInt(3, 9) : d === 2 ? randInt(11, 35) : randInt(100, 199);
      const m = randInt(2, 9);
      return {
        q: `${n} × ${m} + ${n} = ?`,
        ans: String(n * m + n),
        type: "num",
        hint: `${n} × (${m} + 1) = ${n} × ${m + 1} = ${n * m + n}`,
      };
    }

    case "simplify": {
      if (diff === "Easy") return simplifyPatternA(true);
      if (diff === "Hard") return simplifyPatternB(true);
      return pick([() => simplifyPatternA(false), () => simplifyPatternB(false)])();
    }

    case "series": {
      const d = randInt(2, diff === "Hard" ? 13 : 8);
      const a = randInt(2, 15);
      return {
        q: `${a}, ${a + d}, ${a + 2 * d}, ${a + 3 * d}, ?`,
        ans: String(a + 4 * d),
        type: "num",
        hint: `Common difference +${d} → ${a + 3 * d} + ${d} = ${a + 4 * d}`,
      };
    }

    case "quadratic": {
      const a = randInt(1, diff === "Hard" ? 12 : 7);
      const b = randInt(1, diff === "Hard" ? 12 : 7);
      return {
        q: `x² − ${a + b}x + ${a * b} = 0 → larger root`,
        ans: String(Math.max(a, b)),
        type: "num",
        hint: `(x − ${a})(x − ${b}) = 0 → roots ${a}, ${b}`,
      };
    }

    case "hcf": {
      const g = randInt(2, diff === "Hard" ? 14 : 9);
      const aMult = randInt(2, 7);
      let bMult = randInt(3, 9);
      while (bMult % aMult === 0 || aMult % bMult === 0) {
        bMult++;
      }
      const a = g * aMult;
      const b = g * bMult;
      const gcd = (x: number, y: number): number => (y === 0 ? x : gcd(y, x % y));
      const realHcf = gcd(a, b);
      return {
        q: `HCF(${a}, ${b}) = ?`,
        ans: String(realHcf),
        type: "num",
        hint: `Both numbers share factor ${realHcf}`,
      };
    }

    case "approx": {
      const a = randInt(100, 999);
      const b = randInt(100, 999);
      const v = Math.round((a + b) / 10) * 10;
      return {
        q: `≈ ${a} + ${b} (nearest 10)`,
        ans: String(v),
        type: "num",
        hint: `Exact ${a + b} → rounded to nearest 10 = ${v}`,
      };
    }

    case "pyth": {
      const t = pick(PYTH_TRIPLES);
      return {
        q: `${t[0]}² + ${t[1]}² = c² → c = ?`,
        ans: String(t[2]),
        type: "num",
        hint: `Pythagorean triple (${t[0]}, ${t[1]}, ${t[2]})`,
      };
    }

    case "alpha": {
      const lo = Math.max(1, Math.min(26, Number(cfg.from ?? 1)));
      const hi = Math.max(lo, Math.min(26, Number(cfg.to ?? 26)));
      const n = randInt(lo, hi);
      const ch = String.fromCharCode(64 + n);
      return {
        q: `Alphabet position: ${ch} = ?`,
        ans: String(n),
        type: "num",
        hint: `EJOTY guide (E=5, J=10, O=15, T=20, Y=25) · ${ch} = ${n} (Reverse: ${27 - n})`,
      };
    }

    case "formula": {
      const formulas: Array<[string, string]> = [
        ["(a + b)²", "a² + 2ab + b²"],
        ["(a − b)²", "a² − 2ab + b²"],
        ["a² − b²", "(a + b)(a − b)"],
        ["(a + b)³", "a³ + 3a²b + 3ab² + b³"],
        ["a³ + b³", "(a + b)(a² − ab + b²)"],
      ];
      const item = pick(formulas);
      return {
        q: `${item[0]} = ?`,
        ans: item[1],
        type: "mcq",
        choices: buildMcqChoices(item[1], formulas.map((f) => f[1])),
        hint: `${item[0]} = ${item[1]}`,
      };
    }

    case "basicmix":
      return generateSpeedQuestion(
        pick(["addition", "subtraction", "multiplication", "division", "square", "squareroot"]),
        opts
      );

    case "recallmix":
      return generateSpeedQuestion(
        pick(["square", "squareroot", "cube", "cuberoot", "table", "trig", "percentage", "fraction"]),
        opts
      );

    case "miscmix":
      return generateSpeedQuestion(
        pick(["simplify", "series", "quadratic", "hcf", "approx"]),
        opts
      );

    default:
      return generateSpeedQuestion("addition", opts);
  }
}

export function previewQuestionText(topicKey: string, opts: GenerateOptions = {}): string {
  try {
    return generateSpeedQuestion(topicKey, opts).q;
  } catch {
    return "? + ? = ?";
  }
}

export function buildReferenceRows(key: string, cfg: SpeedConfigMap): string[] {
  const from = Math.max(1, Number(cfg.from ?? cfg.from1 ?? 2));
  const to = Math.max(from, Math.min(Number(cfg.to ?? 15), from + 29));
  if (key === "square") {
    return Array.from({ length: to - from + 1 }, (_, i) => `${from + i}² = ${(from + i) * (from + i)}`);
  }
  if (key === "squareroot") {
    return Array.from({ length: to - from + 1 }, (_, i) => `√${(from + i) * (from + i)} = ${from + i}`);
  }
  if (key === "cube") {
    const cap = Math.min(to, from + 19);
    return Array.from({ length: cap - from + 1 }, (_, i) => {
      const n = from + i;
      return `${n}³ = ${n * n * n}`;
    });
  }
  if (key === "cuberoot") {
    const cap = Math.min(to, from + 19);
    return Array.from({ length: cap - from + 1 }, (_, i) => {
      const n = from + i;
      return `∛${n * n * n} = ${n}`;
    });
  }
  if (key === "alpha") {
    return Array.from({ length: 26 }, (_, i) => `${String.fromCharCode(65 + i)} = ${i + 1} (Rev ${26 - i})`);
  }
  if (key === "pyth") {
    return PYTH_TRIPLES.map((t) => `${t[0]}² + ${t[1]}² = ${t[2]}²`);
  }
  if (key === "percentage") {
    return PCT_TABLE.map((x) => `${x[0]} = ${x[1]}`);
  }
  if (key === "trig") {
    return TRIG_VALUES_TABLE.map((r) => `${r.deg}°: sin ${r.sin} · cos ${r.cos} · tan ${r.tan}`);
  }
  return Array.from({ length: 10 }, (_, i) => `${from} × ${i + 1} = ${from * (i + 1)}`);
}

const DEFAULT_PROGRESS: SpeedMathProgress = {
  best: {},
  attempts: {},
  total: 0,
  correct: 0,
  totalTimeSec: 0,
};

function progressKey(username?: string): string {
  const safe = (username || "guest").trim().toLowerCase() || "guest";
  return `sp_calc_v1:${safe}`;
}

export function loadSpeedProgress(username?: string): SpeedMathProgress {
  if (typeof window === "undefined") return { ...DEFAULT_PROGRESS, best: {}, attempts: {} };
  try {
    const raw = localStorage.getItem(progressKey(username));
    if (!raw) return { ...DEFAULT_PROGRESS, best: {}, attempts: {} };
    const parsed = JSON.parse(raw) as Partial<SpeedMathProgress>;
    return {
      best: parsed.best && typeof parsed.best === "object" ? parsed.best : {},
      attempts: parsed.attempts && typeof parsed.attempts === "object" ? parsed.attempts : {},
      total: Number(parsed.total || 0),
      correct: Number(parsed.correct || 0),
      totalTimeSec: Number(parsed.totalTimeSec || 0),
    };
  } catch {
    return { ...DEFAULT_PROGRESS, best: {}, attempts: {} };
  }
}

export function saveSpeedProgress(prog: SpeedMathProgress, username?: string): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(progressKey(username), JSON.stringify(prog));
  } catch {
    // ignore storage quota errors
  }
}

let sharedAudioCtx: AudioContext | null = null;

export function playCalcBeep(kind: "ok" | "bad", enabled: boolean): void {
  if (!enabled || typeof window === "undefined") return;
  try {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    sharedAudioCtx = sharedAudioCtx || new Ctor();
    const osc = sharedAudioCtx.createOscillator();
    const gain = sharedAudioCtx.createGain();
    osc.connect(gain);
    gain.connect(sharedAudioCtx.destination);
    const t = sharedAudioCtx.currentTime;
    osc.frequency.setValueAtTime(kind === "bad" ? 220 : 660, t);
    if (kind === "ok") osc.frequency.setValueAtTime(880, t + 0.08);
    gain.gain.setValueAtTime(0.11, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.21);
    osc.start(t);
    osc.stop(t + 0.22);
  } catch {
    // ignore WebAudio restrictions
  }
}
