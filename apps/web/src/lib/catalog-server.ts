import fs from "node:fs";
import path from "node:path";
import type { RawHubNode } from "./hub-engine";

const V2_DIR = path.join(process.cwd(), "src", "data", "v2");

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
  badge?: string;
  comingSoon?: boolean;
  examCount?: number;
}

export interface ServerBoardExamItem {
  id: string;
  title: string;
  subtitle: string;
  icon?: string;
  badge?: string;
  comingSoon?: boolean;
  src?: string;
  boardId?: string;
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
