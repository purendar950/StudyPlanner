import { describe, expect, it } from "vitest";
import { followScrollTop, noteOffsetAt } from "../notes-follow";

const stamps = [
  { sec: 60, top: 100 },
  { sec: 120, top: 700 },
  { sec: 3700, top: 900 },
];

describe("noteOffsetAt", () => {
  it("moves through a section as the video plays and stays at the last one", () => {
    expect(noteOffsetAt(stamps, 30)).toBeNull();
    expect(noteOffsetAt(stamps, 60)).toBe(100);
    expect(noteOffsetAt(stamps, 90)).toBe(400);
    expect(noteOffsetAt(stamps, 9999)).toBe(900);
  });

  it("does not slide backwards when a later time sits higher in the notes", () => {
    expect(noteOffsetAt([{ sec: 60, top: 500 }, { sec: 120, top: 100 }], 90)).toBe(500);
  });
});

describe("followScrollTop", () => {
  it("leaves the notes still while the current point is comfortably in view", () => {
    expect(followScrollTop(300, 0, 600, 3000)).toBeNull();
  });

  it("moves when the point leaves the comfortable area, without passing the end", () => {
    expect(followScrollTop(1000, 0, 600, 3000)).toBe(880);
    expect(followScrollTop(2950, 0, 600, 3000)).toBe(2400);
    expect(followScrollTop(2950, 2400, 600, 3000)).toBeNull();
  });
});
