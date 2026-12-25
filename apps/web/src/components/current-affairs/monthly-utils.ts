export type RawMonthItem = {
  uid?: string;
  weight?: number;
  date: string;
  summary: string;
  url: string;
};

export type RawMonthTopic = {
  id: string;
  name: string;
  count: number;
  desc?: string;
  items: RawMonthItem[];
};

export type RawMonthPdf = {
  label: string;
  url: string;
};

export type RawMonthData = {
  license?: string;
  month: string;
  total: number;
  topics: RawMonthTopic[];
  pdfs?: RawMonthPdf[];
  weekly?: { label: string; url: string }[];
};

export type TopicMeta = {
  slug: string;
  shortName: string;
  icon: string;
  defaultDesc: string;
  angles: [string, string];
};

export const TOPIC_META_MAP: Record<string, TopicMeta> = {
  polity: {
    slug: "polity",
    shortName: "Polity",
    icon: "⚖️",
    defaultDesc: "Bills and Acts by number and ministry, court rulings by bench and Article, elections by date and winner.",
    angles: [
      "Which Constitutional Article, Act, or bench is linked to this update?",
      "Which state, body, or threshold/limit was changed, and from which date?",
    ],
  },
  appointments: {
    slug: "appointments",
    shortName: "Appointments",
    icon: "🎖️",
    defaultDesc: "New holder, the post, the ordinal, and the previous holder (the usual exam trap).",
    angles: [
      "Who was appointed to this post, and whom did they succeed?",
      "What is the tenure, ordinal number, or first-ever milestone mentioned?",
    ],
  },
  economy: {
    slug: "economy",
    shortName: "Economy",
    icon: "💹",
    defaultDesc: "RBI decisions with rates and dates, budget and growth numbers, bank mergers and heads, trade deals by partner.",
    angles: [
      "What exact percentage, rate (bps), crore/billion figure, or base year is reported?",
      "Which regulator, bank, or partner country is involved?",
    ],
  },
  schemes: {
    slug: "schemes",
    shortName: "Schemes",
    icon: "📋",
    defaultDesc: "Ministry, launch date, target group, outlay; a ministry that sounds right is the trap.",
    angles: [
      "Which Union Ministry or State launched this scheme, and what is the financial outlay?",
      "Who is the target beneficiary group, and what is the milestone or deadline?",
    ],
  },
  "reports-indices": {
    slug: "reports-indices",
    shortName: "Reports",
    icon: "📊",
    defaultDesc: "Publisher, edition, India's rank, top country, what is measured, and India's previous rank.",
    angles: [
      "Which organisation published this report/index, and what is India's rank?",
      "Which country/city topped it, and how many countries/institutions were covered?",
    ],
  },
  international: {
    slug: "international",
    shortName: "International",
    icon: "🌐",
    defaultDesc: "Summit edition and host, visits and agreements, organisations with headquarters and new members.",
    angles: [
      "Which country or city hosted this summit/meeting, and who hosts the next edition?",
      "Which partner country signed the agreement/MoU, and what key declaration was adopted?",
    ],
  },
  "science-technology": {
    slug: "science-technology",
    shortName: "Sci-Tech",
    icon: "🚀",
    defaultDesc: "Mission, vehicle and flight number, launch site, payload; exercises by name, partner, edition and venue.",
    angles: [
      "Which agency (ISRO/DRDO/NASA), launch vehicle, or vessel/exercise is named?",
      "What is the edition, partner country, range/capacity, or test location?",
    ],
  },
  environment: {
    slug: "environment",
    shortName: "Environment",
    icon: "🌿",
    defaultDesc: "Protected area and state, species and IUCN status, Ramsar count, climate meeting and host.",
    angles: [
      "In which state, Tiger Reserve, National Park, or Ramsar site was this notified or found?",
      "What is the exact area (sq km), species name, or population figure?",
    ],
  },
  sports: {
    slug: "sports",
    shortName: "Sports",
    icon: "🏆",
    defaultDesc: "Edition, venue, winner and runner-up, India medal count, records and firsts.",
    angles: [
      "Who won and who finished runner-up, and at which venue was the tournament held?",
      "What was India's medal tally (Gold/Silver/Bronze) or historic record broken?",
    ],
  },
  "awards-honours": {
    slug: "awards-honours",
    shortName: "Awards",
    icon: "🏅",
    defaultDesc: "Award name, edition/year, winner and country/field, awarding body, and Indian connection.",
    angles: [
      "Who won this award/honour, and for which work, field, or contribution?",
      "Which institution confers the award, and what is the edition or prize milestone?",
    ],
  },
  "art-culture": {
    slug: "art-culture",
    shortName: "Culture",
    icon: "🪔",
    defaultDesc: "Festival/heritage site, state, UNESCO/GI tag status, anniversary or historical context.",
    angles: [
      "To which state or community does this festival, monument, or GI-tagged item belong?",
      "Which edition, anniversary, or heritage recognition was marked?",
    ],
  },
  "books-persons": {
    slug: "books-persons",
    shortName: "Persons",
    icon: "👤",
    defaultDesc: "Person in news, field/contribution, book title and author, or obituary milestone.",
    angles: [
      "Which field or historic achievement is this person or book associated with?",
      "What key title, post, or year is linked to the personality?",
    ],
  },
  "places-in-news": {
    slug: "places-in-news",
    shortName: "Places",
    icon: "📍",
    defaultDesc: "Exact state/country, river/mountain/corridor, strategic or infrastructure significance.",
    angles: [
      "Where is this place located (state/district/country), and why was it in the news?",
      "Which project, corridor, or border/geographical feature connects to it?",
    ],
  },
  "important-days": {
    slug: "important-days",
    shortName: "Days",
    icon: "📅",
    defaultDesc: "Exact date, official theme, founding anniversary, and organising ministry/UN body.",
    angles: [
      "On which exact date is this day observed, and what is the 2026 theme?",
      "Which anniversary/milestone or ministry/UN resolution is associated with it?",
    ],
  },
};

