"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Calendar,
  BarChart3,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ListChecks,
  Lock,
  PauseCircle,
  Play,
  Plus,
  RotateCw,
  Search,
  Share2,
  Target,
  X,
  Zap,
} from "lucide-react";
import { apiJson } from "@/lib/api";
import { loadHomeBundle } from "@/lib/catalog-bundles";
import { prefetchQuiz } from "@/lib/quiz-prefetch";
import type { ServerBoardExamItem } from "@/lib/catalog-server";
import {
  autoNodeMeta,
  buildNode,
  buildTabs,
  childById,
  countNodeMocks,
  countSeriesAccess,
  ensureNodeLoaded,
  ensureBoardBundleLoaded,
  ensureNodeLoadedSync,
  fetchV2NodeJson,
  getV2NodeSync,
  HubNode,
  isExemptFreeExam,
  nearestField,
  NormalizedMockItem,
  RawHubNode,
  seedV2NodesCache,
  singularUnit,
  visibleChildren,
} from "@/lib/hub-engine";
import { spStore } from "@/lib/sp-store";
import { recordRecentVisit } from "@/lib/recent-tracker";
import { fetchAndCacheProfile, getLocalProfile, hasPassFor } from "@/lib/supabase";
import { parseReleaseLock, pickRecommendedIndex } from "@/lib/test-session";
import type { TestInterfaceMode, TestRunMode, UserProfile } from "@/lib/types";
import { BoardIcon } from "@/components/BoardIcon";
import { InterfacePickerModal } from "@/components/InterfacePickerModal";
import { AddToPlannerSheet } from "@/components/AddToPlannerSheet";
import {
  canAddCardToPlanner,
  canAddToPlanner,
  isSeriesNode,
  isTopicLike,
} from "@/lib/planner-scope-client";

interface AttemptInfo {
  status?: "completed" | "in_progress";
  score: number;
  answered?: number;
  totalQuestions?: number;
  completedScore?: number | null;
  resumeState?: {
    iface?: TestInterfaceMode;
    runMode?: TestRunMode;
  };
  createdAt?: string;
}

function prettyPkgName(pkg: string): string {
  const k = String(pkg || "").trim().toLowerCase();
  if (k === "ssc") return "SSC";
  if (k === "rrb" || k === "railway") return "Railway (RRB)";
  if (k === "cop") return "Computer Operator";
  if (k === "ib") return "IB";
  if (k === "dsssb") return "DSSSB";
  return k.toUpperCase() || "Complete";
}

function parseExamToken(search: string): { exam: string; board: string; pIds: string[]; tab: string; sec: string } {
  const sp = new URLSearchParams(search);
  const board = (sp.get("b") || "ssc").toLowerCase();
  const explicitExam = sp.get("exam");
  let exam = explicitExam || "";

  if (!exam) {
    for (const [k] of sp.entries()) {
      if (k && !["b", "p", "tab", "sec", "filter", "utm_source", "utm_medium", "utm_campaign"].includes(k)) {
        exam = k;
        break;
      }
    }
  }
  if (!exam) exam = "cgl";

  const pRaw = sp.get("p") || "";
  const pIds = pRaw
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    exam,
    board,
    pIds,
    tab: sp.get("tab") || "",
    sec: sp.get("sec") || "",
  };
}

function firstSelectableChip(node: HubNode): HubNode | null {
  const kids = visibleChildren(node);
  return kids.find((c) => !c.comingSoon) || kids[0] || null;
}

function resolveTreeSync(
  rootNode: HubNode,
  ids: string[]
): { anchor: HubNode; chain: HubNode[]; complete: boolean } {
  if (!ensureNodeLoadedSync(rootNode)) {
    return { anchor: rootNode, chain: [], complete: false };
  }
  let anchor: HubNode = rootNode;
  const chain: HubNode[] = [];
  let cur: HubNode = rootNode;

  for (const seg of ids) {
    if (!ensureNodeLoadedSync(cur)) {
      return { anchor, chain, complete: false };
    }
    const next = childById(cur, seg);
    if (!next || next.hidden || next.comingSoon) break;
    if (cur.view === "chips") {
      chain.push(next);
    } else {
      anchor = next;
      chain.length = 0;
    }
    cur = next;
  }

  if (!ensureNodeLoadedSync(anchor)) {
    return { anchor, chain, complete: false };
  }
  let tail = chain.length > 0 ? chain[chain.length - 1] : anchor;
  let guard = 0;
  while (guard++ < 10) {
    if (!ensureNodeLoadedSync(tail)) {
      return { anchor, chain, complete: false };
    }
    if (tail.view !== "chips" || visibleChildren(tail).length === 0) break;
    const autoNext = firstSelectableChip(tail);
    if (!autoNext) break;
    chain.push(autoNext);
    tail = autoNext;
  }
  const tailReady = ensureNodeLoadedSync(tail);
  return { anchor, chain, complete: tailReady };
}

