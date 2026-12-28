"use client";

import type { FeaturedCardItem, ServerBoardCatalog, ServerBoardExamItem, ServerBoardSummary } from "./catalog-server";
import type { RawHubNode } from "./hub-engine";

export interface CatalogManifest {
  version: string;
  homeUrl: string;
  boardBundles: Record<string, string>;
}

export interface HomeCatalogBundle {
  version: string;
  featured: FeaturedCardItem[];
  boards: ServerBoardSummary[];
  allExams: ServerBoardExamItem[];
  boardCatalogs: Record<string, ServerBoardCatalog>;
}

export interface BoardNodesBundle {
  version: string;
  board: string;
  nodes: Record<string, RawHubNode>;
}

let _manifestPromise: Promise<CatalogManifest | null> | null = null;
let manifestExpiresAt = 0;
let currentVersion = "";
let _homeBundlePromise: Promise<HomeCatalogBundle | null> | null = null;
const _boardNodesPromises = new Map<string, Promise<BoardNodesBundle | null>>();

export function loadCatalogManifest(): Promise<CatalogManifest | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  if (!_manifestPromise || Date.now() >= manifestExpiresAt) {
    manifestExpiresAt = Infinity;
    _manifestPromise = fetch("/catalog-bundles/manifest.json", { cache: "no-cache" })
      .then((r) => (r.ok ? (r.json() as Promise<CatalogManifest>) : null))
      .catch(() => null)
      .then((manifest) => {
        manifestExpiresAt = manifest ? Date.now() + 60_000 : 0;
        if (manifest && currentVersion !== manifest.version) {
          currentVersion = manifest.version;
          _homeBundlePromise = null;
          _boardNodesPromises.clear();
        }
        return manifest;
      });
  }
  return _manifestPromise;
}

export async function loadHomeBundle(): Promise<HomeCatalogBundle | null> {
  const man = await loadCatalogManifest();
  if (!man?.homeUrl) return null;
  if (!_homeBundlePromise) {
    _homeBundlePromise = fetch(man.homeUrl)
      .then((r) => (r.ok ? (r.json() as Promise<HomeCatalogBundle>) : null))
      .catch(() => null);
  }
  return _homeBundlePromise;
}

export async function loadBoardNodesBundle(board: string): Promise<BoardNodesBundle | null> {
  const clean = board.trim().toLowerCase();
  const man = await loadCatalogManifest();
  const url = man?.boardBundles?.[clean] || man?.boardBundles?._extra;
  if (!url) return null;
  const cached = _boardNodesPromises.get(clean);
  if (cached) return cached;
  const p = fetch(url)
    .then((r) => (r.ok ? (r.json() as Promise<BoardNodesBundle>) : null))
    .catch(() => null);
  _boardNodesPromises.set(clean, p);
  return p;
}
