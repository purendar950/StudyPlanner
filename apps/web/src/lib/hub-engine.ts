"use client";

import { apiJson } from "./api";
import { loadBoardNodesBundle } from "./catalog-bundles";
import { spStore } from "./sp-store";

export interface HubSectionDef {
  id: string;
  name: string;
  backendName: string;
  qs?: number;
  time?: string;
  marks?: number;
  cutoff?: number;
}

export interface HubConfig {
  partQs?: number;
  marksPerQ?: number;
  timePerQ?: number;
  mergeLast?: boolean;
  mergeThreshold?: number;
  partSuffixId?: string;
  partSuffixLink?: string;
  partSuffixTitle?: string;
  sections?: HubSectionDef[];
  [key: string]: unknown;
}

export interface RawMockItem {
  id: string;
  title?: string;
  linkStr?: string;
  type?: "free" | "paid";
  isDemo?: boolean;
  manualType?: boolean;
  releaseDate?: string;
  qs?: number;
  time?: string;
  marks?: number;
  cutoff?: number;
  pkg?: string | string[];
  no_sectional?: boolean;
  sections?: boolean | HubSectionDef[];
  section?: string;
  // compact topic fields
  commonId?: string;
  baseId?: string;
  totalQs?: number;
  parts?: Array<number | { qs?: number; time?: string; marks?: number; type?: "free" | "paid" }>;
  timePerPart?: string;
  freeParts?: number;
}

export interface RawListEntry {
  key?: string;
  id?: string;
  label?: string;
  kind?: "full" | "sectional" | "subject";
  items?: RawMockItem[] | RawMockItem;
  sections?: HubSectionDef[];
}

export interface HubList {
  key: string;
  label: string;
  kind: "full" | "sectional" | "subject";
  items: NormalizedMockItem[];
  sections?: HubSectionDef[];
}

export interface NormalizedMockItem {
  id: string;
  originalId: string;
  sectionParam: string;
  title: string;
  type: "free" | "paid";
  isDemo?: boolean;
  qs: number;
  time: string;
  marks: number;
  kind: "full" | "sectional" | "subject";
  section?: string;
  cutoff?: number;
  releaseDate?: string;
  pkg?: string | string[];
  no_sectional?: boolean;
  sections?: boolean | HubSectionDef[];
}

export interface HubSectionGroup {
  id: string;
  name: string;
  backendName: string;
  items: NormalizedMockItem[];
  count: number;
}

export interface HubTab {
  key: string;
  label: string;
  kind: "full" | "sectional" | "subject";
  items: NormalizedMockItem[];
  sections?: HubSectionGroup[];
  total: number;
}

export interface HubNode {
  id: string;
  title: string;
  description?: string;
  subtitle?: string;
  badge?: string;
  icon?: string;
  meta?: string;
  unit?: string;
  view?: "cards" | "chips";
  intro?: string;
  introSub?: string;
  pageTitle?: string;
  attemptsKey?: string;
  pkg?: string | string[];
  comingSoon?: boolean;
  hidden?: boolean;
  src?: string;
  count?: number;
  config: HubConfig;
  parent: HubNode | null;
  children: HubNode[];
  lists: HubList[];
  loaded: boolean;
}

export interface RawHubNode {
  id?: string;
  title?: string;
  description?: string;
  subtitle?: string;
  badge?: string;
  icon?: string;
  meta?: string;
  unit?: string;
  view?: "cards" | "chips";
  intro?: string;
  introSub?: string;
  pageTitle?: string;
  attemptsKey?: string;
  pkg?: string | string[];
  comingSoon?: boolean;
  hidden?: boolean;
  src?: string;
  count?: number;
  config?: HubConfig;
  children?: RawHubNode[] | Record<string, RawHubNode>;
  lists?: Record<string, RawListEntry | RawMockItem[]> | RawListEntry[];
  items?: RawMockItem[] | RawMockItem;
  kind?: "full" | "sectional" | "subject";
  itemsLabel?: string;
}

const NODE_CACHE_PREFIX = "sp_hub_v2:";
const NODE_TTL_MS = 15 * 60 * 1000;
const nodeMemoryCache = new Map<string, RawHubNode>();