export function MocksHubClient({
  initialExam,
  initialBoard,
  initialPIds,
  initialTab,
  initialSec,
  initialItemMeta,
  initialPreloadedNodes,
}: {
  initialExam: string;
  initialBoard: string;
  initialPIds: string[];
  initialTab: string;
  initialSec: string;
  initialItemMeta: ServerBoardExamItem | null;
  initialPreloadedNodes: Record<string, RawHubNode>;
}) {
  // Seed SSR nodes synchronously before initial state construction so SSR + first client paint show cards immediately
  seedV2NodesCache(initialPreloadedNodes);

  const router = useRouter();
  const sp = useSearchParams();
  const searchStr = sp.toString();

  const parsed = useMemo(() => {
    if (!searchStr) {
      return { exam: initialExam, board: initialBoard, pIds: initialPIds, tab: initialTab, sec: initialSec };
    }
    return parseExamToken(searchStr);
  }, [searchStr, initialExam, initialBoard, initialPIds, initialTab, initialSec]);

  const { exam, board, pIds, tab: urlTab, sec: urlSec } = parsed;

  const initialBuild = useMemo(() => {
    const srcFile = (initialItemMeta?.src || `${exam}-data.json`).replace(/^v2\//, "");
    const rawRoot = getV2NodeSync(srcFile);
    if (!rawRoot) return null;
    const rootNode = buildNode({
      ...rawRoot,
      id: exam,
      title: initialItemMeta?.title || rawRoot.title || exam.toUpperCase(),
      description: initialItemMeta?.subtitle || rawRoot.description,
      icon: initialItemMeta?.icon || rawRoot.icon,
      badge: initialItemMeta?.badge || rawRoot.badge,
    });
    const resolved = resolveTreeSync(rootNode, pIds);
    return { rootNode, ...resolved };
    // Run only once for initial synchronous state
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [root, setRoot] = useState<HubNode | null>(() => initialBuild?.rootNode || null);
  const [screenAnchor, setScreenAnchor] = useState<HubNode | null>(() => initialBuild?.anchor || null);
  const [chipChain, setChipChain] = useState<HubNode[]>(() => initialBuild?.chain || []);
  const [activeTab, setActiveTab] = useState(urlTab);
  const [activeSec, setActiveSec] = useState(urlSec);
  const [loading, setLoading] = useState(() => !initialBuild?.complete);
  const [err, setErr] = useState("");
  const [query, setQuery] = useState("");
  const [attempted, setAttempted] = useState<Record<string, AttemptInfo>>({});
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [pickerItem, setPickerItem] = useState<NormalizedMockItem | null>(null);
  const [addTarget, setAddTarget] = useState<{
    path: string;
    title: string;
    parentTitle: string;
    mode: "folder" | "series" | "topic";
  } | null>(null);
  const [toast, setToast] = useState("");
  const [paidBarDismissed, setPaidBarDismissed] = useState(false);
  const [checkingUnlockId, setCheckingUnlockId] = useState("");

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(""), 2400);
  };

  const resolveTreeAtPath = useCallback(
    async (rootNode: HubNode, ids: string[]): Promise<{ anchor: HubNode; chain: HubNode[] }> => {
      await ensureNodeLoaded(rootNode);
      let anchor: HubNode = rootNode;
      const chain: HubNode[] = [];
      let cur: HubNode = rootNode;

      for (const seg of ids) {
        await ensureNodeLoaded(cur);
        const next = childById(cur, seg);
        if (!next || next.hidden || next.comingSoon) break;
        if (cur.view === "chips") {
          chain.push(next);
        } else {
          anchor = next;
          chain.length = 0;
        }
        cur = next;
      }

      await ensureNodeLoaded(anchor);
      let tail = chain.length > 0 ? chain[chain.length - 1] : anchor;
      let guard = 0;
      while (guard++ < 10) {
        await ensureNodeLoaded(tail);
        if (tail.view !== "chips" || visibleChildren(tail).length === 0) break;
        const autoNext = firstSelectableChip(tail);
        if (!autoNext) break;
        chain.push(autoNext);
        tail = autoNext;
      }
      await ensureNodeLoaded(tail);
      return { anchor, chain };
    },
    []
  );

  const mergeLocalAttemptStore = useCallback(
    (username: string, base: Record<string, AttemptInfo>): Record<string, AttemptInfo> => {
      const merged: Record<string, AttemptInfo> = { ...base };
      const resPrefix = `result_${username}_`;
      const statePrefix = `state_${username}_`;
      for (const k of spStore.keys()) {
        if (k.startsWith(resPrefix)) {
          const qid = k.slice(resPrefix.length);
          if (!qid) continue;
          try {
            const parsed = JSON.parse(spStore.get(k) || "null") as {
              payload?: { score?: number; createdAt?: string; submittedAt?: number };
            } | null;
            const sc = parsed?.payload?.score;
            const crt =
              parsed?.payload?.createdAt ||
              (parsed?.payload?.submittedAt ? new Date(parsed.payload.submittedAt).toISOString() : undefined);
            const cur = merged[qid];
            const incomingMs = crt ? Date.parse(crt) || 0 : 0;
            const curMs = cur?.createdAt ? Date.parse(cur.createdAt) || 0 : 0;
            if (!cur || (cur.status !== "in_progress" && typeof sc === "number" && incomingMs >= curMs)) {
              merged[qid] = { status: "completed", score: Number(sc || 0), createdAt: crt || cur?.createdAt };
            }
          } catch {}
        } else if (k.startsWith(statePrefix)) {
          const qid = k.slice(statePrefix.length);
          if (!qid) continue;
          try {
            const st = JSON.parse(spStore.get(k) || "null") as {
              answers?: Record<string, string>;
              updatedAt?: number;
            } | null;
            const ansCnt = Object.keys(st?.answers || {}).length;
            const cur = merged[qid];
            if (!cur || cur.status === "in_progress") {
              merged[qid] = {
                ...(cur || { score: 0 }),
                status: "in_progress",
                answered: Math.max(ansCnt, Number(cur?.answered || 0)),
                completedScore: cur?.completedScore ?? (cur && cur.status !== "in_progress" ? cur.score : null),
              };
            }
          } catch {}
        }
      }
      return merged;
    },
    []
  );

  const syncAttempts = useCallback(async (ak: string) => {
    await spStore.ready;
    const prof = getLocalProfile();
    setProfile(prof);
    if (!prof) {
      setAttempted({});
      return;
    }
    const cacheKey = `CLOUD_SYNC_${prof.username}_${ak}`;
    try {
      const cached = JSON.parse(spStore.get(cacheKey) || "null");
      if (cached) {
        setAttempted(mergeLocalAttemptStore(prof.username, { ...(cached.worker || {}), ...(cached.local || {}) }));
      } else {
        setAttempted(mergeLocalAttemptStore(prof.username, {}));
      }
    } catch {}

    try {
      const res = await apiJson<{ results: Record<string, AttemptInfo> }>("/attempts/status", {
        method: "POST",
        body: JSON.stringify({ attempts_key: ak }),
      });
      const workerMap = res.results || {};
      setAttempted(mergeLocalAttemptStore(prof.username, workerMap));
      spStore.set(cacheKey, JSON.stringify({ workerSynced: true, worker: workerMap, local: {} }));
    } catch {}
  }, [mergeLocalAttemptStore]);

  useEffect(() => {
    setProfile(getLocalProfile());
    const onRefresh = () => {
      const curNode = chipChain[chipChain.length - 1] || screenAnchor || root;
      const ak = String((curNode ? nearestField(curNode, "attemptsKey") : "") || exam).toLowerCase();
      void syncAttempts(ak);
    };
    const onVis = () => {
      if (!document.hidden) onRefresh();
    };
    window.addEventListener("pageshow", onRefresh);
    window.addEventListener("spProfileUpdated", onRefresh);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("pageshow", onRefresh);
      window.removeEventListener("spProfileUpdated", onRefresh);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [root, screenAnchor, chipChain, exam, syncAttempts]);

  useEffect(() => {
    if (!root) return;
    const isChapter = /chapter|sub|topic|gc-maths/i.test(exam);
    recordRecentVisit({
      id: root.id,
      title: root.title || exam.toUpperCase(),
      subtitle: isChapter ? "Chapter Wise" : "Mocks",
      href: `/exams/mocks?${encodeURIComponent(exam)}&b=${encodeURIComponent(board)}`,
      board,
      kind: "exam",
      icon: root.icon || exam,
    });
  }, [root, exam, board]);

  useEffect(() => {
    let active = true;
    async function boot() {
      const ready = root?.id.toLowerCase() === exam.toLowerCase() && initialBoard === board;
      if (!ready) setLoading(true);
      setErr("");
      let displayed = ready;
      try {
        const runtime = apiJson<{
            items?: Array<{
              id: string;
              list_key?: string;
              kind?: string;
              quiz_type?: string;
              pkg?: string;
              entry?: Record<string, unknown>;
            }>;
          }>(`/catalog/runtime?board=${encodeURIComponent(board)}&exam=${encodeURIComponent(exam)}`).catch(() => null);
        if (!ready) void ensureBoardBundleLoaded(board);
        let srcFile = `${exam}-data.json`;
        let itemMeta: { title?: string; subtitle?: string; badge?: string; icon?: string } = {};
        if (initialItemMeta && initialItemMeta.id.toLowerCase() === exam.toLowerCase()) {
          itemMeta = initialItemMeta;
          if (initialItemMeta.src) srcFile = initialItemMeta.src;
        } else {
          try {
            const bundle = await loadHomeBundle();
            const bundledBrd = bundle?.boardCatalogs?.[board];
            const cachedBrd = !bundledBrd ? localStorage.getItem(`sp_v2_board:${board}`) : null;
            const parsedCached = bundledBrd || (cachedBrd ? JSON.parse(cachedBrd) : null);
            let found = (parsedCached?.items || []).find(
              (it: ServerBoardExamItem) => it.id.toLowerCase() === exam.toLowerCase()
            );
            if (!found && !bundledBrd) {
              const brd = await apiJson<{ items?: ServerBoardExamItem[] }>(`/catalog/v2/board/${encodeURIComponent(board)}`);
              try {
                localStorage.setItem(`sp_v2_board:${board}`, JSON.stringify(brd));
              } catch {}
              found = (brd?.items || []).find((it: ServerBoardExamItem) => it.id.toLowerCase() === exam.toLowerCase());
            }
            if (found) {
              itemMeta = found;
              if (found.src) srcFile = found.src;
            }
          } catch {}
        }

        const rawRootLoaded = await fetchV2NodeJson(srcFile, board);
        if (!active) return;
        const makeRoot = (rawRoot: RawHubNode) => buildNode({
          ...rawRoot,
          id: exam,
          title: itemMeta.title || rawRoot.title || exam.toUpperCase(),
          description: itemMeta.subtitle || rawRoot.description,
          icon: itemMeta.icon || rawRoot.icon,
          badge: itemMeta.badge || rawRoot.badge,
        });
        // Show the bundled tree before waiting for recently imported mocks.
        const base = ready && root ? root : makeRoot(rawRootLoaded);
        if (!ready) {
          await ensureNodeLoaded(base, board);
          if (!active) return;
          setRoot(base);
        }
        displayed = true;
        const runtimeRes = await runtime;
        if (!active || !runtimeRes?.items?.length) return;
        let rawRoot = rawRootLoaded;
        const rtItems = runtimeRes?.items || [];
        if (rtItems.length > 0) {
          let added = false;
          const existingIds = new Set<string>();
          const scanIds = (node: unknown) => {
            if (!node || typeof node !== "object") return;
            const n = node as Record<string, unknown>;
            if (Array.isArray(n.items)) {
              for (const x of n.items) if (x && typeof x === "object" && (x as Record<string, unknown>).id) existingIds.add(String((x as Record<string, unknown>).id).toLowerCase());
            } else if (n.items && typeof n.items === "object") {
              const ni = n.items as Record<string, unknown>;
              if (ni.id) existingIds.add(String(ni.id).toLowerCase());
              else for (const x of Object.values(ni)) if (x && typeof x === "object" && (x as Record<string, unknown>).id) existingIds.add(String((x as Record<string, unknown>).id).toLowerCase());
            }
            if (n.lists && typeof n.lists === "object") {
              for (const lv of Object.values(n.lists as Record<string, unknown>)) scanIds(lv);
            }
            if (Array.isArray(n.children)) for (const c of n.children) scanIds(c);
            else if (n.children && typeof n.children === "object") for (const c of Object.values(n.children as Record<string, unknown>)) scanIds(c);
          };
          scanIds(rawRootLoaded);

          const cloned: RawHubNode = { ...rawRootLoaded };
          const listsCopy: Record<string, { label?: string; kind?: string; items: Array<Record<string, unknown>> }> = {};
          const rawLists = cloned.lists && !Array.isArray(cloned.lists) ? cloned.lists : {};
          for (const [lk, lv] of Object.entries(rawLists)) {
            const arr = Array.isArray(lv) ? lv : Array.isArray((lv as { items?: unknown[] })?.items) ? (lv as { items: unknown[] }).items : [];
            listsCopy[lk] = {
              ...(typeof lv === "object" && lv && !Array.isArray(lv) ? lv : {}),
              items: [...(arr as Array<Record<string, unknown>>)],
            };
          }
          for (const rt of rtItems) {
            if (!rt?.entry || !rt.id) continue;
            const rtIdLow = String(rt.id).toLowerCase();
            if (existingIds.has(rtIdLow)) continue;
            const lk = rt.list_key || (rt.kind === "subject" ? "chapter_sets" : "full_mocks");
            if (!listsCopy[lk]) {
              listsCopy[lk] = {
                label: rt.kind === "subject" ? "Newly Added Sets" : "Newly Added Mocks",
                kind: rt.kind || "full",
                items: [],
              };
            }
            const exists = listsCopy[lk].items.some((x) => String(x.id || "").toLowerCase() === rtIdLow);
            if (!exists) {
              added = true;
              existingIds.add(rtIdLow);
              listsCopy[lk].items.unshift({
                ...rt.entry,
                type: rt.quiz_type || rt.entry.type || "free",
                pkg: rt.pkg || rt.entry.pkg || board,
                manualType: true,
              });
            }
          }
          if (!added) return;
          cloned.lists = listsCopy as unknown as RawHubNode["lists"];
          rawRoot = cloned;
        }

        const updated = makeRoot(rawRoot);
        await ensureNodeLoaded(updated, board);
        if (active) setRoot(updated);
      } catch (e: unknown) {
        if (active && !displayed) {
          setErr(e instanceof Error ? e.message : "Failed to load exam catalog");
          setLoading(false);
        }
      }
    }
    boot();
    return () => {
      active = false;
    };
  }, [exam, board]);

  useEffect(() => {
    setQuery("");
  }, [exam, board, pIds.join("/"), urlTab, urlSec]);

  useEffect(() => {
    if (!root || root.id.toLowerCase() !== exam.toLowerCase()) return;
    let active = true;
    const apply = (res: { anchor: HubNode; chain: HubNode[] }) => {
      if (!active) return;
      setScreenAnchor(res.anchor);
      setChipChain(res.chain);
      setActiveTab(urlTab);
      setActiveSec(urlSec);
      setLoading(false);
    };
    const syncRes = resolveTreeSync(root, pIds);
    if (syncRes.complete) apply(syncRes);
    else void resolveTreeAtPath(root, pIds).then(apply).catch(() => {
      if (active) { setErr("Failed to load exam catalog"); setLoading(false); }
    });
    return () => { active = false; };
  }, [root, exam, pIds.join("/"), urlTab, urlSec, resolveTreeAtPath]);

  const attemptsKey = root && screenAnchor
    ? String(nearestField(chipChain[chipChain.length - 1] || screenAnchor, "attemptsKey") || exam).toLowerCase()
    : "";
  useEffect(() => {
    if (attemptsKey) void syncAttempts(attemptsKey);
  }, [attemptsKey, syncAttempts]);

  const navigateToPath = (ids: string[], nextTab = "", nextSec = "") => {
    const parts = [encodeURIComponent(exam), `b=${encodeURIComponent(board)}`];
    if (ids.length > 0) parts.push(`p=${ids.map(encodeURIComponent).join("/")}`);
    if (nextTab) parts.push(`tab=${encodeURIComponent(nextTab)}`);
    if (nextSec) parts.push(`sec=${encodeURIComponent(nextSec)}`);
    router.push(`/exams/mocks?${parts.join("&")}`);
  };

  const terminalNode = chipChain.length > 0 ? chipChain[chipChain.length - 1] : screenAnchor;
  const isChipsOrLeaf = Boolean(
    screenAnchor && (screenAnchor.view === "chips" || chipChain.length > 0 || screenAnchor.lists.length > 0)
  );

  const tabs = useMemo(() => (terminalNode ? buildTabs(terminalNode) : []), [terminalNode]);
  const currentTab = useMemo(() => {
    if (tabs.length === 0) return null;
    return tabs.find((t) => t.key === activeTab) || tabs[0];
  }, [tabs, activeTab]);

  const currentSecGroup = useMemo(() => {
    if (!currentTab?.sections || currentTab.sections.length === 0) return null;
    return currentTab.sections.find((s) => s.id === activeSec) || currentTab.sections[0];
  }, [currentTab, activeSec]);

  const displayedMocks = useMemo(() => {
    if (!currentTab) return [];
    const base = currentSecGroup ? currentSecGroup.items : currentTab.items;
    const q = query.trim().toLowerCase();
    if (!q) return base;
    return base.filter((m) => m.title.toLowerCase().includes(q));
  }, [currentTab, currentSecGroup, query]);

  const recommendedMock = useMemo(() => {
    if (query.trim() || displayedMocks.length === 0) return null;
    const idx = pickRecommendedIndex(displayedMocks, attempted);
    return idx >= 0 ? displayedMocks[idx] : null;
  }, [displayedMocks, attempted, query]);

  const paidOnly = (initialItemMeta?.id === exam && initialItemMeta.paidOnly) ||
    (displayedMocks.length > 0 && displayedMocks.every(mock => mock.type === "paid"));
  const lockedPaidSummary = useMemo(() => {
    if (!isChipsOrLeaf) return { count: 0, pkgs: [] as string[], dismissKey: "" };
    const seen = new Set<string>();
    const pkgCounts: Record<string, number> = {};
    const curNode = chipChain[chipChain.length - 1] || screenAnchor || root;
    const fallbackPkg = curNode ? nearestField(curNode, "pkg") : undefined;
    const allVisible = recommendedMock ? [recommendedMock, ...displayedMocks] : displayedMocks;

    for (const m of allVisible) {
      if (m.type !== "paid") continue;
      if (seen.has(m.id)) continue;
      const effectivePkg = m.pkg ?? fallbackPkg;
      const pkgArr = Array.isArray(effectivePkg)
        ? effectivePkg.map(String)
        : effectivePkg
          ? [String(effectivePkg)]
          : [board === "railway" ? "rrb" : board];
      if (hasPassFor(pkgArr, profile)) continue;
      seen.add(m.id);
      for (const pk of pkgArr) {
        const cleanPk = pk.trim().toLowerCase();
        if (!cleanPk) continue;
        pkgCounts[cleanPk] = (pkgCounts[cleanPk] || 0) + 1;
      }
    }
    const pkgs = Object.keys(pkgCounts).sort((a, b) => (pkgCounts[b] || 0) - (pkgCounts[a] || 0));
    const dismissKey = `sp_paidbar_x:${pkgs.join(",") || "all"}`;
    return { count: seen.size, pkgs, dismissKey };
  }, [isChipsOrLeaf, chipChain, screenAnchor, root, recommendedMock, displayedMocks, profile, board]);

  useEffect(() => {
    if (!lockedPaidSummary.dismissKey) {
      setPaidBarDismissed(false);
      return;
    }
    try {
      setPaidBarDismissed(Boolean(sessionStorage.getItem(lockedPaidSummary.dismissKey)));
    } catch {
      setPaidBarDismissed(false);
    }
  }, [lockedPaidSummary.dismissKey]);

  const chipRows = useMemo(() => {
    if (!screenAnchor || !isChipsOrLeaf) return [];
    const rows: Array<{ parent: HubNode; selectedId: string; options: HubNode[] }> = [];
    let cur: HubNode = screenAnchor;
    for (let i = 0; i < chipChain.length; i++) {
      if (cur.view === "chips" && visibleChildren(cur).length > 0) {
        rows.push({
          parent: cur,
          selectedId: chipChain[i].id,
          options: visibleChildren(cur),
        });
      }
      cur = chipChain[i];
    }
    return rows;
  }, [screenAnchor, chipChain, isChipsOrLeaf]);

  const pathIdsOf = (node: HubNode): string[] => {
    const out: string[] = [];
    let cur: HubNode | null = node;
    while (cur && cur.parent) {
      out.unshift(cur.id);
      cur = cur.parent;
    }
    return out;
  };

  const openAddToPlanner = (node: HubNode, parentTitle: string) => {
    setAddTarget({
      path: pathIdsOf(node).join("/"),
      title: node.title,
      parentTitle,
      mode: isSeriesNode(node) ? "series" : isTopicLike(node) ? "topic" : "folder",
    });
  };

  const handleBack = () => {
    if (!screenAnchor || screenAnchor === root) {
      router.push(`/exams?b=${encodeURIComponent(board)}`);
      return;
    }
    const parentIds = screenAnchor.parent ? pathIdsOf(screenAnchor.parent) : [];
    navigateToPath(parentIds);
  };

  const handleManualRefresh = async () => {
    if (!terminalNode) return;
    setSyncing(true);
    const ak = String(nearestField(terminalNode, "attemptsKey") || exam).toLowerCase();
    try {
      await syncAttempts(ak);
      notify("Attempts synced");
    } finally {
      setSyncing(false);
    }
  };

  const launchTest = (
    item: NormalizedMockItem,
    opts: { iface: TestInterfaceMode; runMode: TestRunMode; mins?: number },
    reattempt = false,
    resume = false,
    analysis = false
  ) => {
    const profile = getLocalProfile();
    if (!profile) {
      window.dispatchEvent(new Event("spOpenAuth"));
      return;
    }
    const baseId = item.originalId || item.id;
    prefetchQuiz(baseId, item.sectionParam || "");
    const previewMins = opts.mins && opts.mins > 0 ? opts.mins : parseInt(String(item.time || ""), 10) || 0;
    try {
      sessionStorage.setItem(
        "sp_test_preview",
        JSON.stringify({
          id: baseId,
          section: item.sectionParam || "",
          title: item.title,
          qs: Number(item.qs) || 0,
          marks: Number(item.marks) || 0,
          mins: previewMins,
        })
      );
    } catch {
      // ignore storage quota errors
    }
    const ak = String(nearestField(terminalNode || root!, "attemptsKey") || exam).toLowerCase();
    const qs = new URLSearchParams({
      id: baseId,
      ak,
      b: board,
      run: opts.runMode,
    });
    if (item.sectionParam) qs.set("section", item.sectionParam);
    if (opts.iface === "tcs") qs.set("interface", "tcs");
    if (opts.mins && opts.mins > 0) qs.set("mins", String(opts.mins));
    if (analysis) qs.set("view", "analysis");
    else if (resume) qs.set("resume", "1");
    else if (reattempt) qs.set("mode", "reattempt");
    router.push(`/test?${qs.toString()}`);
  };

  const openInterfacePicker = (item: NormalizedMockItem) => {
    prefetchQuiz(item.originalId || item.id, item.sectionParam || "");
    setPickerItem(item);
  };

  const copyShareUrl = (mockTitle: string) => {
    try {
      navigator.clipboard?.writeText(window.location.href);
      notify(`Link copied: ${mockTitle}`);
    } catch {
      notify("Share link ready in address bar");
    }
  };

  const headerTitle = useMemo(() => {
    if (!root || !screenAnchor) return exam.toUpperCase();
    if (screenAnchor === root && !isChipsOrLeaf) return root.pageTitle || root.title;
    if (!isChipsOrLeaf) return screenAnchor.title;
    const trail = [root.title];
    let cur: HubNode | null = screenAnchor;
    const mid: string[] = [];
    while (cur && cur !== root) {
      mid.unshift(cur.title);
      cur = cur.parent;
    }
    return [...trail, ...mid].join(" · ");
  }, [root, screenAnchor, isChipsOrLeaf, exam]);

  const headerSub = useMemo(() => {
    if (!screenAnchor) return "";
    if (!isChipsOrLeaf) {
      const kids = visibleChildren(screenAnchor);
      const u = screenAnchor.unit || "";
      const cnt = countNodeMocks(screenAnchor);
      if (kids.length > 0 && u) {
        const avail = kids.filter((k) => !k.comingSoon).length;
        const left = avail < kids.length && avail > 0 ? `${avail} of ${kids.length} ${u} available` : `${kids.length} ${u}`;
        return cnt.n && !cnt.partial ? `${left} · ${cnt.n} mocks` : left;
      }
      return screenAnchor.introSub || screenAnchor.description || "";
    }
    return "StudyPlanner";
  }, [screenAnchor, isChipsOrLeaf]);

  const formatAttemptedDate = (raw?: string): string => {
    if (!raw) return "";
    const d = new Date(String(raw).replace(" ", "T"));
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  };

  const renderMockRow = (m: NormalizedMockItem, isRec = false) => {
    const att = attempted[m.id];
    const isPaused = att?.status === "in_progress";
    const isSubmitted = Boolean(att && !isPaused);
    const isPaid = m.type === "paid";
    const lock = parseReleaseLock(m.releaseDate);
    const curNode = chipChain[chipChain.length - 1] || screenAnchor || root;
    const effectivePkg = m.pkg ?? (curNode ? nearestField(curNode, "pkg") : undefined);
    const pkgArr = Array.isArray(effectivePkg) ? effectivePkg : effectivePkg ? [String(effectivePkg)] : [];
    const accessDenied = isPaid && !hasPassFor(pkgArr, profile);
    const unlockHref = pkgArr.length ? `/my-passes?pkg=${encodeURIComponent(pkgArr[0])}#upi-checkout` : "/my-passes#upi-checkout";

    const scoreVal = typeof att?.score === "number" ? att.score : null;
    const cutoffVal = typeof m.cutoff === "number" ? m.cutoff : m.marks > 0 ? m.marks * 0.7 : 0;
    const scorePct = scoreVal !== null && m.marks > 0 ? Math.max(0, Math.min(100, (scoreVal / m.marks) * 100)) : 0;
    const cutoffPct = m.marks > 0 ? Math.max(0, Math.min(100, (cutoffVal / m.marks) * 100)) : 70;
    const passFill = scoreVal !== null && scoreVal >= cutoffVal;
    const attDateStr = isSubmitted ? formatAttemptedDate(att?.createdAt) : "";

    return (
      <div
        key={`${isRec ? "rec-" : ""}${m.id}`}
        className={`mmh-mock-card ${isPaid ? "is-paid" : ""} ${isRec ? "is-recommended" : ""}`}
        style={isPaused ? { borderLeft: "3px solid var(--amber)" } : undefined}
      >
        {isRec && <span className="mmh-rec-ribbon">RECOMMENDED</span>}
        <div className="mmh-mc-top">
          <div className="mmh-mc-info">
            <div className="mmh-mc-title-row">
              <span className="mmh-mc-title">{m.title}</span>
              {isPaid ? (
                accessDenied ? (
                  <span className="mmh-type-pill paid" style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                    <Lock size={9} /> PAID
                  </span>
                ) : (
                  <span className="mmh-type-pill free">UNLOCKED</span>
                )
              ) : m.isDemo || lockedPaidSummary.count > 0 ? (
                <span className="mmh-type-pill demo">FREE DEMO</span>
              ) : (
                <span className="mmh-type-pill free">FREE</span>
              )}
              {isPaused && (
                <span
                  className="mmh-type-pill"
                  style={{ background: "rgba(245, 158, 11, 0.16)", color: "#f59e0b", border: "1px solid rgba(245, 158, 11, 0.35)" }}
                >
                  PAUSED
                </span>
              )}
            </div>
            <div className="mmh-mc-meta">
              <span>
                <ListChecks size={13} /> {m.qs} Qs
              </span>
              <span>
                <Clock size={13} /> {m.time}
              </span>
              <span>
                <Target size={13} /> {m.marks} Marks
              </span>
            </div>
          </div>

          {lock.manual ? (
            <span className="mmh-reattempt-btn" style={{ opacity: 0.65, cursor: "default" }}>
              Not uploaded
            </span>
          ) : lock.byDate ? (
            <span className="mmh-reattempt-btn" style={{ opacity: 0.75, cursor: "default" }}>
              Available {lock.date}
            </span>
          ) : accessDenied ? (
            <button
              type="button"
              className="mmh-start-btn"
              disabled={checkingUnlockId === m.id}
              style={{
                background: "linear-gradient(135deg, #f59e0b, #d97706)",
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                cursor: checkingUnlockId === m.id ? "wait" : "pointer",
              }}
              onClick={async () => {
                if (checkingUnlockId) return;
                setCheckingUnlockId(m.id);
                try {
                  const fresh = await fetchAndCacheProfile(true);
                  const eff = fresh || getLocalProfile();
                  if (eff) setProfile(eff);
                  if (hasPassFor(pkgArr, eff)) {
                    notify("Pass verified — opening test!");
                    openInterfacePicker(m);
                    return;
                  }
                } catch {}
                finally {
                  setCheckingUnlockId("");
                }
                router.push(unlockHref);
              }}
            >
              <Lock size={12} /> {checkingUnlockId === m.id ? "CHECKING..." : "UNLOCK TEST"}
            </button>
          ) : isPaused ? (
            <div className="mmh-mc-acts">
              {typeof att?.completedScore === "number" && (
                <button
                  type="button"
                  className="mmh-analysis-btn"
                  onClick={() => launchTest(m, { iface: "ediquity", runMode: "cbt" }, false, false, true)}
                >
                  <BarChart3 size={13} /> ANALYSIS
                </button>
              )}
              <button
                type="button"
                className="mmh-start-btn"
                style={{ background: "linear-gradient(135deg, #d97706, #b45309)", borderColor: "#f59e0b", display: "inline-flex", alignItems: "center", gap: 5 }}
                onClick={() =>
                  launchTest(
                    m,
                    {
                      iface: att?.resumeState?.iface === "tcs" ? "tcs" : "ediquity",
                      runMode: att?.resumeState?.runMode || "cbt",
                    },
                    false,
                    true
                  )
                }
              >
                <Play size={12} fill="currentColor" /> CONTINUE
              </button>
            </div>
          ) : isSubmitted ? (
            <div className="mmh-mc-acts">
              <button
                type="button"
                className="mmh-analysis-btn"
                onClick={() => launchTest(m, { iface: "ediquity", runMode: "cbt" }, false, false, true)}
              >
                <BarChart3 size={13} /> ANALYSIS
              </button>
              <button type="button" className="mmh-reattempt-btn" onClick={() => openInterfacePicker(m)}>
                <RotateCw size={12} /> REATTEMPT
              </button>
            </div>
          ) : (
            <button type="button" className="mmh-start-btn" onClick={() => openInterfacePicker(m)}>
              START TEST
            </button>
          )}
        </div>

        {isSubmitted && scoreVal !== null && m.marks > 0 && (
          <div className="att-score-row" style={{ marginTop: 10 }}>
            <div className="att-bar-bg">
              <div className={`att-bar-fill ${passFill ? "is-pass" : "is-warn"}`} style={{ width: `${scorePct}%` }} />
              <div className="att-cutoff-mark" style={{ left: `${cutoffPct}%` }} title={`Cutoff ${cutoffVal}`} />
            </div>
            <div className="att-score-txt">
              {Number.isInteger(scoreVal) ? scoreVal : parseFloat(scoreVal.toFixed(2))} / {m.marks}
            </div>
          </div>
        )}

        <div className="mmh-mc-foot">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            {isPaused ? (
              <>
                <PauseCircle size={13} color="#f59e0b" />
                <strong style={{ color: "#f59e0b" }}>
                  In Progress · {att?.answered || 0}/{att?.totalQuestions || m.qs} answered
                </strong>
              </>
            ) : isSubmitted ? (
              <>
                <CheckCircle2 size={13} color="var(--emerald)" />
                <strong style={{ color: "var(--emerald)" }}>
                  {attDateStr ? `Attempted on ${attDateStr}` : `Score: ${att.score} / ${m.marks}`}
                </strong>
              </>
            ) : (
              <>
                <Calendar size={12} /> Not Attempted
              </>
            )}
          </span>
          <button type="button" className="mmh-share-btn" onClick={() => copyShareUrl(m.title)}>
            <Share2 size={12} /> SHARE
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="mmh-wrap">
      <header className="mmh-screen-hdr">
        <div className="mmh-hdr-left">
          <button type="button" className="mmh-back-btn" onClick={handleBack} aria-label="Back">
            <ChevronLeft size={20} />
          </button>
          <div style={{ minWidth: 0 }}>
            <div className="mmh-hdr-title">{headerTitle}</div>
            {headerSub && <div className="mmh-hdr-sub">{headerSub}</div>}
          </div>
        </div>
        {isChipsOrLeaf && (
          <div className="mmh-hdr-actions">
            <button
              type="button"
              className="mmh-back-btn"
              onClick={handleManualRefresh}
              disabled={syncing}
              title="Sync attempts"
              aria-label="Sync attempts"
            >
              <RotateCw size={16} className={syncing ? "animate-spin" : ""} />
            </button>
          </div>
        )}
      </header>

      {exam.toLowerCase() === "vocab" && (
        <div className="vm-hero" style={{ marginBottom: 14 }}>
          <div>
            <h2 style={{ margin: "0 0 4px", fontSize: 16 }}>SSC 2025–26 Interactive Vocab Matrix</h2>
            <p style={{ margin: 0, fontSize: 12, opacity: 0.9 }}>
              5,445 A–Z Study Entries · Flashcard Trainer · Word Dossier · Hindi + Vocab AI Tutor
            </p>
          </div>
          <Link href="/vocab" className="sp-btn" style={{ background: "#fff", color: "#312e81", borderColor: "#fff" }}>
            Open Full Vocab Matrix →
          </Link>
        </div>
      )}

      {loading && !screenAnchor && (
        <div className="mmh-nav-list">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="mmh-nav-card has-hit" style={{ opacity: 0.55 }}>
              <div className="mmh-nav-card-hit" style={{ cursor: "default" }}>
                <span className="mmh-ico-wrap mmh-ico-blue" />
                <span className="mmh-nc-body">
                  <span className="mmh-nc-title">Loading exam catalog...</span>
                  <span className="mmh-nc-meta">Fetching Backblaze B2 nodes</span>
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {err && !screenAnchor && (
        <div className="sp-card" style={{ color: "var(--rose)" }}>
          {err}
        </div>
      )}

      {screenAnchor && !isChipsOrLeaf && (
        <>
          {(screenAnchor === root || screenAnchor.intro || screenAnchor.introSub || screenAnchor.unit) && (
            <div className="mmh-intro">
              <div className="mmh-intro-title">
                {screenAnchor.intro ||
                  (screenAnchor.unit
                    ? `Select ${singularUnit(screenAnchor.unit).replace(/\b\w/g, (c) => c.toUpperCase())}`
                    : "Select an option")}
              </div>
              {screenAnchor.introSub && <div className="mmh-intro-sub">{screenAnchor.introSub}</div>}
            </div>
          )}

          <div className="mmh-nav-list">
            {visibleChildren(screenAnchor).map((child, idx) => {
              const isSoon = Boolean(child.comingSoon);
              const badgeTxt = child.badge || (isSoon ? "COMING SOON" : "");
              const isSoonBadge = /soon/i.test(badgeTxt) || isSoon;
              const childPkgRaw = nearestField(child, "pkg");
              const childPkgArr = Array.isArray(childPkgRaw)
                ? childPkgRaw.map(String)
                : childPkgRaw
                  ? [String(childPkgRaw)]
                  : [board === "railway" ? "rrb" : board];
              const hasSeriesPass = hasPassFor(childPkgArr, profile);
              const seriesSummary = countSeriesAccess(child);
              const showDemoPill =
                !paidOnly &&
                !isSoon &&
                !isExemptFreeExam(exam) &&
                !isExemptFreeExam(child.id) &&
                !isExemptFreeExam(child.src) &&
                seriesSummary.freeDemo > 0 &&
                !hasSeriesPass &&
                seriesSummary.paid > 0;
              const metaBase = autoNodeMeta(child);
              const metaLine =
                showDemoPill && !seriesSummary.partial
                  ? `${metaBase} · ${Math.min(2, seriesSummary.freeDemo)} Free Demo`
                  : metaBase;

              const canAdd = !isSoon && canAddCardToPlanner(child, root);

              return (
                <div
                  key={child.id}
                  className={`mmh-nav-card has-hit ${isSoon ? "is-soon" : ""} ${canAdd ? "has-add" : ""}`}
                >
                  <button
                    type="button"
                    className="mmh-nav-card-hit"
                    onClick={() => {
                      if (isSoon) {
                        notify(`${child.title} — coming soon!`);
                        return;
                      }
                      navigateToPath(pathIdsOf(child));
                    }}
                  >
                    <BoardIcon id={child.id} icon={child.icon} idx={idx} />
                    <span className="mmh-nc-body">
                      <span className="mmh-nc-title">
                        <span>{child.title}</span>
                        {badgeTxt && (
                          <span className={`mmh-nc-badge ${isSoonBadge ? "soon" : "new"}`}>{badgeTxt}</span>
                        )}
                        {showDemoPill && (
                          <span className="mmh-nc-badge demo">{Math.min(2, seriesSummary.freeDemo)} FREE DEMO</span>
                        )}
                      </span>
                      <span className="mmh-nc-meta">{metaLine}</span>
                    </span>
                    {!isSoon && (
                      <span className="mmh-nc-chev">
                        <ChevronRight size={18} />
                      </span>
                    )}
                  </button>
                  {canAdd && (
                    <button
                      type="button"
                      className="mmh-add-btn mmh-card-add"
                      aria-label={`Add ${child.title} to planner`}
                      title="Add to planner"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        openAddToPlanner(child, screenAnchor?.title || root?.title || "");
                      }}
                    >
                      <Plus size={17} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {screenAnchor && isChipsOrLeaf && (
        <>
          <div className="mmh-search-box">
            <Search size={16} className="mmh-search-ico" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search mock titles..."
              className="mmh-search-input"
              autoComplete="off"
            />
            {query && (
              <button
                type="button"
                className="mmh-search-clear"
                onClick={() => setQuery("")}
                aria-label="Clear search"
              >
                <X size={13} />
              </button>
            )}
          </div>

          {chipRows.map((row) => {
            if (row.options.length < 2) return null;
            return (
              <div key={row.parent.id} className="mmh-pill-scroll">
                <div className="mmh-pill-row">
                  {row.options.map((opt) => {
                    const cnt = countNodeMocks(opt);
                    const active = opt.id === row.selectedId;
                    const canAddSeries = !opt.comingSoon && canAddToPlanner(opt);
                    return (
                      <div key={opt.id} className="mmh-chip-wrap">
                        <button
                          type="button"
                          className={`mmh-pill ${active ? "active" : ""}`}
                          onClick={() => navigateToPath(pathIdsOf(opt))}
                        >
                          <span>{opt.title}</span>
                          {!cnt.partial && cnt.n > 0 && <span className="mmh-pill-count">{cnt.n}</span>}
                        </button>
                        {canAddSeries && (
                          <button
                            type="button"
                            className="mmh-add-btn mmh-chip-add"
                            aria-label={`Add ${opt.title} to planner`}
                            title="Add to planner"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              openAddToPlanner(opt, row.parent.title);
                            }}
                          >
                            <Plus size={15} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {tabs.length > 1 && currentTab && (
            <div className="mmh-pill-scroll">
              <div className="mmh-pill-row">
                {tabs.map((t) => {
                  const active = t.key === currentTab.key;
                  return (
                    <button
                      key={t.key}
                      type="button"
                      className={`mmh-pill ${active ? "active" : ""}`}
                      onClick={() => navigateToPath(pIds, t.key, "")}
                    >
                      <span>{t.label} ({t.total})</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {currentTab?.sections && currentTab.sections.length > 0 && currentSecGroup && (
            <div className="mmh-pill-scroll">
              <div className="mmh-pill-row">
                {currentTab.sections.map((sec) => {
                  const active = sec.id === currentSecGroup.id;
                  return (
                    <button
                      key={sec.id}
                      type="button"
                      className={`mmh-pill ${active ? "active" : ""}`}
                      onClick={() => navigateToPath(pIds, currentTab.key, sec.id)}
                    >
                      <span>{sec.name}</span>
                      <span className="mmh-pill-count">{sec.count}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {lockedPaidSummary.count > 0 && (
            <div className="sp-demo-strip">
              <div>
                {!paidOnly && <><strong>2 Free Demos unlocked</strong> · </>}{lockedPaidSummary.count} PAID{" "}
                {lockedPaidSummary.count === 1 ? "test" : "tests"} locked in this series.
                <span> Pay ₹99 (code <b>SP2026</b>) for 1-Year All-Exams access.</span>
              </div>
              <Link
                href={`/my-passes${lockedPaidSummary.pkgs.length ? `?pkg=${encodeURIComponent(lockedPaidSummary.pkgs[0])}` : ""}#upi-checkout`}
                className="sp-demo-strip-cta"
              >
                <Lock size={12} /> Unlock ₹99
              </Link>
            </div>
          )}

          {recommendedMock && (
            <>
              <div className="mmh-rec-heading">
                <span className="mmh-rec-bolt">
                  <Zap size={12} />
                </span>
                <span>RECOMMENDED MOCK</span>
              </div>
              {renderMockRow(recommendedMock, true)}
            </>
          )}

          <div className="mmh-divider">ALL MOCKS · {displayedMocks.length}</div>
          <div className="mmh-mock-list" style={lockedPaidSummary.count > 0 && !paidBarDismissed ? { paddingBottom: 92 } : undefined}>
            {displayedMocks.map((m) => renderMockRow(m, false))}
          </div>

          {displayedMocks.length === 0 && (
            <div className="sp-card" style={{ textAlign: "center", color: "var(--muted)", marginTop: 12 }}>
              No mocks matched your filter.
            </div>
          )}

          {/* Floating MockMatrixHub-style Unlock Paid Tests Bar */}
          {lockedPaidSummary.count > 0 && !paidBarDismissed && (
            <div className="sp-paid-bar no-print" role="region" aria-label="Unlock paid tests">
              <div className="sp-pb-top">
                <span className="sp-pb-ic">
                  <Lock size={16} />
                </span>
                <div className="sp-pb-tx">
                  <div className="sp-pb-t">
                    {lockedPaidSummary.count === 1
                      ? "This PAID test is"
                      : `These ${lockedPaidSummary.count} PAID tests are`}{" "}
                    in the{" "}
                    <b>
                      {lockedPaidSummary.pkgs.length > 0
                        ? lockedPaidSummary.pkgs.map(prettyPkgName).join(" / ")
                        : "Complete"}
                    </b>{" "}
                    package
                  </div>
                  <div className="sp-pb-s">
                    {!paidOnly && "2 Free Demos included · "}Unlock 1 Year All Exams for ₹99 with <b>SP2026</b>
                  </div>
                </div>
              </div>
              <Link
                href={`/my-passes${lockedPaidSummary.pkgs.length ? `?pkg=${encodeURIComponent(lockedPaidSummary.pkgs.join(","))}` : ""}#upi-checkout`}
                className="sp-pb-go"
              >
                EXPLORE &amp; BUY NOW
              </Link>
              <button
                type="button"
                className="sp-pb-x"
                aria-label="Close"
                onClick={() => {
                  try {
                    if (lockedPaidSummary.dismissKey) {
                      sessionStorage.setItem(lockedPaidSummary.dismissKey, "1");
                    }
                  } catch {}
                  setPaidBarDismissed(true);
                }}
              >
                <X size={14} />
              </button>
            </div>
          )}
        </>
      )}

      <AddToPlannerSheet
        open={Boolean(addTarget)}
        onClose={() => setAddTarget(null)}
        exam={exam}
        board={board}
        path={addTarget?.path || ""}
        title={addTarget?.title || ""}
        parentTitle={addTarget?.parentTitle || ""}
        mode={addTarget?.mode || "folder"}
        profile={profile}
        onToast={notify}
      />

      {pickerItem && (
        <InterfacePickerModal
          open={Boolean(pickerItem)}
          title={pickerItem.title}
          defaultMinutes={parseInt(pickerItem.time, 10) || 15}
          onClose={() => setPickerItem(null)}
          onConfirm={(opts) => {
            const item = pickerItem;
            setPickerItem(null);
            const cur = attempted[item.id];
            launchTest(item, opts, Boolean(cur && cur.status !== "in_progress"));
          }}
        />
      )}

      {toast && (
        <div
          style={{
            position: "fixed",
            bottom: 24,
            left: "50%",
            transform: "translateX(-50%)",
            background: "var(--surface-2)",
            color: "var(--text)",
            border: "1px solid var(--border-strong, var(--border))",
            padding: "10px 18px",
            borderRadius: 999,
            fontSize: 13,
            fontWeight: 700,
            zIndex: 200,
            boxShadow: "0 12px 28px rgba(0,0,0,0.45)",
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}
