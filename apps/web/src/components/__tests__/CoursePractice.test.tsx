// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as client from "@/lib/courses-client";
import { appendPracticeNote } from "@/lib/course-practice";
import { CourseAiTutorTab } from "../courses/CourseAiTutorTab";
import { CourseQuizTab } from "../courses/CourseQuizTab";

const props = {
  enrollmentId: "course", videoId: "lecture", videoTitle: "Train problems",
  videoDescription: "Distance and speed", activeChapter: "Speed", isPaid: true,
  onSeekTo: vi.fn(), currentTimeSec: 30, getTimestamp: () => 30,
  chapters: [{ time: 30, title: "Speed", timeStr: "00:30" }, { time: 110, title: "Acceleration", timeStr: "01:50" }],
};
const question = { question: "How much is 4 × 5?", options: ["10","20","30","40"], correctAnswer: 1, time: 32 };
const noteKey = client.courseNoteCacheKey("course", "lecture");
const click = (label: string) => fireEvent.click(screen.getByText(label));
const save = async () => { await act(async () => { click("Save to Notes"); }); };
const ask = async () => { await act(async () => { click("Explain this moment"); }); };
const stream = vi.fn<typeof client.courseAiChatStream>();

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Offline")));
  stream.mockImplementation(async (_, cb) => {
    cb.onDelta("Review [00:32] for the formula.");
    cb.onDone?.({});
    return "Review [00:32] for the formula.";
  });
  vi.spyOn(client, "courseAiChatStream").mockImplementation(stream);
  vi.spyOn(client, "getCourseNote").mockResolvedValue({contentHtml:"Existing text",updatedAt:null});
  vi.spyOn(client, "saveCourseNote").mockImplementation(async (_, __, html) =>
    ({ok:true, contentHtml:html, updatedAt:new Date().toISOString()}));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  localStorage.clear();
});

describe("Lecture tutor", () => {
  it("retains long chats but sends only recent history, including the latest question", async () => {
    localStorage.setItem("sp_course_chat_lecture", JSON.stringify(Array.from({length:24},(_,i) =>
      ({ role: i % 2 ? "assistant" : "user", content: "Earlier " + i }))));
    render(<CourseAiTutorTab {...props}/>);
    await ask();
    const req = stream.mock.calls[0][0];
    expect(req.messages).toHaveLength(16);
    expect(req.messages.at(-1)?.content).toContain("00:30");
    expect(screen.getByText("Earlier 0")).toBeTruthy();
  });

  it("keeps the ask-time chapter on save and renders a usable timestamp", async () => {
    const view = render(<CourseAiTutorTab {...props}/>);
    await ask();
    view.rerender(<CourseAiTutorTab {...props} activeChapter="Acceleration" getTimestamp={() => 120} currentTimeSec={120}/>);
    fireEvent.click(screen.getByText("[00:32]"));
    expect(props.onSeekTo).toHaveBeenCalledWith(32);
    await save();
    const html = vi.mocked(client.saveCourseNote).mock.calls[0][2];
    expect(html).toContain("Existing text");
    expect(html).toContain('data-timestamp="[00:30]"');
    expect(html).toContain("Speed");
    expect(html).not.toContain("Acceleration");
  });

  it("retains the transcript's time while playback moves on", async () => {
    vi.spyOn(client, "getTranscriptSnippet").mockResolvedValue({
      videoId:"lecture",snippet:"Distance divided by time",timestamp:30,timeStr:"00:30",
    });
    const view = render(<CourseAiTutorTab {...props}/>);
    fireEvent.click(screen.getByLabelText("Transcript"));
    await screen.findByText("Distance divided by time");
    view.rerender(<CourseAiTutorTab {...props} activeChapter="Acceleration" getTimestamp={()=>120} currentTimeSec={120}/>);
    await act(async () => { click("Explain this excerpt at 00:30"); });
    expect(stream.mock.calls[0][0]).toMatchObject({ timestamp:30,activeChapter:"Speed" });
  });

  it("stops before writing on a failed read and keeps device-only notes local", async () => {
    vi.mocked(client.getCourseNote).mockRejectedValue(new Error("Offline"));
    render(<CourseAiTutorTab {...props}/>);
    await ask();
    await save();
    expect(screen.getByRole("alert").textContent).toContain("Could not save");
    expect(client.saveCourseNote).not.toHaveBeenCalled();
    localStorage.setItem(noteKey, client.formatStoredCourseNote("Private", 1, true));
    await save();
    expect(screen.getByText("Saved to Notes")).toBeTruthy();
    const updated = client.parseStoredCourseNote(localStorage.getItem(noteKey));
    expect(updated.localOnly).toBe(true);
    expect(updated.html).toContain("Private");
    expect(updated.html).toContain("formula");
    expect(client.getCourseNote).toHaveBeenCalledOnce();
    expect(client.saveCourseNote).not.toHaveBeenCalled();
  });

  it("detects notes changed while loading", async () => {
    vi.mocked(client.getCourseNote).mockImplementationOnce(async () => {
      localStorage.setItem(noteKey, "New edit");
      return {contentHtml:"Old edit", updatedAt:null};
    });
    await expect(appendPracticeNote("course", "lecture", "<p>New</p>")).rejects.toThrow("changed");
    expect(client.saveCourseNote).not.toHaveBeenCalled();
  });
});

