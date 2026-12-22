import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const srcDir = path.join(repoRoot, "b2-seed", "public", "catalog", "v2");
const destDir = path.join(repoRoot, "apps", "web", "src", "data", "v2");
const bundlesRoot = path.join(repoRoot, "apps", "web", "public", "catalog-bundles");
const apiDataDir = path.join(repoRoot, "apps", "api", "app", "data");

const FREE_DEMO_PER_SERIES = 2;
const EXEMPT_SLUGS = new Set([
  "vocab",
  "vocab-data",
  "vocab-data.json",
  "vocab-matrix",
  "current-affairs",
  "current-affairs-data",
  "current-affairs-data.json",
]);

function inferPkgForFilename(filename) {
  const stem = path.basename(filename, ".json").toLowerCase();
  if (stem.includes("vocab") || stem.includes("current-affairs")) return "";
  if (stem.includes("cop") || stem.includes("upp-cop") || stem.includes("computer")) return "cop";
  if (
    stem.includes("rrb") ||
    stem.includes("ntpc") ||
    stem.includes("group-d") ||
    stem.includes("alp") ||
    stem.includes("railway")
  ) {
    return "rrb";
  }
  if (stem.includes("dsssb")) return "dsssb";
  if (/(^|[-_])ib($|[-_])/.test(stem)) return "ib";
  return "ssc";
}

function isExemptCatalog(nameOrId) {
  const clean = path.basename(String(nameOrId || "").trim().toLowerCase());
  const stem = clean.endsWith(".json") ? clean.slice(0, -5) : clean;
  return (
    EXEMPT_SLUGS.has(clean) ||
    EXEMPT_SLUGS.has(stem) ||
    stem.startsWith("ssc-vocab") ||
    stem.startsWith("current-affairs")
  );
}

function normalizePkgList(rawPkg) {
  if (typeof rawPkg === "string" && rawPkg.trim()) return [rawPkg.trim().toLowerCase()];
  if (Array.isArray(rawPkg)) return rawPkg.map((p) => String(p || "").trim().toLowerCase()).filter(Boolean);
  return [];
}

function extractAccessFromItems(items, cfg, inheritedPkg, out, exempt) {
  if (items && !Array.isArray(items) && typeof items === "object") {
    const baseId = String(items.id || items.commonId || items.baseId || "").trim();
    if (!baseId) return;
    const normSelf = normalizePkgList(items.pkg);
    const pkgs = normSelf.length ? normSelf : inheritedPkg;
    const parts = items.parts;
    const totalQs = Number(items.totalQs || 0) || 0;
    const partQs = Number(cfg?.partQs || 25) || 25;
    const partCount =
      Array.isArray(parts) && parts.length
        ? parts.length
        : totalQs > 0
          ? Math.max(1, Math.ceil(totalQs / partQs))
          : 1;
    const freeParts = exempt ? partCount : Number(items.freeParts || FREE_DEMO_PER_SERIES) || FREE_DEMO_PER_SERIES;
    for (let idx = 0; idx < partCount; idx++) {
      const pNum = idx + 1;
      let pType = exempt || pNum <= freeParts ? "free" : "paid";
      if (Array.isArray(parts) && idx < parts.length && parts[idx] && typeof parts[idx] === "object" && parts[idx].type) {
        if (exempt) pType = "free";
        else if (items.manualType) pType = String(parts[idx].type).toLowerCase() === "paid" ? "paid" : "free";
      }
      out[`${baseId}-part-${pNum}`.toLowerCase()] = [pType, pkgs];
    }
    return;
  }

  if (Array.isArray(items)) {
    const hasCompact = items.some(
      (x) => x && typeof x === "object" && (x.parts != null || x.totalQs != null || x.baseId != null || x.commonId != null)
    );
    if (hasCompact) {
      for (const it of items) {
        if (it && typeof it === "object") extractAccessFromItems(it, cfg, inheritedPkg, out, exempt);
      }
      return;
    }
    const secDefs = Array.isArray(cfg?.sections) ? cfg.sections : [];
    items.forEach((it, idx) => {
      if (!it || typeof it !== "object") return;
      const mid = String(it.id || it.linkStr || "").trim();
      if (!mid) return;
      const normSelf = normalizePkgList(it.pkg);
      const pkgs = normSelf.length ? normSelf : inheritedPkg;
      let mType = exempt ? "free" : idx < FREE_DEMO_PER_SERIES ? "free" : "paid";
      if (it.manualType && !exempt) {
        mType = String(it.type || "").toLowerCase() === "paid" ? "paid" : "free";
      }
      out[mid.toLowerCase()] = [mType, pkgs];
      if (!it.no_sectional && it.sections !== false) {
        for (const sd of secDefs) {
          if (!sd || typeof sd !== "object") continue;
          const secSlug = String(sd.backendName || sd.name || sd.id || "")
            .replace(/\s+/g, "")
            .toLowerCase();
          if (secSlug) out[`${mid.toLowerCase()}-${secSlug}`] = [mType, pkgs];
        }
      }
    });
  }
}