export const FREE_DEMO_LIMIT = 2;

export function isExemptFreeExam(idOrSrc?: string): boolean {
  const clean = String(idOrSrc || "")
    .toLowerCase()
    .replace(/^v2\//, "")
    .replace(/\.json$/, "");
  return (
    clean === "vocab" ||
    clean === "vocab-data" ||
    clean === "vocab-matrix" ||
    clean === "atoz-v" ||
    clean === "atoz-v-data" ||
    clean === "current-affairs" ||
    clean === "current-affairs-data" ||
    clean.startsWith("ssc-vocab") ||
    clean.startsWith("current-affairs")
  );
}

function isNodeExempt(node: HubNode): boolean {
  let cur: HubNode | null = node;
  while (cur) {
    // A nested topic called "current-affairs" can belong to a paid exam.
    if ((!cur.parent && isExemptFreeExam(cur.id)) || isExemptFreeExam(cur.src)) return true;
    cur = cur.parent;
  }
  return false;
}

const ACRO = new Set([
  "SSC", "CGL", "CHSL", "MTS", "CPO", "GD", "PYQ", "PYQS", "RRB", "NTPC", "ALP", "UG", "JE",
  "CBT", "RPF", "SI", "IB", "ACIO", "DSSSB", "ASO", "JJA", "TGT", "PGT", "PRT", "II", "III",
]);

export function prettyTitle(t: string): string {
  return String(t || "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[A-Za-z]+/g, (w) => {
      const u = w.toUpperCase();
      if (ACRO.has(u)) return u;
      return w === u || w === w.toLowerCase() ? u.charAt(0) + u.slice(1).toLowerCase() : w;
    });
}

function titleFromId(id: string): string {
  const t = id.match(/^tier(\d+)$/i);
  if (t) {
    const roman = ["I", "II", "III", "IV", "V"];
    return `Tier ${roman[Number(t[1]) - 1] || t[1]}`;
  }
  return prettyTitle(id.replace(/[-_]+/g, " ")) || id;
}

function isCompact(v: unknown): boolean {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return o.commonId != null || o.baseId != null || o.totalQs != null || o.parts != null;
}

function inferPkgFromExamId(idOrSrc?: string): string {
  const low = String(idOrSrc || "").toLowerCase();
  if (isExemptFreeExam(low)) return "";
  if (low.includes("cop") || low.includes("computer")) return "cop";
  if (low.includes("rrb") || low.includes("ntpc") || low.includes("alp") || low.includes("group-d") || low.includes("railway")) return "rrb";
  if (low.includes("dsssb")) return "dsssb";
  if (/(^|[-_])ib($|[-_])/.test(low)) return "ib";
  return "ssc";
}

