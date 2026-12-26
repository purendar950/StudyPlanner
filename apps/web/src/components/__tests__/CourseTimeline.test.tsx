// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CoursePage from "@/app/courses/[id]/page";
import * as client from "@/lib/courses-client";

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "demo" }),
  useSearchParams: () => new URLSearchParams(),
}));

function lecture(id: string, duration: number, watched: number): client.CourseVideo {
  return {
    id, youtube_video_id: id, enrollment_id: "demo", title: id, description: "Sample",
    position: 1, completed: false, duration_sec: duration, thumbnail_url: "", watched_sec: watched,
    chapters_json: [{ time: 0, timeStr: "00:00", title: "Start" }, { time: 70, timeStr: "01:10", title: "Exercise" }],
  };
}

let time = 0;
const position = (title: string) => screen.getByRole("progressbar", { name: "Playback position for " + title });
const slider = () => screen.getByLabelText("Seek video") as HTMLInputElement;

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.spyOn(client, "getCourse").mockResolvedValue({
    enrollment: { id: "demo", title: "Sample course", playlist_id: "sample" },
    videos: [lecture("First", 0, 5), lecture("Second", 200, 80)],
  });
  vi.spyOn(client, "updateVideoProgress").mockResolvedValue(undefined);
  vi.stubGlobal("YT", {
    Player: class {
      length: number;
      constructor(_el: HTMLElement, options: { videoId: string; events: { onReady(ev: unknown): void } }) {
        time = 0;
        this.length = options.videoId === "First" ? 100 : 200;
        options.events.onReady({ target: this });
      }
      getCurrentTime() { return time; }
      getDuration() { return this.length; }
      seekTo(seconds: number) { time = seconds; }
      playVideo() {}
      setPlaybackRate() {}
      destroy() {}
    },
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

async function openCourse() {
  await act(async () => { render(<CoursePage />); });
  act(() => { vi.advanceTimersByTime(500); });
}

it("uses the player duration and follows playback, a pause, backward seeks, skips and chapter jumps", async () => {
  await openCourse();
  expect(position("First").getAttribute("aria-valuemax")).toBe("100");
  time = 53.8;
  act(() => { vi.advanceTimersByTime(500); });
  expect(position("First").getAttribute("aria-valuenow")).toBe("53");
  act(() => { vi.advanceTimersByTime(1500); });
  expect(position("First").getAttribute("aria-valuenow")).toBe(slider().value);
  fireEvent.change(slider(), { target: { value: "20" } });
  expect(position("First").firstElementChild?.getAttribute("style")).toContain("scaleX(0.2)");
  fireEvent.click(screen.getByTitle("Back 10s"));
  expect(position("First").getAttribute("aria-valuenow")).toBe("10");
  fireEvent.click(screen.getByText("Exercise"));
  expect(position("First").getAttribute("aria-valuenow")).toBe("70");
  expect(position("Second").getAttribute("aria-valuenow")).toBe("80");
  expect(screen.getByText("0% Completed")).toBeTruthy();
});

it("keeps each card at its own saved position on switches and restores a rewind to zero", async () => {
  client.writeCoursePosition("demo", "First", 31);
  client.writeCoursePosition("demo", "Second", 90);
  await openCourse();
  expect(position("First").getAttribute("aria-valuenow")).toBe("31");
  expect(position("Second").getAttribute("aria-valuenow")).toBe("90");
  fireEvent.change(slider(), { target: { value: "0" } });
  await act(async () => { fireEvent.click(screen.getByText("Second")); });
  expect(slider().value).toBe("90");
  expect(position("First").getAttribute("aria-valuenow")).toBe("0");
  expect(client.readCoursePosition("demo", "First")?.sec).toBe(0);
  fireEvent.change(slider(), { target: { value: "145" } });
  await act(async () => { fireEvent.click(screen.getByText("First")); });
  expect(slider().value).toBe("0");
  expect(position("Second").getAttribute("aria-valuetext")).toBe("02:25 / 03:20");
});
