import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const srcDir = path.join(repoRoot, "b2-seed", "public", "catalog", "v2");
const destDir = path.join(repoRoot, "apps", "web", "src", "data", "v2");

if (!fs.existsSync(srcDir)) {
  if (fs.existsSync(destDir)) {
    console.log("[sync_catalog_v2] b2-seed source not present; keeping existing src/data/v2");
    process.exit(0);
  }
  console.error(`[sync_catalog_v2] Missing source directory: ${srcDir}`);
  process.exit(1);
}

fs.mkdirSync(destDir, { recursive: true });
const existingDest = new Set(fs.readdirSync(destDir).filter((f) => f.endsWith(".json")));
const srcFiles = fs.readdirSync(srcDir).filter((f) => f.endsWith(".json"));
const srcSet = new Set(srcFiles);

for (const oldFile of existingDest) {
  if (!srcSet.has(oldFile)) {
    fs.rmSync(path.join(destDir, oldFile), { force: true });
  }
}

for (const file of srcFiles) {
  fs.copyFileSync(path.join(srcDir, file), path.join(destDir, file));
}

console.log(`[sync_catalog_v2] Synced ${srcFiles.length} catalog files from b2-seed -> apps/web/src/data/v2`);