export function expandCompact(compact: RawMockItem, cfg: HubConfig, exemptParent = false): NormalizedMockItem[] {
  const baseId = String(compact.id || compact.commonId || compact.baseId || "");
  const baseTitle = String(compact.title || baseId);
  const marksPerQ = Number(cfg.marksPerQ ?? 2) || 2;
  const partQs = Number(cfg.partQs ?? 25) || 25;
  const totalQs = Number(compact.totalQs ?? 0) || 0;
  const mergeLast = Boolean(cfg.mergeLast);
  const mergeThreshold = Number(cfg.mergeThreshold ?? 15) || 15;
  const suffixTitle = cfg.partSuffixTitle ?? " PART-";
  const timePerQ = Number(cfg.timePerQ ?? 0.6) || 0.6;
  const defaultType: "free" | "paid" = compact.type === "paid" ? "paid" : "free";

  let partCounts: Array<number | { qs?: number; time?: string; marks?: number; type?: "free" | "paid" }> = [];
  if (Array.isArray(compact.parts) && compact.parts.length > 0) {
    partCounts = compact.parts;
  } else if (totalQs <= partQs) {
    partCounts = [totalQs];
  } else {
    const count = Math.floor(totalQs / partQs);
    const rem = totalQs % partQs;
    if (rem === 0) {
      partCounts = Array(count).fill(partQs);
    } else if (mergeLast && rem < mergeThreshold && count >= 1) {
      partCounts = [...Array(count - 1).fill(partQs), partQs + rem];
    } else {
      partCounts = [...Array(count).fill(partQs), rem];
    }
  }

  const exempt =
    exemptParent ||
    (compact.id ? isExemptFreeExam(compact.id) || compact.id.toUpperCase().startsWith("SSC-VOCAB") : false);
  const effectiveFreeParts = exempt
    ? partCounts.length
    : compact.freeParts != null
      ? Number(compact.freeParts)
      : FREE_DEMO_LIMIT;

  return partCounts.map((spec, idx) => {
    const isO = typeof spec === "object" && spec !== null;
    const qs = isO ? Number(spec.qs || partQs) : Number(spec || 0);
    const partNum = idx + 1;
    const partName = `PART-${partNum}`;
    const time =
      isO && spec.time
        ? spec.time
        : compact.timePerPart && qs === partQs
          ? compact.timePerPart
          : `${Math.max(1, Math.round(qs * timePerQ))} Min`;
    const pType: "free" | "paid" = exempt
      ? "free"
      : compact.manualType
        ? (isO && spec.type ? spec.type : partNum > effectiveFreeParts ? "paid" : defaultType)
        : partNum <= effectiveFreeParts
          ? "free"
          : "paid";
    const marks = isO && spec.marks != null ? Number(spec.marks) : qs * marksPerQ;

    return {
      id: `${baseId}-part-${partNum}`,
      originalId: baseId,
      sectionParam: partName,
      title: `${baseTitle}${suffixTitle}${partNum}`,
      type: pType,
      isDemo: !exempt && partCounts.length > effectiveFreeParts && pType === "free",
      qs,
      time,
      marks,
      kind: "subject",
      cutoff: compact.cutoff,
      releaseDate: compact.releaseDate || "",
      pkg: compact.pkg,
    };
  });
}

export function effectiveCfg(node: HubNode): HubConfig {
  const chain: HubNode[] = [];
  let cur: HubNode | null = node;
  while (cur) {
    chain.unshift(cur);
    cur = cur.parent;
  }
  const merged: HubConfig = {};
  for (const n of chain) {
    if (n.config) Object.assign(merged, n.config);
  }
  return merged;
}

export function nearestField<K extends keyof HubNode>(node: HubNode, field: K): HubNode[K] | undefined {
  let cur: HubNode | null = node;
  while (cur) {
    const val = cur[field];
    if (val != null && val !== "") return val;
    cur = cur.parent;
  }
  return undefined;
}

function normalizePlainItem(it: RawMockItem, kind: "full" | "sectional" | "subject"): NormalizedMockItem {
  const id = String(it.id || it.linkStr || "mock");
  return {
    id,
    originalId: id,
    sectionParam: "",
    title: String(it.title || id),
    type: it.type === "paid" ? "paid" : "free",
    isDemo: Boolean(it.isDemo),
    qs: Number(it.qs || 0),
    time: String(it.time || "15 Min"),
    marks: Number(it.marks || 0),
    kind,
    section: it.section,
    cutoff: it.cutoff,
    releaseDate: it.releaseDate,
    pkg: it.pkg,
    no_sectional: it.no_sectional,
    sections: it.sections,
  };
}

function addList(node: HubNode, key: string, rawList: RawListEntry, cfg: HubConfig) {
  const kind: "full" | "sectional" | "subject" =
    rawList.kind ||
    (/sectional/i.test(key) ? "sectional" : /full/i.test(key) ? "full" : "subject");

  const items: NormalizedMockItem[] = [];
  const src = rawList.items;
  const exempt = isNodeExempt(node);
  if (Array.isArray(src)) {
    const hasCompact = src.some((x) => isCompact(x));
    src.forEach((it, idx) => {
      if (isCompact(it)) {
        items.push(...expandCompact(it, cfg, exempt));
      } else {
        const norm = normalizePlainItem(it, kind);
        if (!exempt && !hasCompact && !it.manualType) {
          norm.type = idx < FREE_DEMO_LIMIT ? "free" : "paid";
          norm.isDemo = src.length > FREE_DEMO_LIMIT && idx < FREE_DEMO_LIMIT;
        }
        items.push(norm);
      }
    });
  } else if (src && typeof src === "object") {
    items.push(...expandCompact(src, cfg, exempt));
  }

  const label =
    rawList.label && rawList.label.trim()
      ? rawList.label
      : key === "items"
        ? ""
        : titleFromId(key);

  const existing = node.lists.find((l) => l.key === key);
  if (existing) {
    existing.items.push(...items);
    return;
  }
  node.lists.push({
    key,
    label,
    kind,
    items,
    sections: rawList.sections,
  });
}

