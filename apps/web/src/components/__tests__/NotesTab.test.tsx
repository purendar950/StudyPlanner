// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as client from "@/lib/courses-client";
import { dismissNotesJob } from "@/lib/notes-job";
import { NotesTab } from "../courses/NotesTab";

const OWN = "<p>My own trick</p>";
const AI = '<section class="sp-note-section"><p>new ai</p></section>';
const editorHtml = () => document.querySelector(".sp-notes-editor")?.innerHTML;
const localNote = () => client.parseStoredCourseNote(localStorage.getItem(client.courseNoteCacheKey("e", "v")));

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  vi.spyOn(client, "getCourseNote").mockResolvedValue({
    contentHtml: OWN,
    updatedAt: "2026-01-01T00:00:00Z",
  } as Awaited<ReturnType<typeof client.getCourseNote>>);
  vi.spyOn(client, "getTranscriptSnippet").mockResolvedValue({ videoId: "v", timestamp: 0, timeStr: "", snippet: "hi" });
  vi.spyOn(client, "saveCourseNote").mockResolvedValue({
    contentHtml: OWN,
    updatedAt: "2026-01-02T00:00:00Z",
  } as Awaited<ReturnType<typeof client.saveCourseNote>>);
});

afterEach(() => {
  cleanup();
  dismissNotesJob();
  vi.restoreAllMocks();
});

async function openAndConfirm() {
  render(<NotesTab enrollmentId="e" videoId="v" isPaid onGetTimestamp={() => 0} onSeekTo={() => {}} />);
  await waitFor(() => expect(editorHtml()).toBe(OWN));
  fireEvent.click(screen.getByText("Regenerate"));
  fireEvent.change(screen.getByLabelText("AI notes language"), { target: { value: "hindi" } });
  fireEvent.click(screen.getAllByText("Regenerate")[1]);
}

describe("NotesTab regeneration", () => {
  it("asks first, keeps typed notes, and can restore the previous version", async () => {
    const stream = vi.spyOn(client, "generateCompleteVideoNotesStream").mockImplementation(async (_e, _v, _o, h) => {
      h.onDone({ ok: true, contentHtml: AI, nextChunkIndex: null, totalChunks: 1, hasTranscript: false, updatedAt: "" });
    });
    render(<NotesTab enrollmentId="e" videoId="v" isPaid onGetTimestamp={() => 0} onSeekTo={() => {}} />);
    await waitFor(() => expect(editorHtml()).toBe(OWN));
    fireEvent.click(screen.getByText("Regenerate"));
    expect(stream).not.toHaveBeenCalled();
    cleanup();

    await openAndConfirm();
    await waitFor(() => expect(editorHtml()).toBe(OWN + AI));
    expect(stream.mock.calls[0][2].language).toBe("hindi");
    expect(localNote().localOnly).toBe(true);

    await waitFor(() => expect(screen.getByText("Regenerate")).toBeTruthy());
    fireEvent.click(screen.getByLabelText("More note actions"));
    fireEvent.click(screen.getByText("Restore previous version"));
    await waitFor(() => expect(editorHtml()).toBe(OWN));
    expect(localNote().localOnly).toBeUndefined();
  });

  it("puts the note back and keeps it syncing when generation fails", async () => {
    vi.spyOn(client, "generateCompleteVideoNotesStream").mockRejectedValue(new Error("HTTP 400"));
    await openAndConfirm();
    await waitFor(() => expect(screen.getByText(/Note generation failed/)).toBeTruthy());
    expect(editorHtml()).toBe(OWN);
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(client.saveCourseNote).toHaveBeenCalledWith("e", "v", OWN));
  });

  it("brings back the account copy when AI notes are deleted", async () => {
    localStorage.setItem(client.courseNoteCacheKey("e", "v"), client.formatStoredCourseNote(AI, Date.now(), true));
    render(<NotesTab enrollmentId="e" videoId="v" isPaid onGetTimestamp={() => 0} onSeekTo={() => {}} />);
    await waitFor(() => expect(editorHtml()).toBe(AI));
    fireEvent.click(screen.getByLabelText("More note actions"));
    fireEvent.click(screen.getByText("Delete notes"));
    fireEvent.click(screen.getByText("Tap again to delete"));
    await waitFor(() => expect(editorHtml()).toBe(OWN));
    expect(client.saveCourseNote).not.toHaveBeenCalledWith("e", "v", "");
  });
});