export function normalizeTopicSlug(id: string): string {
  return String(id || "").replace(/^t-/, "");
}

export function getTopicMeta(id: string): TopicMeta {
  const slug = normalizeTopicSlug(id);
  return (
    TOPIC_META_MAP[slug] || {
      slug,
      shortName: slug.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
      icon: "📰",
      defaultDesc: "Key facts, dates, institutions, and exam angles.",
      angles: [
        "Which institution, person, or place is central to this update?",
        "What exact date, figure, or milestone should be remembered?",
      ],
    }
  );
}

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function parseEditionDate(dateStr: string): Date | null {
  const m = String(dateStr || "").trim().match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (!m) return null;
  const monIdx = MONTHS_LONG.findIndex((x) => x.toLowerCase() === m[2].toLowerCase());
  const shortIdx = monIdx >= 0 ? monIdx : MONTHS_SHORT.findIndex((x) => x.toLowerCase() === m[2].slice(0, 3).toLowerCase());
  if (shortIdx < 0) return null;
  const dt = new Date(Number(m[3]), shortIdx, Number(m[1]));
  return Number.isNaN(dt.getTime()) ? null : dt;
}

export function toIsoDate(dt: Date): string {
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

/** Blackbook editions carry the previous day's news: 6 Dec edition -> News of Sat, 05 Dec 2026 */
export function getDateLabels(editionDateStr: string): {
  isoNews: string;
  shortNews: string;
  longNews: string;
  shortEdition: string;
} {
  const ed = parseEditionDate(editionDateStr);
  if (!ed) {
    return {
      isoNews: editionDateStr,
      shortNews: editionDateStr,
      longNews: editionDateStr,
      shortEdition: editionDateStr,
    };
  }
  const news = new Date(ed.getFullYear(), ed.getMonth(), ed.getDate() - 1);
  const ddNews = String(news.getDate()).padStart(2, "0");
  const monNews = MONTHS_SHORT[news.getMonth()];
  return {
    isoNews: toIsoDate(news),
    shortNews: `${news.getDate()} ${monNews}`,
    longNews: `${WEEKDAYS[news.getDay()]}, ${ddNews} ${monNews} ${news.getFullYear()}`,
    shortEdition: `${ed.getDate()} ${MONTHS_SHORT[ed.getMonth()]}`,
  };
}

export type ImportanceLevel = "A" | "B" | "C";

export function importanceOf(summary: string): {
  level: ImportanceLevel;
  times: 1 | 2 | 3;
  label: string;
} {
  if (summary.length > 260) return { level: "A", times: 3, label: "Must-know" };
  if (summary.length > 155) return { level: "B", times: 2, label: "Important" };
  return { level: "C", times: 1, label: "Good to know" };
}

export function escapeHtml(s: string): string {
  return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] || c));
}

/** Highlight numbers/dates/amounts (.kn) and key capitalized names/acronyms (.kw), matching Blackbook's hl() */
export function highlightTextHtml(text: string): string {
  let h = escapeHtml(text);
  h = h.replace(
    /(Rs\.?\s?[\d,.]+\s?(?:lakh\s)?(?:crore|lakh)?|₹\s?[\d,.]+\s?(?:lakh\s)?(?:crore|lakh)?|\$\s?[\d,.]+\s?(?:billion|million)?|\bUSD\s?[\d,.]+\s?(?:billion|million)?|\b\d{1,3}(?:,\d{2,3})+\b|\b\d+(?:\.\d+)?\s?(?:%|per cent|percent|kg|km|sq km|ppm|MW|GW|MTPA|bps|crore|lakh|metres|m)\b|\b\d+(?:st|nd|rd|th)\b|\b\d{1,2}\s(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|January|February|March|April|May|June|July|August|September|October|November|December)(?:\s\d{4})?\b|\b(?:19|20)\d{2}\b|\b\d+\b)/g,
    '<b class="kn">$1</b>'
  );
  h = h.replace(
    /(^|[^>\w])((?:[A-Z][a-zA-Z.'-]+|[A-Z]{2,})(?:\s(?:of\s|the\s|and\s)?(?:[A-Z][a-zA-Z.'-]+|[A-Z]{2,}))+)/g,
    (_m, a: string, b: string) => `${a}<b class="kw">${b}</b>`
  );
  return h;
}

