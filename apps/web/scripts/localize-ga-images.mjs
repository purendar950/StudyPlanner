// Run after importing General Awareness lessons. Leave JSON untouched on a failed download.
import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";

import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

if (!process.env.GA_ROOT) throw new Error("Set GA_ROOT to the private export directory outside the web root");
const data = pathToFileURL(resolve(process.env.GA_ROOT, "general-awareness-data") + "/");
const images = pathToFileURL(resolve(process.env.GA_ROOT, "ga-images") + "/");
const source = /https:\/\/cdn\.qmaths\.in\/q-images\/gk\/[a-f0-9]{2}\/([a-f0-9]{40}\.webp)/g;
const edits = new Map();
const downloads = new Map();
await mkdir(images, { recursive: true });
for (const name of await readdir(data)) {
  if (!name.endsWith(".json")) continue;
  const file = new URL(name, data);
  const original = await readFile(file, "utf8");
  const updated = original.replace(source, (url, filename) => {
    downloads.set(filename, url);
    return "/ga-images/" + filename;
  });
  if (updated !== original) edits.set(file, updated);
}

function valid(bytes) {
  return bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP" &&
    bytes.readUInt32LE(4) + 8 === bytes.length;
}

const pending = downloads.entries();
async function download() {
  for (const [name, url] of pending) {
    const target = new URL(name, images);
    try {
      if (valid(await readFile(target))) continue;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`${response.status} for ${url}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!valid(bytes)) throw new Error(`Invalid WebP at ${url}`);
    await writeFile(target, bytes);
  }
}
await Promise.all(Array.from({ length: 4 }, download));
for (const [file, text] of edits) await writeFile(file, text);
console.log(`Localized ${downloads.size} images across ${edits.size} data files.`);
