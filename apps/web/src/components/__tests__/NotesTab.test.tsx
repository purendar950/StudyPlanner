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
