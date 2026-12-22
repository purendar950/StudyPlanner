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
let _homeBundlePromise: Promise<HomeCatalogBundle | null> | null = null;
const _boardNodesPromises = new Map<string, Promise<BoardNodesBundle | null>>();

export function loadCatalogManifest(): Promise<CatalogManifest | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  if (!_manifestPromise) {
    _manifestPromise = fetch("/catalog-bundles/manifest.json")
      .then((r) => (r.ok ? (r.json() as Promise<CatalogManifest>) : null))
      .catch(() => null);
  }
  return _manifestPromise;
}

export function loadHomeBundle(): Promise<HomeCatalogBundle | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  if (!_homeBundlePromise) {
    _homeBundlePromise = loadCatalogManifest()
      .then((man) => {
        if (!man?.homeUrl) return null;
        return fetch(man.homeUrl).then((r) => (r.ok ? (r.json() as Promise<HomeCatalogBundle>) : null));
      })
      .catch(() => null);
  }
  return _homeBundlePromise;
}

export function loadBoardNodesBundle(board: string): Promise<BoardNodesBundle | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  const clean = board.trim().toLowerCase();
  const cached = _boardNodesPromises.get(clean);
  if (cached) return cached;

  const p = loadCatalogManifest()
    .then((man) => {
      const url = man?.boardBundles?.[clean] || man?.boardBundles?._extra;
      if (!url) return null;
      return fetch(url).then((r) => (r.ok ? (r.json() as Promise<BoardNodesBundle>) : null));
    })
    .catch(() => null);
  _boardNodesPromises.set(clean, p);
  return p;
}
