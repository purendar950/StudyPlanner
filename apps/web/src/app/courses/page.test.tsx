// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, afterAll, expect, it, vi } from "vitest";
import { readCachedCourses, type CourseEnrollment } from "@/lib/courses-client";
import CoursesPage from "./page";

const mock = vi.hoisted(() => ({ apiJson: vi.fn(), push: vi.fn() }));
vi.mock("@/lib/api", () => ({ apiJson: mock.apiJson }));
vi.mock("@/lib/supabase", () => ({ getLocalProfile: () => ({ id: "student" }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mock.push }) }));

const active: CourseEnrollment = {
  id: "math", playlist_id: "PLmath", title: "Arithmetic for CGL",
  totalVideos: 4, completedVideos: 1, progressPct: 25,
};

const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
});
afterAll(() => {
  if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, "showModal", originalShowModal);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.resetAllMocks();
});

it("imports the selected schedule and opens the returned enrollment", async () => {
  mock.apiJson.mockResolvedValueOnce([]).mockResolvedValueOnce({ enrollment: active });
  render(<CoursesPage />);
  const url = "https://www.youtube.com/playlist?list=PLexample1234567890";
  fireEvent.change(screen.getByLabelText("YouTube link"), { target: { value: url } });
  fireEvent.change(screen.getByLabelText("Target date"), { target: { value: "2099-03-15" } });
  fireEvent.change(screen.getByLabelText("Lectures per day"), { target: { value: "3" } });
  fireEvent.click(screen.getByLabelText("Auto-schedule in Planner"));
  fireEvent.click(screen.getByRole("button", { name: /create course/i }));
  await waitFor(() => expect(mock.push).toHaveBeenCalledWith("/courses/math"));
  const [path, request] = mock.apiJson.mock.calls[1];
  expect(path).toBe("/courses/import");
  expect(request.method).toBe("POST");
  expect(JSON.parse(request.body)).toEqual({
    url, targetDate: "2099-03-15", videosPerDay: 3, scheduleInPlanner: false,
  });
});

it("filters real courses and keeps resume and review linked to the correct players", async () => {
  const finished = { ...active, id: "eng", title: "English Grammar", completedVideos: 4, progressPct: 100 };
  mock.apiJson.mockResolvedValueOnce([active, finished]);
  render(<CoursesPage />);
  expect((await screen.findByRole("link", { name: /resume/i })).getAttribute("href")).toBe("/courses/math");
  expect(screen.getByRole("link", { name: /review/i }).getAttribute("href")).toBe("/courses/eng");
  fireEvent.click(screen.getByRole("button", { name: /in progress/i }));
  expect(screen.queryByRole("heading", { name: finished.title })).toBeNull();
  expect(screen.getByText("25%")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /^completed$/i }));
  expect(screen.queryByText(active.title)).toBeNull();
  expect(screen.getByRole("heading", { name: finished.title })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /^all$/i }));
  expect(screen.getByText(active.title)).toBeTruthy();
  expect(screen.getByRole("heading", { name: finished.title })).toBeTruthy();
  expect(mock.apiJson).toHaveBeenCalledTimes(1);
});

it("retries a failed list request before showing an empty library", async () => {
  mock.apiJson.mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce([active]);
  render(<CoursesPage />);
  const retry = await screen.findByRole("button", { name: /try again|retry/i });
  expect(screen.queryByText(/no courses yet/i)).toBeNull();
  fireEvent.click(retry);
  expect(await screen.findByText(active.title)).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(readCachedCourses("student")).toEqual([active]);
});

it("previews a sample without importing it or changing the saved library", async () => {
  mock.apiJson.mockResolvedValueOnce([]);
  render(<CoursesPage />);
  fireEvent.click(await screen.findByRole("button", { name: /preview a sample course/i }));
  expect(screen.getByRole("dialog")).toBeTruthy();
  expect(mock.apiJson).toHaveBeenCalledTimes(1);
  expect(readCachedCourses("student")).toEqual([]);
  expect(mock.push).not.toHaveBeenCalled();
});

it("resumes a partially watched lecture by its real position even before the first completion", async () => {
  const skipped = {
    ...active, completedVideos: 0, progressPct: 0, resumeLecture: 3, resumeVideoId: "video_C",
    last_video_id: "video_C", last_position_sec: 35,
  };
  mock.apiJson.mockResolvedValueOnce([skipped, {
    ...skipped, id: "new", title: "Untouched", last_position_sec: 0,
  }]);
  render(<CoursesPage />);
  fireEvent.click(await screen.findByRole("button", { name: "In progress" }));
  expect(screen.queryByText("Untouched")).toBeNull();
  expect(screen.getByText("Lecture 3")).toBeTruthy();
  expect(screen.getByRole("link", { name: /Resume/ }).getAttribute("href")).toBe("/courses/math?video=video_C");
});

it("uses lecture counts to distinguish a rounded percentage from a finished playlist", async () => {
  mock.apiJson.mockResolvedValueOnce([{ ...active, completedVideos: 249, totalVideos: 250, progressPct: 100 }]);
  render(<CoursesPage />);
  expect(await screen.findByText("99%")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Completed" }));
  expect(screen.getByText("No completed courses yet")).toBeTruthy();
});

it("requires confirmation and keeps the cached course when a removal fails", async () => {
  mock.apiJson.mockResolvedValueOnce([active]).mockRejectedValueOnce(Error("offline"));
  render(<CoursesPage />);
  fireEvent.click(await screen.findByRole("button", { name: /Manage Arithmetic/ }));
  fireEvent.click(screen.getByRole("button", { name: "Remove course" }));
  expect(mock.apiJson).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Confirm removal" }));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(mock.apiJson).toHaveBeenLastCalledWith("/courses/math", { method: "DELETE" });
  expect(readCachedCourses("student")).toEqual([active]);
});
