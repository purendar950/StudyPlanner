import { describe, expect, it } from "vitest";
import {
  clearCourseNoteDraft,
  clearCoursePosition,
  clearNoteModels,
  courseNoteDraftKey,
  coursePositionKey,
  extractOutlineTopics,
  formatStoredCourseNote,
  getActiveChapter,
  parseStoredCourseNote,
  pickLoadedCourseNote,
  readCachedVideoMetaMap,
  readCourseNoteDraft,
  readCoursePosition,
  readNoteModels,
  writeCachedVideoMeta,
  writeCourseNoteDraft,
  writeCoursePosition,
  writeNoteModels,
} from "../courses-client";

function createMemoryStorage() {
  const mem = new Map<string, string>();
  return {
    getItem(k: string) {
      return mem.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      mem.set(k, v);
    },
  };
}

describe("courses-client localStorage subchapter cache & parsers", () => {
  it("persists chapters and descriptions across reads without duplicate network calls", () => {
    const store = createMemoryStorage();
    writeCachedVideoMeta(
      [
        {
          videoId: "Qbg54zDKBck",
          chapters: [
            { time: 0, timeStr: "00:00", title: "Intro" },
            { time: 443, timeStr: "07:23", title: "Cell Structure" },
          ],
          description: "Sample lecture description",
        },
      ],
      store
    );

    const map = readCachedVideoMetaMap(store);
    expect(map["Qbg54zDKBck"]).toBeDefined();
    expect(map["Qbg54zDKBck"].chapters).toHaveLength(2);
    expect(map["Qbg54zDKBck"].chapters[1].title).toBe("Cell Structure");
    expect(map["Qbg54zDKBck"].description).toBe("Sample lecture description");

    // Merging partial update (e.g., AI chapters) preserves prior description
    writeCachedVideoMeta(
      [{ videoId: "Qbg54zDKBck", chapters: [{ time: 100, timeStr: "01:40", title: "AI Topic" }] }],
      store
    );
    const updated = readCachedVideoMetaMap(store);
    expect(updated["Qbg54zDKBck"].chapters[0].title).toBe("AI Topic");
    expect(updated["Qbg54zDKBck"].description).toBe("Sample lecture description");
  });

  it("picks active chapter by playback time", () => {
    const chaps = [
      { time: 0, timeStr: "00:00", title: "Intro" },
      { time: 443, timeStr: "07:23", title: "Cell" },
      { time: 900, timeStr: "15:00", title: "Organelles" },
    ];
    expect(getActiveChapter(chaps, 500)?.title).toBe("Cell");
    expect(getActiveChapter(chaps, 950)?.title).toBe("Organelles");
  });

  it("extracts topic outline lines from non-timestamped descriptions", () => {
    const desc = [
      "Topics Covered:",
      "Scalar & Vector Quantities",
      "Newton's Laws of Motion",
      "Subscribe to https://t.me/test",
    ].join("\n");
    expect(extractOutlineTopics(desc)).toEqual([
      "Scalar & Vector Quantities",
      "Newton's Laws of Motion",
    ]);
  });
});