function ingestRaw(node: HubNode, raw: RawHubNode) {
  const childrenArr = Array.isArray(raw.children)
    ? raw.children
    : raw.children && typeof raw.children === "object"
      ? Object.entries(raw.children).map(([k, v]) => ({ id: k, ...v }))
      : [];

  for (const childRaw of childrenArr) {
    const child = buildNode(childRaw, node);
    node.children.push(child);
  }

  const cfg = effectiveCfg(node);
  if (raw.lists) {
    if (Array.isArray(raw.lists)) {
      raw.lists.forEach((l, i) => addList(node, l.key || l.id || `list${i + 1}`, l, cfg));
    } else if (typeof raw.lists === "object") {
      Object.entries(raw.lists).forEach(([k, v]) => {
        const entry: RawListEntry = Array.isArray(v) ? { items: v } : v;
        addList(node, k, entry, cfg);
      });
    }
  }
  if (raw.items != null) {
    addList(
      node,
      "items",
      { items: raw.items, kind: raw.kind || "subject", label: raw.itemsLabel || "" },
      cfg
    );
  }
}

export function buildNode(raw: RawHubNode, parent: HubNode | null = null): HubNode {
  const id = String(raw.id || (raw.title ? raw.title.toLowerCase().replace(/[^a-z0-9]+/g, "-") : "root"));
  const node: HubNode = {
    id,
    title: raw.title || titleFromId(id),
    description: raw.description,
    subtitle: raw.subtitle,
    badge: raw.badge,
    icon: raw.icon,
    meta: raw.meta,
    unit: raw.unit,
    view: raw.view,
    intro: raw.intro,
    introSub: raw.introSub,
    pageTitle: raw.pageTitle,
    attemptsKey: raw.attemptsKey,
    pkg: raw.pkg ?? (parent ? undefined : inferPkgFromExamId(raw.src || id)),
    comingSoon: Boolean(raw.comingSoon),
    hidden: Boolean(raw.hidden),
    src: raw.src,
    count: raw.count,
    config: { ...(raw.config || {}) },
    parent,
    children: [],
    lists: [],
    loaded: !raw.src,
  };
  ingestRaw(node, raw);
  if (node.src && node.children.length === 0 && node.lists.length === 0) {
    node.loaded = false;
  }
  return node;
}