function walkNodeCollect(node, parentCfg, inheritedPkg, outAccess, exempt, refsOut) {
  if (!node || typeof node !== "object") return;
  const cfg = { ...(parentCfg || {}), ...(node.config || {}) };
  const normSelf = normalizePkgList(node.pkg);
  const pkgs = normSelf.length ? normSelf : inheritedPkg;
  if (node.src) refsOut.add(String(node.src).trim().replace(/^\/+/, "").replace(/^v2\//, ""));

  const lists = node.lists;
  if (lists && !Array.isArray(lists) && typeof lists === "object") {
    for (const lv of Object.values(lists)) {
      if (Array.isArray(lv)) extractAccessFromItems(lv, cfg, pkgs, outAccess, exempt);
      else if (lv && typeof lv === "object" && lv.items !== undefined) extractAccessFromItems(lv.items, cfg, pkgs, outAccess, exempt);
    }
  } else if (Array.isArray(lists)) {
    for (const lv of lists) {
      if (lv && typeof lv === "object" && lv.items !== undefined) extractAccessFromItems(lv.items, cfg, pkgs, outAccess, exempt);
    }
  }

  if (node.items !== undefined && node.items !== null) {
    extractAccessFromItems(node.items, cfg, pkgs, outAccess, exempt);
  }

  const children = node.children;
  if (Array.isArray(children)) {
    for (const ch of children) walkNodeCollect(ch, cfg, pkgs, outAccess, exempt, refsOut);
  } else if (children && typeof children === "object") {
    for (const ch of Object.values(children)) walkNodeCollect(ch, cfg, pkgs, outAccess, exempt, refsOut);
  }
}

const effectiveSrcDir = fs.existsSync(srcDir) ? srcDir : fs.existsSync(destDir) ? destDir : null;
if (!effectiveSrcDir) {
  console.error(`[sync_catalog_v2] Missing source directory: ${srcDir}`);
  process.exit(1);
}

// 1. Keep apps/web/src/data/v2 synced for Next.js SSR (when reading from b2-seed)
fs.mkdirSync(destDir, { recursive: true });
const copyingFromSeed = effectiveSrcDir !== destDir;
const existingDest = new Set(fs.readdirSync(destDir).filter((f) => f.endsWith(".json")));
const srcFiles = fs.readdirSync(effectiveSrcDir).filter((f) => f.endsWith(".json")).sort();
const srcSet = new Set(srcFiles);

if (copyingFromSeed) {
  for (const oldFile of existingDest) {
    if (!srcSet.has(oldFile)) fs.rmSync(path.join(destDir, oldFile), { force: true });
  }
}

const rawMap = new Map();
const hasher = crypto.createHash("sha256");

for (const file of srcFiles) {
  const srcPath = path.join(effectiveSrcDir, file);
  const rawTxt = fs.readFileSync(srcPath, "utf-8");
  if (copyingFromSeed) fs.copyFileSync(srcPath, path.join(destDir, file));
  hasher.update(file);
  hasher.update(rawTxt);
  try {
    rawMap.set(file, JSON.parse(rawTxt));
  } catch {
    // ignore malformed json
  }
}

const version = hasher.digest("hex").slice(0, 12);

// 2. Build static home + per-board node bundles + backend access index
const featuredDoc = rawMap.get("featured-cards.json") || { cards: [] };
const boardsDoc = rawMap.get("boards.json") || { boards: [] };
const boards = Array.isArray(boardsDoc.boards) ? boardsDoc.boards : [];
const boardCatalogs = {};
const allExams = [];
const assignedFiles = new Set(["boards.json", "featured-cards.json"]);

for (const b of boards) {
  if (!b?.id) continue;
  const bFile = `${String(b.id).toLowerCase()}.json`;
  const bc = rawMap.get(bFile);
  if (bc && typeof bc === "object") {
    boardCatalogs[b.id] = bc;
    assignedFiles.add(bFile);
    if (!b.comingSoon && Array.isArray(bc.items)) {
      for (const it of bc.items) allExams.push({ ...it, boardId: b.id });
    }
  }
}

const outAccessIndex = {};
const boardBundles = {};
const versionDir = path.join(bundlesRoot, version);

// Clean previous bundle versions cleanly while keeping bundlesRoot
if (fs.existsSync(bundlesRoot)) {
  for (const entry of fs.readdirSync(bundlesRoot)) {
    if (entry !== version && entry !== "manifest.json") {
      fs.rmSync(path.join(bundlesRoot, entry), { recursive: true, force: true });
    }
  }
}
fs.mkdirSync(versionDir, { recursive: true });

// Write home.bundle.json
const homeBundle = {
  version,
  featured: Array.isArray(featuredDoc.cards) ? featuredDoc.cards : [],
  boards,
  allExams,
  boardCatalogs,
};
fs.writeFileSync(path.join(versionDir, "home.bundle.json"), JSON.stringify(homeBundle));

// Collect nodes + access per board
for (const b of boards) {
  if (!b?.id) continue;
  const bc = boardCatalogs[b.id];
  if (!bc) continue;
  const queue = [];
  for (const it of bc.items || []) {
    if (it?.src) queue.push(String(it.src).replace(/^\/+/, "").replace(/^v2\//, ""));
  }
  const seen = new Set();
  const boardNodes = {};
  while (queue.length) {
    const fn = queue.shift();
    if (!fn || seen.has(fn)) continue;
    seen.add(fn);
    const doc = rawMap.get(fn);
    if (!doc || typeof doc !== "object") continue;
    boardNodes[fn] = doc;
    assignedFiles.add(fn);

    const exempt = isExemptCatalog(fn) || isExemptCatalog(doc.id);
    const defaultPkg = inferPkgForFilename(fn);
    const docPkgs = normalizePkgList(doc.pkg);
    const pkgs = docPkgs.length ? docPkgs : defaultPkg ? [defaultPkg] : [];
    const refs = new Set();
    walkNodeCollect(doc, doc.config || {}, pkgs, outAccessIndex, exempt, refs);
    for (const r of refs) queue.push(r);
  }
  const bundleFilename = `nodes.${b.id}.bundle.json`;
  fs.writeFileSync(
    path.join(versionDir, bundleFilename),
    JSON.stringify({ version, board: b.id, nodes: boardNodes })
  );
  boardBundles[b.id] = `/catalog-bundles/${version}/${bundleFilename}`;
}

// Include any remaining v2 JSONs into nodes.extra.bundle.json + access index
const extraNodes = {};
for (const [fn, doc] of rawMap.entries()) {
  if (!assignedFiles.has(fn) && doc && typeof doc === "object" && !("board" in doc && Array.isArray(doc.items))) {
    extraNodes[fn] = doc;
    const exempt = isExemptCatalog(fn) || isExemptCatalog(doc.id);
    const defaultPkg = inferPkgForFilename(fn);
    const docPkgs = normalizePkgList(doc.pkg);
    const pkgs = docPkgs.length ? docPkgs : defaultPkg ? [defaultPkg] : [];
    walkNodeCollect(doc, doc.config || {}, pkgs, outAccessIndex, exempt, new Set());
  }
}
if (Object.keys(extraNodes).length > 0) {
  fs.writeFileSync(
    path.join(versionDir, "nodes.extra.bundle.json"),
    JSON.stringify({ version, board: "extra", nodes: extraNodes })
  );
  boardBundles._extra = `/catalog-bundles/${version}/nodes.extra.bundle.json`;
}

// Write manifest.json
const manifest = {
  version,
  homeUrl: `/catalog-bundles/${version}/home.bundle.json`,
  boardBundles,
};
fs.writeFileSync(path.join(bundlesRoot, "manifest.json"), JSON.stringify(manifest));

// Write lightweight access index for FastAPI backend (0 B2 reads on enforce_effective_quiz_access)
fs.mkdirSync(apiDataDir, { recursive: true });
fs.writeFileSync(
  path.join(apiDataDir, "catalog_access_index.json"),
  JSON.stringify({ version, entries: outAccessIndex })
);

console.log(
  `[sync_catalog_v2] Synced ${srcFiles.length} v2 files -> version ${version} (${Object.keys(boardBundles).length} board bundles, ${Object.keys(outAccessIndex).length} quiz access rules)`
);
