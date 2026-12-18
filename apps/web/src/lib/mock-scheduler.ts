/** Mock kinds used by the auto-scheduler. */
export type MockKind = "full" | "chapter" | "topic" | "sectional";

/** Flat catalog entry from getQuizLookupIndex(), narrowed to what classification needs. */
export type QuizIndexLike = { kind: "full" | "sec" | "sub" };

/** One linkable mock, built from the flat index or a tree node. */
export type MockCatalogEntry = {
  id: string;
  title: string;
  kind: MockKind;
  exam: string;
  board: string;
  attemptsKey: string;
  section: string;
  catalogPath: string;
  testUrl: string;
  qs: number;
  time: string;
  marks: number;
  isPaid: boolean;
  locked: boolean;
};

export type ScheduleInput = {
  startDate: string; // YYYY-MM-DD, local calendar date
  targetDate: string;
  daysOfWeek: number[]; // 0=Sun .. 6=Sat
  mix: Record<MockKind, number>;
  pool: MockCatalogEntry[];
  existing: string[]; // already-scheduled identity keys
  seed: string;
};

export type ScheduledMock = { date: string; entry: MockCatalogEntry };

/** Flat kind + optional tree path -> four user-facing kinds. */
export function classifyMock(e: QuizIndexLike, path = ""): MockKind {
  if (e.kind === "full") return "full";
  if (e.kind === "sec") return "sectional";
  return path.split("/").includes("topics") ? "topic" : "chapter";
}

/** Canonical test URL — exact param order from launchTest (MocksHubClient.tsx:609-653). */
export function buildMockTestUrl(e: MockCatalogEntry, pi = ""): string {
  const qs = new URLSearchParams();
  qs.set("id", e.id);
  qs.set("ak", e.attemptsKey);
  qs.set("b", e.board);
  qs.set("run", "cbt");
  if (e.section) qs.set("section", e.section);
  if (e.catalogPath) qs.set("p", e.catalogPath);
  if (pi) qs.set("pi", pi);
  return `/test?${qs.toString()}`;
}

/** Stable identity for a mock, including section and tree path. */
function identity(e: MockCatalogEntry): string {
  return `${e.id}|${e.section.toLowerCase()}|${e.catalogPath}`;
}

/** Deterministic string hash -> xorshift shuffle order. */
function seededShuffle<T>(items: T[], seed: string): T[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const rnd = () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return (h >>> 0) / 4294967296;
  };
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const KIND_ORDER: MockKind[] = ["full", "sectional", "chapter", "topic"];

/** Date arithmetic on local calendar dates (no UTC shift). */
function dateFrom(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d, 12); // noon avoids DST edge cases
}
function toISO(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * Distribute the daily mix over eligible dates. Fixed kind order per date;
 * never repeat an identity; skip exhausted pools. Pure — no writes.
 */
export function generateMockSchedule(input: ScheduleInput): ScheduledMock[] {
  const { mix, pool, existing, seed, daysOfWeek } = input;
  if (dateFrom(input.targetDate) < dateFrom(input.startDate)) return [];
  if (KIND_ORDER.every((k) => !(mix[k] > 0))) return [];

  const byKind = {} as Record<MockKind, MockCatalogEntry[]>;
  for (const k of KIND_ORDER) byKind[k] = seededShuffle(pool.filter((e) => e.kind === k), `${seed}|${k}`);

  const used = new Set(existing);
  const out: ScheduledMock[] = [];
  const d = dateFrom(input.startDate);
  const end = dateFrom(input.targetDate);
  while (d <= end) {
    if (daysOfWeek.includes(d.getDay())) {
      for (const k of KIND_ORDER) {
        for (let n = 0; n < (mix[k] || 0); n++) {
          const next = byKind[k].find((e) => !used.has(identity(e)));
          if (!next) break;
          used.add(identity(next));
          out.push({ date: toISO(d), entry: next });
        }
      }
    }
    d.setDate(d.getDate() + 1);
  }
  return out;
}
