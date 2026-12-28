import fs from "node:fs";
import path from "node:path";
import type { RawHubNode } from "./hub-engine";

const V2_CANDIDATES = [
  path.join(process.cwd(), "src", "data", "v2"),
  path.resolve(process.cwd(), "..", "..", "b2-seed", "public", "catalog", "v2"),
];
const V2_DIR = V2_CANDIDATES.find((d) => fs.existsSync(d)) || V2_CANDIDATES[0];

function safeReadJson<T>(filename: string): T | null {
  try {
    const clean = path.basename(filename);
    if (!clean.endsWith(".json")) return null;
    const fp = path.join(V2_DIR, clean);
    if (!fs.existsSync(fp)) return null;
    return JSON.parse(fs.readFileSync(fp, "utf-8")) as T;
  } catch {
    return null;
  }
}

export interface ServerBoardSummary {
  id: string;
  title: string;
  subtitle: string;
  icon?: string;
  logo?: string;
  badge?: string;
  comingSoon?: boolean;
  hidden?: boolean;
  examCount?: number;
}

export interface ServerBoardExamItem {
  id: string;
  title: string;
  subtitle: string;
  icon?: string;
  badge?: string;
  comingSoon?: boolean;
  hidden?: boolean;
  src?: string;
  boardId?: string;
  paidOnly?: boolean;
}

export interface FeaturedCardItem {
  id: string;
  title: string;
  subtitle: string;
  icon?: string;
  badge?: string;
  href: string;
  tone?: string;
  comingSoon?: boolean;
  hidden?: boolean;
}

export interface ServerBoardCatalog {
  board: string;
  title: string;
  subtitle?: string;
  items: ServerBoardExamItem[];
}

export function readServerBoards(): {
  boards: ServerBoardSummary[];
  allExams: ServerBoardExamItem[];
} {
  const doc = safeReadJson<{ boards?: ServerBoardSummary[] }>("boards.json");
  const boards = doc?.boards || [];
  const allExams: ServerBoardExamItem[] = [];
  for (const b of boards) {
    if (b.comingSoon) continue;
    const bc = safeReadJson<ServerBoardCatalog>(`${b.id}.json`);
    if (bc?.items) {
      for (const it of bc.items) {
        allExams.push({ ...it, boardId: b.id });
      }
    }
  }
  return { boards, allExams };
}

export function readServerFeatured(): FeaturedCardItem[] | null {
  const doc = safeReadJson<{ cards?: FeaturedCardItem[] }>("featured-cards.json");
  return Array.isArray(doc?.cards) && doc.cards.length > 0 ? doc.cards : null;
}

export function readServerBoard(boardId: string): ServerBoardCatalog | null {
  const clean = boardId.toLowerCase().replace(/[^a-z0-9_-]/g, "") || "ssc";
  return safeReadJson<ServerBoardCatalog>(`${clean}.json`);
}

function findChildRaw(node: RawHubNode | null, seg: string): RawHubNode | null {
  if (!node?.children) return null;
  const arr = Array.isArray(node.children)
    ? node.children
    : Object.entries(node.children).map(([id, v]) => ({ id, ...v }));
  const lower = seg.toLowerCase();
  return (
    arr.find(
      (c) =>
        String(c.id || "").toLowerCase() === lower ||
        String(c.title || "").toLowerCase() === lower
    ) || null
  );
}

