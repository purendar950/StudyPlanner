// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CoursesPage from "@/app/courses/page";
import * as client from "@/lib/courses-client";
import * as supabase from "@/lib/supabase";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const course = (id: string) => ({ id, title: `Course ${id}` }) as client.CourseEnrollment;

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(supabase, "getLocalProfile").mockReturnValue({ id: "u1" } as ReturnType<typeof supabase.getLocalProfile>);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("shows the last list at once, then the current one", async () => {
  client.writeCachedCourses("u1", [course("old")]);
  let finish: (rows: client.CourseEnrollment[]) => void = () => {};
  vi.spyOn(client, "listCourses").mockReturnValue(new Promise((r) => (finish = r)));
  render(<CoursesPage />);
  expect(await screen.findByText("Course old")).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
  finish([course("new")]);
  expect(await screen.findByText("Course new")).toBeTruthy();
  expect(screen.queryByText("Course old")).toBeNull();
  expect(client.readCachedCourses("u1").map((c) => c.id)).toEqual(["new"]);
  expect(client.readCachedCourses("u2")).toEqual([]);
});

it("does not claim there are no courses when loading fails", async () => {
  const list = vi.spyOn(client, "listCourses").mockRejectedValueOnce(new Error("503"));
  render(<CoursesPage />);
  expect(screen.getByRole("status").textContent).toContain("Loading your courses");
  expect(await screen.findByText("Could not load your courses.")).toBeTruthy();
  expect(screen.queryByText(/No courses imported yet/)).toBeNull();
  list.mockResolvedValue([course("a")]);
  fireEvent.click(screen.getByText("Try again"));
  expect(await screen.findByText("Course a")).toBeTruthy();
  await waitFor(() => expect(screen.queryByText("Could not load your courses.")).toBeNull());
});
