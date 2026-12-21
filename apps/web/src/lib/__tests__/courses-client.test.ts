import { describe, expect, it } from "vitest";
import {
  extractOutlineTopics,
  getActiveChapter,
  readCachedVideoMetaMap,
  writeCachedVideoMeta,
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