describe("NotesTab following the video", () => {
  const section = (n: number, stamp: string) =>
    `<section class="sp-note-section"><h3>T${n}</h3><strong data-timestamp="${stamp}">${stamp}</strong></section>`;
  const html = section(0, "[00:00]") + section(1, "[01:00]") + section(2, "[02:00]");
  const scrollTo = vi.fn();
  const tab = (sec: number) => (
    <NotesTab enrollmentId="e" videoId="v" currentTimeSec={sec} onGetTimestamp={() => sec} onSeekTo={() => {}} />
  );
  const editor = () => document.querySelector(".sp-notes-editor") as HTMLElement;

  beforeEach(() => {
    localStorage.setItem(client.courseNoteCacheKey("e", "v"), client.formatStoredCourseNote(html, Date.now(), true));
    scrollTo.mockClear();
    HTMLElement.prototype.scrollTo = scrollTo as typeof HTMLElement.prototype.scrollTo;
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(500);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(3000);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const top = { "[01:00]": 1000, "[02:00]": 2000 }[this.dataset.timestamp || ""] ?? 0;
      return { top } as DOMRect;
    });
  });

  it("scrolls smoothly, stops when the student scrolls, and resumes on request", async () => {
    const view = render(tab(0));
    await waitFor(() => expect(editorHtml()).toBe(html));
    view.rerender(tab(60));
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 900, behavior: "smooth" });

    fireEvent.wheel(editor());
    scrollTo.mockClear();
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    view.rerender(tab(120));
    expect(scrollTo).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("Back to current topic"));
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 1900, behavior: "smooth" });
    expect(screen.queryByText("Back to current topic")).toBeNull();
  });

  it("can be turned off and stays off", async () => {
    render(tab(0));
    await waitFor(() => expect(editorHtml()).toBe(html));
    fireEvent.click(screen.getByLabelText("More note actions"));
    fireEvent.click(screen.getByText("Follow video: On"));
    cleanup();

    const view = render(tab(0));
    await waitFor(() => expect(editorHtml()).toBe(html));
    view.rerender(tab(60));
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

describe("NotesTab unfinished notes", () => {
  const part = (n: number, text = `part ${n}`) =>
    `<section class="sp-note-section"><span class="sp-note-num">${n}</span><p>${text}</p></section>`;
  const summary = '<section class="sp-note-summary"><p>sum</p></section>';
  type Stream = typeof client.generateCompleteVideoNotesStream;
  const writePart: Stream = async (_e, _v, o, h) => {
    const n = (o.chunkIndex ?? 0) + 1;
    h.onDone({
      ok: true, contentHtml: (o.existingHtml || "") + part(n), nextChunkIndex: n < 3 ? n : null, totalChunks: 3,
      nextSectionNumber: n + 1, hasTranscript: true, updatedAt: "",
    });
  };

  it("resumes at the part that was cut off, keeping edits to finished parts", async () => {
    const stream = vi.spyOn(client, "generateCompleteVideoNotesStream").mockImplementation(async (e, v, o, h) => {
      if (o.chunkIndex !== 2) return writePart(e, v, o, h);
      h.onDelta(part(3, "cut off here and not finished"));
      throw Object.assign(new Error("Daily limit"), { status: 403 });
    });
    const finalize = vi.spyOn(client, "generateCompleteVideoNotes").mockImplementation(async (_e, _v, o) => ({
      ok: true, contentHtml: (o?.existingHtml || "") + summary, updatedAt: "", hasTranscript: true,
    }));
    await openAndConfirm();
    await waitFor(() => expect(screen.getByText(/2 of 3 parts are written/)).toBeTruthy());
    expect(editorHtml()).toBe(OWN + part(1) + part(2));
    cleanup();
    dismissNotesJob();

    const edited = OWN + part(1, "my edit") + part(2) + part(3, "cut off");
    localStorage.setItem(client.courseNoteCacheKey("e", "v"), client.formatStoredCourseNote(edited, Date.now(), true));
    stream.mockClear().mockImplementation(writePart);
    render(<NotesTab enrollmentId="e" videoId="v" isPaid onGetTimestamp={() => 0} onSeekTo={() => {}} />);
    fireEvent.click(await screen.findByText("Resume"));
    await waitFor(() => expect(editorHtml()).toBe(OWN + part(1, "my edit") + part(2) + part(3) + summary));
    expect(stream).toHaveBeenCalledTimes(1);
    expect(stream.mock.calls[0][2]).toMatchObject({ chunkIndex: 2, sectionOffset: 3, expectedChunks: 3, language: "hindi" });
    expect(finalize).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByText("Resume")).toBeNull());
  });

  it("asks for a transcript before writing when none is found", async () => {
    vi.mocked(client.getTranscriptSnippet).mockResolvedValue({ videoId: "v", timestamp: 0, timeStr: "", snippet: "" });
    const stream = vi.spyOn(client, "generateCompleteVideoNotesStream").mockImplementation(writePart);
    vi.spyOn(client, "generateCompleteVideoNotes").mockResolvedValue({ ok: true, contentHtml: AI, updatedAt: "" });
    await openAndConfirm();
    const box = await screen.findByLabelText("Lecture transcript");
    expect(stream).not.toHaveBeenCalled();
    expect(editorHtml()).toBe(OWN);

    fireEvent.click(screen.getByText("Cancel"));
    expect(screen.queryByLabelText("Lecture transcript")).toBeNull();
    expect(box.isConnected).toBe(false);

    fireEvent.click(screen.getByText("Regenerate"));
    fireEvent.click(screen.getAllByText("Regenerate")[1]);
    const text = "word ".repeat(60).trim();
    fireEvent.change(await screen.findByLabelText("Lecture transcript"), { target: { value: `0:00\nhello\n1:00\n${text}` } });
    fireEvent.click(screen.getByText("Use this transcript"));
    await waitFor(() => expect(stream).toHaveBeenCalledTimes(3));
    expect(stream.mock.calls[0][2].transcript).toBe(`[00:00] hello\n[01:00] ${text}`);
  });

  it("can continue without a transcript", async () => {
    vi.mocked(client.getTranscriptSnippet).mockResolvedValue({ videoId: "v", timestamp: 0, timeStr: "", snippet: "" });
    const stream = vi.spyOn(client, "generateCompleteVideoNotesStream").mockImplementation(async (_e, _v, _o, h) => {
      h.onDone({ ok: true, contentHtml: AI, nextChunkIndex: null, totalChunks: 0, hasTranscript: false, updatedAt: "" });
    });
    await openAndConfirm();
    fireEvent.click(await screen.findByText("Continue without transcript"));
    await waitFor(() => expect(editorHtml()).toBe(OWN + AI));
    expect(stream).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Resume")).toBeNull();
  });
});