/** Preload all v2 JSON files needed for a /exams/mocks SSR request so zero loading spinner flashes. */
export function preloadServerMocksContext(
  exam: string,
  board: string,
  pIds: string[]
): {
  boardItemMeta: ServerBoardExamItem | null;
  preloadedNodes: Record<string, RawHubNode>;
} {
  const preloadedNodes: Record<string, RawHubNode> = {};
  const brd = readServerBoard(board);
  const boardItemMeta =
    brd?.items?.find((it) => it.id.toLowerCase() === exam.toLowerCase()) || null;

  const rootSrc = (boardItemMeta?.src || `${exam}-data.json`).replace(/^v2\//, "");
  const rootRaw = safeReadJson<RawHubNode>(rootSrc);
  if (!rootRaw) return { boardItemMeta, preloadedNodes };
  preloadedNodes[rootSrc] = rootRaw;

  // Walk down pIds (+ 1 auto-chip level if needed) and include any lazy "src" files
  let cur: RawHubNode | null = rootRaw;
  for (const seg of pIds) {
    const child = findChildRaw(cur, seg);
    if (!child) break;
    if (child.src) {
      const cSrc = child.src.replace(/^v2\//, "");
      const loaded = safeReadJson<RawHubNode>(cSrc);
      if (loaded) {
        preloadedNodes[cSrc] = loaded;
        cur = loaded;
        continue;
      }
    }
    cur = child;
  }

  // If cur uses view === "chips", preload first selectable child chain too
  let guard = 0;
  while (cur && cur.view === "chips" && guard++ < 6) {
    const arr: RawHubNode[] = Array.isArray(cur.children)
      ? cur.children
      : cur.children && typeof cur.children === "object"
        ? Object.entries(cur.children).map(([id, v]) => ({ id, ...v }))
        : [];
    const first: RawHubNode | undefined = arr.find((c) => !c.comingSoon && !c.hidden) || arr[0];
    if (!first) break;
    if (first.src) {
      const fSrc = first.src.replace(/^v2\//, "");
      const loaded = safeReadJson<RawHubNode>(fSrc);
      if (loaded) {
        preloadedNodes[fSrc] = loaded;
        cur = loaded;
        continue;
      }
    }
    cur = first;
  }

  return { boardItemMeta, preloadedNodes };
}

export interface QuizIndexEntry {
  id: string;
  title: string;
  exam: string;
  examName: string;
  board: string;
  kind: "full" | "sec" | "sub";
  qs: number;
  time: string;
  marks: number;
  cutoff?: number;
  isPaid: boolean;
  testUrl: string;
}

export interface AdminCatalogTestRow {
  id: string;
  title: string;
  exam: string;
  examName: string;
  board: string;
  kind: "full" | "sub";
  qs: number;
  marks: number;
  isPaid: boolean;
  parts: number;
  srcFile: string;
  testUrl: string;
}

function collectV2Tests(): {
  index: Record<string, QuizIndexEntry>;
  adminTests: AdminCatalogTestRow[];
} {
  const index: Record<string, QuizIndexEntry> = {};
  const adminMap = new Map<string, AdminCatalogTestRow>();
  const { allExams } = readServerBoards();
  const visitedFiles = new Set<string>();

  const registerItem = (
    id: string,
    title: string,
    exam: string,
    examName: string,
    board: string,
    kind: "full" | "sec" | "sub",
    qs: number,
    time: string,
    marks: number,
    isPaid: boolean,
    testUrl: string,
    cutoff?: number
  ) => {
    if (!id) return;
    const withBoard = testUrl.includes("&b=") ? testUrl : `${testUrl}&b=${encodeURIComponent(board)}`;
    index[id] = { id, title, exam, examName, board, kind, qs, time, marks, cutoff, isPaid, testUrl: withBoard };
  };

  const registerAdminPrimary = (
    id: string,
    title: string,
    exam: string,
    examName: string,
    board: string,
    kind: "full" | "sub",
    qs: number,
    marks: number,
    isPaid: boolean,
    parts: number,
    srcFile: string,
    testUrl: string
  ) => {
    if (!id || adminMap.has(id)) return;
    adminMap.set(id, { id, title, exam, examName, board, kind, qs, marks, isPaid, parts, srcFile, testUrl });
  };

  const walkNode = (
    node: RawHubNode | null,
    exam: string,
    examName: string,
    board: string,
    parentCfg: Record<string, unknown>,
    currentFile: string
  ) => {
    if (!node || typeof node !== "object") return;
    const cfg = { ...parentCfg, ...((node.config as Record<string, unknown>) || {}) };

    const addRawList = (itemsRaw: unknown, kind: "full" | "sec" | "sub") => {
      const arr = Array.isArray(itemsRaw) ? itemsRaw : itemsRaw ? [itemsRaw] : [];
      for (const raw of arr as Array<Record<string, unknown>>) {
        if (!raw || typeof raw !== "object") continue;
        const marksPerQ = Number(cfg.marksPerQ ?? 2);
        const timePerQ = Number(cfg.timePerQ ?? 0.72);
        if (raw.totalQs != null || raw.parts) {
          const baseId = String(raw.commonId || raw.baseId || raw.id || "topic");
          const baseTitle = String(raw.title || baseId);
          const partQs = Number(cfg.partQs || 25);
          const totalQs = Number(raw.totalQs || 0);
          const partsSpec: Array<number | Record<string, unknown>> = Array.isArray(raw.parts)
            ? (raw.parts as Array<number | Record<string, unknown>>)
            : (() => {
                if (totalQs <= 0) return [];
                const cnt = Math.floor(totalQs / partQs);
                const rem = totalQs % partQs;
                if (rem === 0) return Array(cnt).fill(partQs);
                if (cfg.mergeLast && rem < Number(cfg.mergeThreshold || 10) && cnt >= 1) {
                  return [...Array(cnt - 1).fill(partQs), partQs + rem];
                }
                return [...Array(cnt).fill(partQs), rem];
              })();

          let sumQs = 0;
          let sumMarks = 0;
          partsSpec.forEach((spec, idx) => {
            const pNum = idx + 1;
            const isObj = typeof spec === "object" && spec !== null;
            const pQs = isObj ? Number((spec as Record<string, unknown>).qs || partQs) : Number(spec || 0);
            const pMarks = isObj && (spec as Record<string, unknown>).marks != null
              ? Number((spec as Record<string, unknown>).marks)
              : pQs * marksPerQ;
            const pTime = isObj && (spec as Record<string, unknown>).time
              ? String((spec as Record<string, unknown>).time)
              : `${Math.max(1, Math.round(pQs * timePerQ))} Min`;
            sumQs += pQs;
            sumMarks += pMarks;
            const suffix = String(cfg.partSuffixTitle || " - Part ");
            const effId = `${baseId}-part-${pNum}`;
            const pPaid = isObj && (spec as Record<string, unknown>).type
              ? (spec as Record<string, unknown>).type === "paid"
              : raw.freeParts != null && pNum > Number(cfg.freeParts ?? raw.freeParts)
                ? true
                : raw.type === "paid";
            registerItem(
              effId,
              `${baseTitle}${suffix}${pNum}`,
              exam,
              examName,
              board,
              "sub",
              pQs,
              pTime,
              pMarks,
              Boolean(pPaid),
              `/test?id=${encodeURIComponent(baseId)}&section=${encodeURIComponent(`PART-${pNum}`)}&run=practice`,
              typeof raw.cutoff === "number" ? raw.cutoff : undefined
            );
          });

          if (partsSpec.length > 0) {
            registerAdminPrimary(
              baseId,
              baseTitle,
              exam,
              examName,
              board,
              "sub",
              sumQs,
              sumMarks,
              raw.type === "paid",
              partsSpec.length,
              currentFile,
              `/test?id=${encodeURIComponent(baseId)}&section=PART-1&run=practice`
            );
          }
          continue;
        }

        const id = String(raw.id || raw.linkStr || "");
        if (!id) continue;
        const title = String(raw.title || id);
        const qs = Number(raw.qs || 0);
        const marks = Number(raw.marks || qs * marksPerQ);
        const time = String(raw.time || "15 Min");
        const isPaid = raw.type === "paid";
        const secArg = raw.section ? `&section=${encodeURIComponent(String(raw.section))}` : "";
        const tUrl = `/test?id=${encodeURIComponent(id)}${secArg}&run=${kind === "sub" ? "practice" : "cbt"}`;
        registerItem(
          id,
          title,
          exam,
          examName,
          board,
          kind,
          qs,
          time,
          marks,
          isPaid,
          tUrl,
          typeof raw.cutoff === "number" ? raw.cutoff : undefined
        );
        registerAdminPrimary(
          id,
          title,
          exam,
          examName,
          board,
          kind === "full" ? "full" : "sub",
          qs,
          marks,
          isPaid,
          1,
          currentFile,
          tUrl
        );

        const secs = (Array.isArray(raw.sections) ? raw.sections : Array.isArray(cfg.sections) ? cfg.sections : []) as Array<Record<string, unknown>>;
        if (kind === "full" && !raw.no_sectional && secs.length) {
          for (const sc of secs) {
            const bName = String(sc.backendName || sc.name || "");
            if (!bName) continue;
            const secSlug = bName.replace(/\s+/g, "").toLowerCase();
            const secId = `${id}-${secSlug}`;
            registerItem(
              secId,
              `${title} (${String(sc.name || bName)})`,
              exam,
              examName,
              board,
              "sec",
              Number(sc.qs || 25),
              String(sc.time || "15 Min"),
              Number(sc.marks || Number(sc.qs || 25) * marksPerQ),
              isPaid,
              `/test?id=${encodeURIComponent(id)}&section=${encodeURIComponent(bName)}&run=cbt`,
              typeof sc.cutoff === "number" ? sc.cutoff : undefined
            );
          }
        }
      }
    };

    const rawAny = node as unknown as Record<string, unknown>;
    if (rawAny.full_mocks) addRawList(rawAny.full_mocks, "full");
    if (rawAny.sectional_mocks) addRawList(rawAny.sectional_mocks, "sec");
    if (rawAny.subject_tests) addRawList(rawAny.subject_tests, "sub");
    if (rawAny.items != null) {
      const k = rawAny.kind === "full" ? "full" : rawAny.kind === "sectional" ? "sec" : "sub";
      addRawList(rawAny.items, k);
    }
    if (Array.isArray(rawAny.lists)) {
      for (const l of rawAny.lists as Array<Record<string, unknown>>) {
        const k = l.kind === "sectional" ? "sec" : l.kind === "subject" ? "sub" : "full";
        if (l.items) addRawList(l.items, k);
      }
    } else if (rawAny.lists && typeof rawAny.lists === "object") {
      for (const [lk, lv] of Object.entries(rawAny.lists as Record<string, unknown>)) {
        if (Array.isArray(lv)) {
          const k = lk.includes("sec") ? "sec" : lk.includes("sub") ? "sub" : "full";
          addRawList(lv, k);
        } else if (lv && typeof lv === "object") {
          const obj = lv as Record<string, unknown>;
          const k = obj.kind === "sectional" ? "sec" : obj.kind === "subject" ? "sub" : lk.includes("sub") ? "sub" : "full";
          if (obj.items) addRawList(obj.items, k);
        }
      }
    }

    const kids = Array.isArray(node.children)
      ? node.children
      : node.children && typeof node.children === "object"
        ? Object.values(node.children)
        : [];
    for (const ch of kids as RawHubNode[]) {
      if (ch.src) {
        const cleanSrc = String(ch.src).replace(/^v2\//, "");
        if (!visitedFiles.has(cleanSrc)) {
          visitedFiles.add(cleanSrc);
          const loaded = safeReadJson<RawHubNode>(cleanSrc);
          if (loaded) walkNode(loaded, exam, examName, board, cfg, cleanSrc);
        }
      }
      walkNode(ch, exam, examName, board, cfg, currentFile);
    }
  };

  for (const ex of allExams) {
    const src = (ex.src || `${ex.id}-data.json`).replace(/^v2\//, "");
    if (!visitedFiles.has(src)) {
      visitedFiles.add(src);
      const raw = safeReadJson<RawHubNode>(src);
      if (raw) walkNode(raw, ex.id.toLowerCase(), ex.title, ex.boardId || "ssc", {}, src);
    }
  }

  return { index, adminTests: Array.from(adminMap.values()) };
}

/** Build a compact quiz_id -> metadata lookup map across all v2 catalog JSON files for SSR /attempts. */
export function getQuizLookupIndex(): Record<string, QuizIndexEntry> {
  return collectV2Tests().index;
}

/** Build deduplicated primary exam/test list across all v2 JSONs for /admin Explorer. */
export function getAdminCatalogTests(): AdminCatalogTestRow[] {
  return collectV2Tests().adminTests;
}