export function seedV2NodesCache(map: Record<string, RawHubNode>): void {
  for (const [k, v] of Object.entries(map || {})) {
    const clean = k.replace(/^\/+/, "").replace(/^v2\//, "");
    if (v && !nodeMemoryCache.has(clean)) {
      nodeMemoryCache.set(clean, v);
    }
  }
}

export function getV2NodeSync(srcPath: string): RawHubNode | null {
  const clean = srcPath.replace(/^\/+/, "").replace(/^v2\//, "");
  const mem = nodeMemoryCache.get(clean);
  if (mem) return mem;
  if (typeof window !== "undefined") {
    try {
      const raw = localStorage.getItem(`${NODE_CACHE_PREFIX}${clean}`);
      if (raw) {
        const parsed = JSON.parse(raw) as { t?: number; d?: RawHubNode };
        if (parsed?.d) {
          nodeMemoryCache.set(clean, parsed.d);
          return parsed.d;
        }
      }
    } catch {}
  }
  return null;
}

function mergeRawIntoNode(node: HubNode, raw: RawHubNode): void {
  if (!node.title && raw.title) node.title = raw.title;
  if (!node.unit && raw.unit) node.unit = raw.unit;
  if (!node.view && raw.view) node.view = raw.view;
  if (!node.intro && raw.intro) node.intro = raw.intro;
  if (!node.introSub && raw.introSub) node.introSub = raw.introSub;
  if (!node.pageTitle && raw.pageTitle) node.pageTitle = raw.pageTitle;
  if (!node.attemptsKey && raw.attemptsKey) node.attemptsKey = raw.attemptsKey;
  if (!node.pkg && raw.pkg) node.pkg = raw.pkg;
  if (raw.config) node.config = { ...node.config, ...raw.config };
  ingestRaw(node, raw);
  node.loaded = true;
}

export function ensureNodeLoadedSync(node: HubNode): boolean {
  if (node.loaded || !node.src) {
    node.loaded = true;
    return true;
  }
  const raw = getV2NodeSync(node.src);
  if (!raw) return false;
  mergeRawIntoNode(node, raw);
  return true;
}

const _loadedBoardBundles = new Set<string>();

export async function ensureBoardBundleLoaded(boardHint?: string): Promise<void> {
  const b = String(boardHint || "").trim().toLowerCase();
  if (!b || _loadedBoardBundles.has(b)) return;
  try {
    const bundle = await loadBoardNodesBundle(b);
    if (bundle?.nodes && typeof bundle.nodes === "object") {
      seedV2NodesCache(bundle.nodes);
      _loadedBoardBundles.add(b);
    }
  } catch {}
}

export async function fetchV2NodeJson(srcPath: string, boardHint?: string): Promise<RawHubNode> {
  const clean = srcPath.replace(/^\/+/, "").replace(/^v2\//, "");
  const mem = nodeMemoryCache.get(clean);
  if (mem) return mem;

  const cacheKey = `${NODE_CACHE_PREFIX}${clean}`;
  let cached: { t: number; d: RawHubNode } | null = null;
  if (typeof window !== "undefined") {
    try {
      const rawLs = localStorage.getItem(cacheKey);
      if (rawLs) cached = JSON.parse(rawLs);
    } catch {}
  }
  if (!cached) {
    await spStore.ready;
    try {
      const raw = spStore.get(cacheKey);
      if (raw) cached = JSON.parse(raw);
    } catch {}
  }

  if (cached && Date.now() - (cached.t || 0) <= NODE_TTL_MS && cached.d) {
    nodeMemoryCache.set(clean, cached.d);
    return cached.d;
  }

  if (boardHint) {
    await ensureBoardBundleLoaded(boardHint);
    const bundledHit = nodeMemoryCache.get(clean);
    if (bundledHit) return bundledHit;
  }

  try {
    const fresh = await apiJson<RawHubNode>(`/catalog/v2/node/${clean}`);
    nodeMemoryCache.set(clean, fresh);
    spStore.set(cacheKey, JSON.stringify({ t: Date.now(), d: fresh }));
    return fresh;
  } catch (err) {
    if (cached?.d) return cached.d;
    throw err;
  }
}

export async function ensureNodeLoaded(node: HubNode, boardHint?: string): Promise<HubNode> {
  if (ensureNodeLoadedSync(node)) return node;
  const raw = await fetchV2NodeJson(node.src!, boardHint);
  mergeRawIntoNode(node, raw);
  return node;
}

export function visibleChildren(node: HubNode): HubNode[] {
  return node.children.filter((c) => !c.hidden);
}

export function childById(node: HubNode, id: string): HubNode | undefined {
  const lower = id.toLowerCase();
  return node.children.find(
    (c) => c.id.toLowerCase() === lower || c.title.toLowerCase() === lower
  );
}

export function buildTabs(node: HubNode): HubTab[] {
  const cfg = effectiveCfg(node);
  const tabs: HubTab[] = [];
  let autoAt = -1;

  for (const list of node.lists) {
    if (list.kind === "sectional") continue;
    tabs.push({
      key: list.key,
      label: list.label || "All Mocks",
      kind: list.kind,
      items: list.items,
      total: list.items.length,
    });
    if (autoAt < 0 && list.kind === "full") autoAt = tabs.length;
  }

  const fullLists = node.lists.filter((l) => l.kind === "full");
  const secDefs = cfg.sections || [];
  if (fullLists.length > 0 && secDefs.length > 0) {
    const groups: HubSectionGroup[] = secDefs.map((sd) => ({
      id: sd.id,
      name: sd.name,
      backendName: sd.backendName || sd.id,
      items: [],
      count: 0,
    }));
    const groupMap = new Map(groups.map((g) => [g.id, g]));

    for (const fl of fullLists) {
      for (const mock of fl.items) {
        if (mock.no_sectional || mock.sections === false) continue;
        for (const sd of secDefs) {
          const g = groupMap.get(sd.id);
          if (!g) continue;
          const cleanSec = (sd.backendName || sd.name || sd.id).replace(/\s+/g, "").toLowerCase();
          g.items.push({
            id: `${mock.id}-${cleanSec}`,
            originalId: mock.id,
            sectionParam: sd.backendName || sd.id,
            title: `${mock.title} - ${sd.name}`,
            type: mock.type,
            isDemo: mock.isDemo,
            qs: sd.qs || 25,
            time: sd.time || "15 Min",
            marks: sd.marks || (sd.qs || 25) * 2,
            kind: "sectional",
            section: sd.id,
            cutoff: sd.cutoff,
            pkg: mock.pkg,
          });
        }
      }
    }

    const nonEmpty = groups
      .filter((g) => g.items.length > 0)
      .map((g) => ({ ...g, count: g.items.length }));
    if (nonEmpty.length > 0) {
      const total = nonEmpty.reduce((acc, g) => acc + g.count, 0);
      const secTab: HubTab = {
        key: "sectional",
        label: "Sectionals",
        kind: "sectional",
        items: [],
        sections: nonEmpty,
        total,
      };
      tabs.splice(autoAt < 0 ? tabs.length : autoAt, 0, secTab);
    }
  }

  return tabs.filter((t) => t.total > 0);
}

export function countNodeMocks(node: HubNode): { n: number; partial: boolean } {
  if (node.count != null && !node.loaded) return { n: node.count, partial: false };
  if (node.src && !node.loaded) return { n: node.count ?? 0, partial: node.count == null };
  let total = 0;
  let partial = false;
  if (node.lists.length > 0) {
    for (const t of buildTabs(node)) total += t.total;
  }
  for (const child of visibleChildren(node)) {
    const sub = countNodeMocks(child);
    total += sub.n;
    if (sub.partial) partial = true;
  }
  return { n: node.count ?? total, partial };
}

export function countSeriesAccess(node: HubNode): {
  total: number;
  freeDemo: number;
  paid: number;
  partial: boolean;
} {
  if (node.src && !node.loaded) {
    return { total: node.count ?? 0, freeDemo: 0, paid: 0, partial: true };
  }
  let freeDemo = 0;
  let paid = 0;
  let partial = false;
  if (node.lists.length > 0) {
    for (const t of buildTabs(node)) {
      if (t.sections && t.sections.length > 0) {
        for (const sg of t.sections) {
          for (const it of sg.items) {
            if (it.type === "paid") paid++;
            else freeDemo++;
          }
        }
      } else {
        for (const it of t.items) {
          if (it.type === "paid") paid++;
          else freeDemo++;
        }
      }
    }
  }
  for (const child of visibleChildren(node)) {
    const sub = countSeriesAccess(child);
    freeDemo += sub.freeDemo;
    paid += sub.paid;
    if (sub.partial) partial = true;
  }
  return { total: freeDemo + paid, freeDemo, paid, partial };
}

export function singularUnit(u: string): string {
  if (/ies$/i.test(u)) return u.replace(/ies$/i, "y");
  return u.replace(/s$/i, "");
}

export function autoNodeMeta(node: HubNode): string {
  if (node.meta) return node.meta;
  if (node.comingSoon) return "Tests not uploaded yet";
  if (node.description) return node.description;
  const kids = visibleChildren(node);
  const c = countNodeMocks(node);
  if (node.loaded || node.children.length > 0 || !node.src) {
    const parts: string[] = [];
    if (kids.length > 0 && node.unit) {
      const avail = kids.filter((k) => !k.comingSoon).length;
      if (avail < kids.length && avail > 0) parts.push(`${avail} of ${kids.length} ${node.unit} available`);
      else parts.push(`${kids.length} ${kids.length === 1 ? singularUnit(node.unit) : node.unit}`);
    }
    if (!c.partial) parts.push(`${c.n} mocks`);
    if (parts.length > 0) return parts.join(" · ");
  }
  return "Explore subjects";
}
