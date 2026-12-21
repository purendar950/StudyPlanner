export interface TargetExamMatch {
  boardId: string;
  examSlug: string;
  displayLabel: string;
  keywords: string[];
}

const TARGET_EXAM_MAP: Record<string, TargetExamMatch> = {
  "SSC CGL": { boardId: "ssc", examSlug: "cgl", displayLabel: "SSC CGL", keywords: ["ssc cgl", "cgl"] },
  "SSC CHSL": { boardId: "ssc", examSlug: "chsl", displayLabel: "SSC CHSL", keywords: ["ssc chsl", "chsl"] },
  "SSC MTS": { boardId: "ssc", examSlug: "mts", displayLabel: "SSC MTS", keywords: ["ssc mts", "mts"] },
  "SSC GD Constable": { boardId: "ssc", examSlug: "gd", displayLabel: "SSC GD", keywords: ["ssc gd", "gd constable", "gd"] },
  "SSC CPO": { boardId: "ssc", examSlug: "cpo", displayLabel: "SSC CPO", keywords: ["ssc cpo", "cpo"] },
  "SSC Selection Post": {
    boardId: "ssc",
    examSlug: "selection-post",
    displayLabel: "SSC Phase",
    keywords: ["selection post", "selection-post", "phase"],
  },
  "RRB NTPC": { boardId: "railway", examSlug: "ntpcg", displayLabel: "RRB NTPC", keywords: ["rrb ntpc", "ntpc"] },
  "RRB Group D": { boardId: "railway", examSlug: "group-d", displayLabel: "RRB Group D", keywords: ["group d", "group-d"] },
  "RRB ALP / Technician": {
    boardId: "railway",
    examSlug: "alp",
    displayLabel: "RRB ALP",
    keywords: ["alp", "technician"],
  },
  "RRB JE": { boardId: "railway", examSlug: "rrb-je", displayLabel: "RRB JE", keywords: ["rrb je", "rrb-je", "junior engineer"] },
  "IBPS PO / Clerk": { boardId: "banking", examSlug: "ibps", displayLabel: "IBPS", keywords: ["ibps", "banking"] },
  "SBI PO / Clerk": { boardId: "banking", examSlug: "sbi", displayLabel: "SBI", keywords: ["sbi", "banking"] },
  "UPSC CSE": { boardId: "upsc", examSlug: "upsc", displayLabel: "UPSC", keywords: ["upsc", "cse", "ias"] },
  "State PSC / Police": {
    boardId: "up-police",
    examSlug: "cop",
    displayLabel: "State / Police",
    keywords: ["police", "state psc", "psc", "cop", "si", "constable"],
  },
  "Defence (NDA / CDS / AFCAT)": {
    boardId: "defence",
    examSlug: "nda",
    displayLabel: "Defence",
    keywords: ["nda", "cds", "afcat", "defence", "agniveer"],
  },
  "Teaching (CTET / TET)": {
    boardId: "teaching",
    examSlug: "ctet",
    displayLabel: "Teaching",
    keywords: ["ctet", "tet", "teaching", "dsssb", "kvs"],
  },
  "NEET / JEE": {
    boardId: "neet-jee",
    examSlug: "neet",
    displayLabel: "NEET / JEE",
    keywords: ["neet", "jee", "physics", "chemistry", "biology"],
  },
  "Other Competitive Exam": { boardId: "ssc", examSlug: "cgl", displayLabel: "General", keywords: [] },
};

export function resolveTargetExamProfile(targetExam?: string | null): TargetExamMatch | null {
  const clean = String(targetExam || "").trim();
  if (!clean) return null;
  if (TARGET_EXAM_MAP[clean]) return TARGET_EXAM_MAP[clean];
  const low = clean.toLowerCase();
  for (const [k, v] of Object.entries(TARGET_EXAM_MAP)) {
    if (k.toLowerCase() === low || v.keywords.some((kw) => low.includes(kw))) {
      return v;
    }
  }
  return {
    boardId: "",
    examSlug: "",
    displayLabel: clean,
    keywords: clean.toLowerCase().split(/\s+/).filter((w) => w.length >= 2),
  };
}

export function scoreTargetExamMatch(text: string, targetExam?: string | null): number {
  const match = resolveTargetExamProfile(targetExam);
  if (!match || !match.keywords.length) return 0;
  const low = String(text || "").toLowerCase();
  let best = 0;
  for (let i = 0; i < match.keywords.length; i++) {
    const kw = match.keywords[i];
    if (kw && low.includes(kw)) {
      best = Math.max(best, 10 - i);
    }
  }
  return best;
}
