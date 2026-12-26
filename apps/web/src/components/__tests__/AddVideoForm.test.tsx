// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AddVideoForm } from "../courses/AddVideoForm";
import { CourseContentTab } from "../courses/CourseContentTab";
import { addCourseVideo, type CourseVideo } from "@/lib/courses-client";
import { apiJson } from "@/lib/api";

vi.mock("@/lib/api", () => ({ apiJson: vi.fn(), apiFetch: vi.fn() }));

const video: CourseVideo = {
  id: "row", youtube_video_id: "abcDef_12-3", enrollment_id: "mine", position: 2, title: "New lecture",
  duration_sec: 153, thumbnail_url: "", completed: false, watched_sec: 0,
};
const url = "https://youtu.be/" + video.youtube_video_id + "?t=15";
const input = () => screen.getByLabelText("YouTube video URL") as HTMLInputElement;
const paste = () => fireEvent.change(input(), { target: { value: "  " + url + "  " } });
const add = () => screen.getByRole("button", {name: "Add video"}) as HTMLButtonElement;

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("Append one video to the open course", () => {
  it("posts the trimmed link to this course and only changes playback on Open", async () => {
    vi.mocked(apiJson).mockResolvedValue({video, added: true});
    const select = vi.fn();
    render(<CourseContentTab videos={[]} currentVideoId="" currentTimeSec={0} chaptersMap={{}}
      onAddVideo={link => addCourseVideo("course/id", link)} onSelectVideo={select}
      onToggleComplete={vi.fn()} onRequestChapters={vi.fn()} onReorder={vi.fn()} />);
    expect(add().disabled).toBe(true);
    paste();
    fireEvent.click(add());
    await screen.findByText("Added");
    expect(apiJson).toHaveBeenCalledWith("/courses/course%2Fid/videos", {
      method: "POST", body: JSON.stringify({ url }),
    });
    expect(input().value).toBe("");
    expect(select).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Open"));
    expect(select).toHaveBeenCalledWith(video.youtube_video_id);
  });

  it("offers the saved lecture on a repeat submission", async () => {
    const submit = vi.fn().mockResolvedValue({video, added: false});
    render(<AddVideoForm onAdd={submit} onOpen={vi.fn()} />);
    paste();
    fireEvent.submit(screen.getByRole("form"));
    expect(input().disabled).toBe(true);
    fireEvent.submit(screen.getByRole("form"));
    await screen.findByText("Already in course");
    expect(submit).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Open")).toBeTruthy();
  });

  it("preserves the URL and lets the student retry when a request fails", async () => {
    const submit = vi.fn().mockRejectedValueOnce(Object.assign(new Error("Choose one video"), {status: 400}))
      .mockResolvedValueOnce({video, added: true});
    render(<AddVideoForm onAdd={submit} onOpen={vi.fn()} />);
    paste();
    fireEvent.click(add());
    expect((await screen.findByRole("alert")).textContent).toBe("Choose one video");
    expect(input().value.trim()).toBe(url);
    fireEvent.click(add());
    await waitFor(() => expect(screen.getByText("Added")).toBeTruthy());
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
