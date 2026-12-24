// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { backupNote, extractOwnNotes, hasNoteBackup, restoreNoteBackup } from "../course-note-versions";
import * as client from "../courses-client";
import { getNotesJob, startNotesJob } from "../notes-job";

const OWN = "<p>My own trick</p>";
const OLD_AI = '<div class="sp-note-header"><h2>T</h2></div><section class="sp-note-section"><p>old ai</p></section>';
const NEW_AI = '<section class="sp-note-section"><p>new ai</p></section>';

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
});

describe("extractOwnNotes", () => {
  it("keeps typed notes, saved snippets and text typed in the footer", () => {
    const footer = '<div class="sp-note-footer">✓ Full lecture covered</div><div class="sp-note-footer">typed later</div>';
    const own = extractOwnNotes(`${OWN}${OLD_AI}<blockquote>tutor</blockquote>${footer}`);
    expect(own).toBe(`${OWN}<blockquote>tutor</blockquote><div>typed later</div>`);
  });

  it("returns nothing for a purely generated note", () => {
    expect(extractOwnNotes(OLD_AI)).toBe("");
  });
});

describe("note backups", () => {
  it("restores the latest version and keeps the replaced one", () => {
    backupNote("e", "v", { html: OWN, ts: 1 });
    expect(restoreNoteBackup("e", "v", { html: NEW_AI, ts: 2, localOnly: true })).toEqual({ html: OWN, ts: 1 });
    expect(restoreNoteBackup("e", "v", { html: OWN, ts: 3 })).toEqual({ html: NEW_AI, ts: 2, localOnly: true });
  });

  it("refuses to continue when storage is full", () => {
    const full = { getItem: () => null, removeItem: () => {}, setItem: () => { throw new Error("quota"); } };
    expect(() => backupNote("e", "v", { html: OWN, ts: 1 }, full)).toThrow(/storage is full/);
    expect(hasNoteBackup("e", "v", full)).toBe(false);
  });
});

describe("regenerating notes", () => {
  it("replaces AI sections, keeps typed notes and sends only AI html and the language", async () => {
    const stream = vi.spyOn(client, "generateCompleteVideoNotesStream").mockImplementation(async (_e, _v, _o, h) => {
      h.onDone({ ok: true, contentHtml: NEW_AI, nextChunkIndex: null, totalChunks: 1, hasTranscript: false, updatedAt: "" });
    });
    vi.spyOn(client, "getTranscriptSnippet").mockResolvedValue({ videoId: "v", timestamp: 0, timeStr: "", snippet: "hi" });
    await startNotesJob({ enrollmentId: "e", videoId: "v", existingHtml: OWN + OLD_AI, language: "hinglish" });
    expect(stream.mock.calls[0][2]).toMatchObject({ existingHtml: "", language: "hinglish" });
    const saved = client.parseStoredCourseNote(localStorage.getItem(client.courseNoteCacheKey("e", "v")));
    expect(saved.html).toBe(OWN + NEW_AI);
    expect(getNotesJob()?.status).toBe("done");
  });

  it("puts the previous note back when the first part fails", async () => {
    vi.spyOn(client, "generateCompleteVideoNotesStream").mockRejectedValue(new Error("HTTP 400"));
    await startNotesJob({ enrollmentId: "e", videoId: "v2", existingHtml: OWN + OLD_AI });
    expect(getNotesJob()).toMatchObject({ status: "error", html: OWN + OLD_AI });
  });
});