describe("Lecture review", () => {
  const html = '<section class="sp-note-section"><h3>Speed</h3><strong data-timestamp="[01:02]">[01:02]</strong>' +
    '<ul><li><strong>Speed:</strong> Distance divided by time</li><li>Unit: check [verify]</li></ul></section>';
  const open = async () => {
    localStorage.setItem(client.courseNoteCacheKey("e", "v"), client.formatStoredCourseNote(html, Date.now(), true));
    const seek = vi.fn();
    render(<NotesTab enrollmentId="e" videoId="v" videoTitle="Maths" isPaid currentTimeSec={75} onGetTimestamp={() => 75} onSeekTo={seek} />);
    await waitFor(() => expect(editorHtml()).toBe(html));
    return seek;
  };

  it("uses one saved lecture across modes and keeps unconfirmed details out of recall", async () => {
    const seek = await open();
    fireEvent.click(screen.getByText("One-liners"));
    fireEvent.click(screen.getByText("Hide answers"));
    expect(screen.getAllByText("Reveal")).toHaveLength(2);
    fireEvent.click(screen.getByText("Recall"));
    expect(screen.getByText("0 / 1 recalled")).toBeTruthy();
    fireEvent.click(screen.getByText("Show answer"));
    fireEvent.click(screen.getByText("Got it"));
    expect(screen.getByText("Revision complete")).toBeTruthy();
    fireEvent.click(screen.getByTitle("Search notes and jump to a topic"));
    fireEvent.click(screen.getByText("Needs review"));
    fireEvent.click(document.querySelector(".lr-index button")!);
    expect(seek).toHaveBeenCalledWith(62);
    expect(editorHtml()).toBe(html);
    expect(client.saveCourseNote).not.toHaveBeenCalled();
  });

  it("keeps the timestamped personal note as plain text when AI sections regenerate", async () => {
    vi.spyOn(client, "generateCompleteVideoNotesStream").mockImplementation(async (_e, _v, _o, h) => {
      h.onDone({ ok: true, contentHtml: AI, nextChunkIndex: null, totalChunks: 1, hasTranscript: false, updatedAt: "" });
    });
    await open();
    fireEvent.click(screen.getByText("Add note"));
    fireEvent.change(screen.getByLabelText("Personal note"), { target: { value: "Use <b>metres</b>" } });
    fireEvent.click(screen.getByText("Add at 01:15"));
    expect(localNote().html).toContain('data-timestamp="[01:15]"');
    fireEvent.click(screen.getByText("Regenerate"));
    fireEvent.change(screen.getByLabelText("Open generated notes in"), { target: { value: "Exam" } });
    fireEvent.click(screen.getAllByText("Regenerate")[1]);
    await waitFor(() => expect(editorHtml()).toContain(AI));
    expect(editorHtml()).toContain("Use &lt;b&gt;metres&lt;/b&gt;");
    expect(screen.getByText("Exam").getAttribute("aria-pressed")).toBe("true");
  });

  it("only loads questions on request and passes the current topic", async () => {
    const search = vi.spyOn(client, "findCoursePyqs").mockResolvedValue({items: [], terms: []});
    await open();
    fireEvent.click(screen.getByText("PYQs"));
    expect(search).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Find PYQs"));
    await waitFor(() => expect(screen.getByText(/No accessible matches/)).toBeTruthy());
    expect(search).toHaveBeenCalledWith({topicQuery: "Speed", activeChapter: "Speed", videoTitle: "Maths", limit: 5});
  });

  it("preserves the device-only copy when account sync fails", async () => {
    vi.mocked(client.saveCourseNote).mockRejectedValueOnce(new Error("offline"));
    await open();
    fireEvent.click(screen.getByText("Save to account"));
    await waitFor(() => expect(screen.getByText("Sync unavailable")).toBeTruthy());
    expect(localNote().localOnly).toBe(true);
    expect(localNote().html).toBe(html);
  });
});
