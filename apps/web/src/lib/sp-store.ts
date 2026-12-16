"use client";

const MOVED_PREFIXES = ["result_", "qsum_", "qstats_", "stream_", "CLOUD_SYNC_", "sp-dc:"];
const DB_NAME = "sp-store";
const STORE_NAME = "kv";
const MAX_STORED_ATTEMPTS = 25;

function isMovedKey(k: string): boolean {
  return MOVED_PREFIXES.some((p) => k.startsWith(p));
}

class HybridStore {
  private mem = new Map<string, string>();
  private db: IDBDatabase | null = null;
  private mode: "pending" | "idb" | "ls" = "pending";
  private bc: BroadcastChannel | null = null;
  public ready: Promise<void>;

  constructor() {
    if (typeof window === "undefined") {
      this.mode = "ls";
      this.ready = Promise.resolve();
      return;
    }
    if ("BroadcastChannel" in window) {
      try {
        this.bc = new BroadcastChannel("sp-store-sync");
        this.bc.onmessage = (ev) => {
          const { k, v } = ev.data || {};
          if (!k) return;
          if (v === null) this.mem.delete(k);
          else this.mem.set(k, String(v));
        };
      } catch {}
    }
    this.ready = this.init();
  }

  private async init(): Promise<void> {
    if (typeof indexedDB === "undefined") {
      this.mode = "ls";
      return;
    }
    try {
      this.db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(STORE_NAME)) {
            req.result.createObjectStore(STORE_NAME, { keyPath: "k" });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });

      const rows = await new Promise<Array<{ k: string; v: string }>>((resolve, reject) => {
        const tx = this.db!.transaction(STORE_NAME, "readonly");
        const st = tx.objectStore(STORE_NAME);
        const out: Array<{ k: string; v: string }> = [];
        const cur = st.openCursor();
        cur.onsuccess = () => {
          const c = cur.result;
          if (c) {
            out.push(c.value);
            c.continue();
          }
        };
        tx.oncomplete = () => resolve(out);
        tx.onerror = () => reject(tx.error);
      });

      for (const r of rows) {
        if (r && typeof r.k === "string" && typeof r.v === "string") {
          this.mem.set(r.k, r.v);
        }
      }
      this.mode = "idb";
    } catch {
      this.mode = "ls";
    }
  }

  get(k: string): string | null {
    if (typeof window === "undefined") return null;
    if (!isMovedKey(k) || this.mode === "ls") {
      try {
        return localStorage.getItem(k);
      } catch {
        return null;
      }
    }
    try {
      const lsCopy = localStorage.getItem(k);
      if (lsCopy !== null) return lsCopy;
    } catch {}
    return this.mem.get(k) ?? null;
  }

  set(k: string, v: string): boolean {
    if (typeof window === "undefined") return false;
    const val = String(v);
    if (!isMovedKey(k) || this.mode === "ls") {
      try {
        localStorage.setItem(k, val);
        return true;
      } catch {
        return false;
      }
    }
    this.mem.set(k, val);
    this.bc?.postMessage({ k, v: val });
    if (this.db) {
      try {
        const tx = this.db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put({ k, v: val });
      } catch {}
    }
    return true;
  }

  remove(k: string): void {
    if (typeof window === "undefined") return;
    try {
      localStorage.removeItem(k);
    } catch {}
    if (!isMovedKey(k) || this.mode === "ls") return;
    this.mem.delete(k);
    this.bc?.postMessage({ k, v: null });
    if (this.db) {
      try {
        const tx = this.db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).delete(k);
      } catch {}
    }
  }

  keys(): string[] {
    if (typeof window === "undefined") return [];
    const set = new Set<string>();
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k) set.add(k);
      }
    } catch {}
    this.mem.forEach((_, k) => set.add(k));
    return Array.from(set);
  }

  enforceMaxAttempts(username: string): void {
    if (!username) return;
    const prefix = `result_${username}_`;
    const entries = this.keys()
      .filter((k) => k.startsWith(prefix))
      .map((resKey) => {
        const id = resKey.slice(prefix.length);
        let ts = 0;
        try {
          const parsed = JSON.parse(this.get(resKey) || "null") as {
            payload?: { submittedAt?: number; createdAt?: string };
          } | null;
          const subAt = Number(parsed?.payload?.submittedAt || 0);
          const crtAt = parsed?.payload?.createdAt ? Date.parse(parsed.payload.createdAt) : 0;
          ts = subAt || (Number.isFinite(crtAt) ? crtAt : 0);
        } catch {}
        return { id, resKey, ts };
      })
      .sort((a, b) => a.ts - b.ts);

    if (entries.length <= MAX_STORED_ATTEMPTS) return;
    const excess = entries.slice(0, entries.length - MAX_STORED_ATTEMPTS);
    for (const { id, resKey, ts } of excess) {
      this.remove(resKey);
      this.remove(`qsum_${username}_${id}`);
      this.remove(`qstats_${username}_${id}`);
      this.remove(`stream_${username}_${id}`);
      // Preserve unfinished in-progress test states; only clean stale state older than the evicted result
      const stKey = `state_${username}_${id}`;
      try {
        const stRaw = this.get(stKey);
        if (stRaw) {
          const stParsed = JSON.parse(stRaw) as { updatedAt?: number } | null;
          const stTs = Number(stParsed?.updatedAt || 0);
          if (ts > 0 && stTs > 0 && stTs <= ts) {
            this.remove(stKey);
          }
        }
      } catch {}
    }
  }
}

export const spStore = new HybridStore();