describe("Lecture quiz", () => {
  it("only requests the current chapter and passes the requested count", async () => {
    const generate = vi.spyOn(client,"generateCourseQuiz").mockResolvedValue({success:true, questions:[question]});
    render(<CourseQuizTab {...props}/>);
    click("AI practice");
    click("15");
    click("Current chapter");
    click("Generate practice quiz");
    await screen.findByText("Question 1 of 1");
    expect(generate.mock.calls[0][0]).toMatchObject({
      activeChapter: "Speed", chapterStartSec: 30, chapterEndSec: 110, count: 15, mode: "concept",
    });
    expect((screen.getByText("Submit") as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps fallback attribution after reopening and lets skipped and wrong answers retry locally", async () => {
    const generate = vi.spyOn(client,"generateCourseQuiz").mockResolvedValue({
      success:true, mode:"concept", transcriptUnavailable:true, questions:[question,{...question, question:"Question two?"}],
    });
    const view = render(<CourseQuizTab {...props}/>);
    click("Extract lecture questions");
    await screen.findByText("Question 1 of 2");
    expect(generate.mock.calls[0][0].activeChapter).toBe("");
    click("10");
    click("Submit");
    expect(screen.getByText(/1 unanswered/)).toBeTruthy();
    click("Submit quiz");
    view.unmount();
    render(<CourseQuizTab {...props}/>);
    expect(screen.getByText(/No usable transcript/)).toBeTruthy();
    expect(screen.getByText(/AI practice ·/)).toBeTruthy();
    expect(screen.getByText("Wrong 1")).toBeTruthy();
    expect(screen.getByText("Skipped 1")).toBeTruthy();
    click("Skipped 1");
    click("Retry skipped");
    expect(screen.getByText("Question two?")).toBeTruthy();
    expect(screen.getByText("0 answered")).toBeTruthy();
    click("20");
    click("Submit");
    expect(screen.getByText("1 / 1 correct")).toBeTruthy();
    expect(generate).toHaveBeenCalledOnce();
  });

  it("uses real exam questions without AI and maps the original answer across blank options", async () => {
    const pyqs = vi.spyOn(client, "findCoursePyqs").mockResolvedValue({ terms:[],items:[
      { quid:"id", topic:"Speed", subject:"Maths", examTitle:"SSC test", answer:"3",
        question:"Which?", options:["One","","Two","Three"], solution:"Here is why." },
    ]});
    render(<CourseQuizTab {...props}/>);
    click("Exam PYQs");
    click("5");
    click("Current chapter");
    click("Find exam PYQs");
    await screen.findByText("SSC test");
    expect(pyqs.mock.calls[0][0]).toMatchObject({topicQuery:"Speed",limit:5});
    click("Two");
    click("Submit");
    expect(screen.getByText("1 / 1 correct")).toBeTruthy();
    expect(stream).not.toHaveBeenCalled();
  });

  it("explains the specific missed question once and restores its review when returning", async () => {
    vi.spyOn(client,"generateCourseQuiz").mockResolvedValue({success:true,questions:[question]});
    const explain = vi.fn();
    const view = render(<CourseQuizTab {...props} onExplain={explain}/>);
    click("Extract lecture questions");
    await screen.findByText("Question 1 of 1");
    click("10");
    click("Submit");
    click("Explain my mistake");
    const request = explain.mock.calls[0][0];
    const back = vi.fn();
    view.rerender(<React.StrictMode><CourseAiTutorTab {...props} quizRequest={request} onSwitchTab={back}/></React.StrictMode>);
    await waitFor(() => expect(stream).toHaveBeenCalledOnce());
    const req = stream.mock.calls[0][0];
    expect(req).toMatchObject({ timestamp:32, activeChapter:"Speed", quizReview:true });
    expect(req.messages[0].content).toContain("10");
    expect(req.messages[0].content).toContain("20");
    click("Back to quiz");
    expect(back).toHaveBeenCalledWith("quiz");
    view.rerender(<CourseQuizTab {...props} />);
    expect(screen.getByText("0 / 1 correct")).toBeTruthy();
    vi.mocked(client.getCourseNote).mockRejectedValueOnce(new Error("Could not read"));
    await act(async () => { click("Save missed to Notes"); });
    expect(client.saveCourseNote).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeTruthy();
  });
});