const ABBREV_PROTECT_RE = /\b(Dr|Mr|Mrs|Ms|Prof|Gen|Lt|Maj|Col|Brig|Sqn|Wg|Cdr|Adm|St|No|Rs|approx|vs|etc|i\.e|e\.g)\./g;
const INITIAL_PROTECT_RE = /\b([A-Z])\.(?=[A-Z]\.|\s+[A-Z])/g;

export function splitFacts(summary: string): string[] {
  const clean = String(summary || "").trim();
  if (!clean) return [];
  // Protect decimals and common initials/abbreviations before splitting sentences/clauses
  const sentinel = "\u0000";
  const masked = clean
    .replace(/(\d)\.(\d)/g, `$1${sentinel}$2`)
    .replace(ABBREV_PROTECT_RE, `$1${sentinel}`)
    .replace(INITIAL_PROTECT_RE, `$1${sentinel}`);

  const rawParts = masked
    .split(/(?:\.\s+|;\s+)/)
    .map((p) => p.replace(new RegExp(sentinel, "g"), ".").trim())
    .filter(Boolean);

  if (rawParts.length >= 2) {
    return rawParts.map((p) => (/[.!?]$/.test(p) ? p : `${p}.`));
  }
  // Single sentence: break on parenthetical or colon/comma clauses when long so bullets stay scannable
  const clauses = clean
    .split(/(?<=[^0-9]),\s+(?=[A-Z]|which |where |including |outlay |target |theme |up |down |after |with )/)
    .map((c) => c.trim())
    .filter((c) => c.length > 12);
  if (clauses.length >= 2) {
    return clauses.map((p) => (/[.!?]$/.test(p) ? p : `${p}.`));
  }
  return [clean];
}

export function headlineOf(summary: string): string {
  const s = String(summary || "").trim();
  const colonIdx = s.indexOf(":");
  const semiIdx = s.indexOf(";");
  const cutCandidates = [colonIdx, semiIdx].filter((n) => n >= 24 && n <= 125);
  if (cutCandidates.length) {
    const cut = Math.min(...cutCandidates);
    return s.slice(0, cut).trim();
  }
  const firstClause = s.split(/(?<=[.!?])\s+(?=[A-Z])/)[0] || s;
  if (firstClause.length <= 135) return firstClause.replace(/\.$/, "");
  const trimmed = firstClause.slice(0, 128);
  const lastSpace = trimmed.lastIndexOf(" ");
  return (lastSpace > 60 ? trimmed.slice(0, lastSpace) : trimmed) + "…";
}

export function itemIdOf(monthKey: string, topicSlug: string, item: RawMonthItem, idxInTopic: number): string {
  const tail = item.url ? item.url.split("/").pop() : "";
  return `${monthKey}:${topicSlug}:${item.uid || tail || idxInTopic}`;
}

export type ReadingStyle = {
  bold: boolean;
  color: boolean;
  mark: boolean;
  under: boolean;
};

export const DEFAULT_STYLE: ReadingStyle = { bold: true, color: false, mark: false, under: false };

const READ_KEY = "sp_ca_monthly_read_v1";
const SAVED_KEY = "sp_ca_monthly_saved_v1";
const STYLE_KEY = "sp_ca_monthly_sty_v1";

export type SavedEntry = {
  id: string;
  monthKey: string;
  topicSlug: string;
  idxInTopic: number;
  date: string;
  summary: string;
  savedAt: number;
};

export function loadReadSet(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const parsed = JSON.parse(window.localStorage.getItem(READ_KEY) || "[]");
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function saveReadSet(set: Set<string>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(READ_KEY, JSON.stringify(Array.from(set)));
  } catch {}
}

export function loadSavedEntries(): SavedEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(SAVED_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter((x): x is SavedEntry => Boolean(x && typeof x.id === "string")) : [];
  } catch {
    return [];
  }
}

export function saveSavedEntries(list: SavedEntry[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SAVED_KEY, JSON.stringify(list));
  } catch {}
}

export function loadReadingStyle(): ReadingStyle {
  if (typeof window === "undefined") return DEFAULT_STYLE;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STYLE_KEY) || "null");
    if (!parsed || typeof parsed !== "object") return DEFAULT_STYLE;
    return {
      bold: parsed.bold !== false,
      color: Boolean(parsed.color),
      mark: Boolean(parsed.mark),
      under: Boolean(parsed.under),
    };
  } catch {
    return DEFAULT_STYLE;
  }
}

export function saveReadingStyle(style: ReadingStyle): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STYLE_KEY, JSON.stringify(style));
  } catch {}
}