describe("course note local cache (timestamped)", () => {
  it("round-trips the wrapped format and reads legacy plain HTML as oldest", () => {
    expect(parseStoredCourseNote(formatStoredCourseNote("<p>hi</p>", 1234))).toEqual({ html: "<p>hi</p>", ts: 1234 });
    expect(parseStoredCourseNote(formatStoredCourseNote("<p>ai</p>", 99, true))).toEqual({
      html: "<p>ai</p>",
      ts: 99,
      localOnly: true,
    });
    expect(parseStoredCourseNote("<p>legacy</p>")).toEqual({ html: "<p>legacy</p>", ts: 0 });
    expect(parseStoredCourseNote(null)).toEqual({ html: "", ts: 0 });
    expect(parseStoredCourseNote("{not json")).toEqual({ html: "{not json", ts: 0 });
  });

  it("prefers a strictly newer local copy (offline edit) over the server", () => {
    const local = { html: "<p>offline edit</p>", ts: Date.parse("2026-12-24T10:00:00Z") };
    const picked = pickLoadedCourseNote(local, "<p>stale server</p>", "2026-12-24T09:00:00Z");
    expect(picked).toEqual({ html: "<p>offline edit</p>", source: "local" });
  });

  it("prefers the server copy when it is newer, equal, or the local entry is legacy", () => {
    const remoteAt = "2026-12-24T09:00:00Z";
    expect(pickLoadedCourseNote({ html: "<p>old</p>", ts: 1 }, "<p>new</p>", remoteAt).source).toBe("remote");
    expect(pickLoadedCourseNote({ html: "<p>legacy</p>", ts: 0 }, "<p>new</p>", remoteAt)).toEqual({
      html: "<p>new</p>",
      source: "remote",
    });
    // Identical content: server wins (no needless re-save).
    expect(pickLoadedCourseNote({ html: "<p>same</p>", ts: Date.parse(remoteAt) + 1000 }, "<p>same</p>", remoteAt).source).toBe(
      "remote"
    );
  });

  it("honours an offline clear (newer empty local) but not a stale empty local", () => {
    const remoteAt = "2026-12-24T09:00:00Z";
    expect(pickLoadedCourseNote({ html: "", ts: Date.parse(remoteAt) + 1000 }, "<p>old</p>", remoteAt)).toEqual({
      html: "",
      source: "local",
    });
    expect(pickLoadedCourseNote({ html: "", ts: 1 }, "<p>old</p>", remoteAt).html).toBe("<p>old</p>");
  });

  it("local-only notes always win over the server, even a newer server copy", () => {
    const local = { html: "<p>ai local</p>", ts: 1, localOnly: true };
    expect(pickLoadedCourseNote(local, "<p>server newer</p>", "2999-01-01T00:00:00Z")).toEqual({
      html: "<p>ai local</p>",
      source: "local",
    });
    // A cleared local-only note (empty) falls back to timestamp precedence.
    expect(
      pickLoadedCourseNote({ html: "", ts: Date.parse("2026-12-24T10:00:00Z"), localOnly: true }, "<p>old</p>", "2026-12-24T09:00:00Z")
    ).toEqual({ html: "", source: "local" });
  });

  it("uses the local copy when the server has no note yet", () => {
    expect(pickLoadedCourseNote({ html: "<p>mine</p>", ts: 5 }, "", null)).toEqual({
      html: "<p>mine</p>",
      source: "local",
    });
    expect(pickLoadedCourseNote({ html: "", ts: 0 }, "", null)).toEqual({ html: "", source: "local" });
  });

  it("round-trips a streaming draft in its own key without touching the main note", () => {
    const mem = new Map<string, string>();
    const store = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    };
    expect(readCourseNoteDraft("e1", "v1", store)).toEqual({ html: "", ts: 0 });
    writeCourseNoteDraft("e1", "v1", "<p>partial chunk…</p>", 777, store);
    expect(mem.has(courseNoteDraftKey("e1", "v1"))).toBe(true);
    expect(readCourseNoteDraft("e1", "v1", store)).toEqual({ html: "<p>partial chunk…</p>", ts: 777 });
    // A different video's draft is independent.
    expect(readCourseNoteDraft("e1", "v2", store)).toEqual({ html: "", ts: 0 });
    clearCourseNoteDraft("e1", "v1", store);
    expect(readCourseNoteDraft("e1", "v1", store)).toEqual({ html: "", ts: 0 });
  });

  it("round-trips the playback resume position and clears it on completion", () => {
    const mem = new Map<string, string>();
    const store = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    };
    expect(readCoursePosition("e1", "v1", store)).toBeNull();
    writeCoursePosition("e1", "v1", 754.9, store);
    const saved = readCoursePosition("e1", "v1", store);
    expect(saved?.sec).toBe(754);
    expect(saved?.ts).toBeGreaterThan(0);
    expect(mem.has(coursePositionKey("e1", "v1"))).toBe(true);
    // Positions are per-video independent.
    expect(readCoursePosition("e1", "v2", store)).toBeNull();
    writeCoursePosition("e1", "v1", -5, store);
    expect(readCoursePosition("e1", "v1", store)?.sec).toBe(754);
    clearCoursePosition("e1", "v1", store);
    expect(readCoursePosition("e1", "v1", store)).toBeNull();
  });

  it("round-trips and clears saved note model attribution", () => {
    const mem = new Map<string, string>();
    const store = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    };
    expect(readNoteModels("e1", "v1", store)).toEqual([]);
    writeNoteModels("e1", "v1", ["Groq · llama-3.3-70b-versatile"], store);
    expect(readNoteModels("e1", "v1", store)).toEqual(["Groq · llama-3.3-70b-versatile"]);
    clearNoteModels("e1", "v1", store);
    expect(readNoteModels("e1", "v1", store)).toEqual([]);
  });
});
