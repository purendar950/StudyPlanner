import type { AssembledQuiz } from "./types";

// Keep the sampled questions AND shuffled options. Rebuilding from a month
// would attach saved answers to the wrong questions when reopening a test.
const KEEP = 8;
const STORE = "quizzes";
const PREFIX = "sp-news:";
const validId = /^\d{13}-[a-f0-9]{32}$/;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("sp-news-quizzes", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function storeQuiz(owner: string, id: string, quiz: AssembledQuiz) {
  const db = await openDatabase();
  try {
    return await new Promise<string[]>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      const expired: string[] = [];
      tx.oncomplete = () => resolve(expired);
      tx.onabort = () => reject(tx.error);
      // Keys sort by launch time. Prune only this account's old quizzes.
      const keys = store.getAllKeys(IDBKeyRange.bound([owner, ""], [owner, "\uffff"]));
      keys.onsuccess = () => {
        for (const key of keys.result.slice(0, 1 - KEEP)) {
          store.delete(key);
          expired.push((key as string[])[1]);
        }
        store.add(quiz, [owner, id]);
      };
    });
  } finally {
    db.close();
  }
}

async function readQuiz(owner: string, id: string): Promise<AssembledQuiz | undefined> {
  const db = await openDatabase();
  try {
    return await new Promise<AssembledQuiz | undefined>((resolve, reject) => {
      const req = db.transaction(STORE).objectStore(STORE).get([owner, id]);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export async function saveNewsQuiz(owner: string, username: string, quiz: AssembledQuiz) {
  const id = Date.now() + "-" + crypto.randomUUID().replaceAll("-", "");
  let expired: string[];
  try {
    expired = await storeQuiz(owner, id, quiz);
  } catch {
    // Some browsers block IndexedDB. Use separate, bounded slots there too.
    const prefix = PREFIX + owner + ":";
    try {
      localStorage.setItem(prefix + id, JSON.stringify(quiz));
      expired = Object.keys(localStorage).filter(k => k.startsWith(prefix))
        .sort().slice(0, -KEEP).map(k => k.slice(prefix.length));
      for (const old of expired) localStorage.removeItem(prefix + old);
    } catch {
      throw Error("Couldn’t save this quiz. Free some browser storage or try fewer questions.");
    }
  }
  for (const old of expired) {
    try { localStorage.removeItem("state_" + username + "_news-" + old); } catch {}
  }
  return id;
}

export async function loadNewsQuiz(owner: string, id: string | null): Promise<AssembledQuiz | null> {
  try {
    let quiz: AssembledQuiz | undefined;
    if (id === null) {
      // Old links had no ID. Only the original tab can identify their quiz.
      quiz = JSON.parse(sessionStorage.getItem("sp_saved_custom_quiz") || "null");
    } else {
      if (!validId.test(id)) return null;
      quiz = await readQuiz(owner, id).catch(() => undefined);
      quiz ??= JSON.parse(localStorage.getItem(PREFIX + owner + ":" + id) || "null");
    }
    const rows = quiz?.sections?.["Current Affairs"];
    if (quiz?.meta?.id === "saved-custom" && quiz.meta.attemptsKey === "current-affairs"
        && Array.isArray(rows) && rows.length && rows.every(q => q?.quid?.startsWith("ca_"))) return quiz;
  } catch {
    // Missing, blocked or invalid storage should lead back to the quiz picker.
  }
  return null;
}
