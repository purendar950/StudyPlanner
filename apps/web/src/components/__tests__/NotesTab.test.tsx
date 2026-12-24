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
