// @vitest-environment jsdom
vi.mock("@/lib/study-bank", () => ({
  loadStudyBank: async (route: string) => (await fetch(route)).json(),
}));
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { englishBackPath, readEnglishProgress, recordEnglishTest, reviewKey } from "@/lib/english-review";
import type { QuizQuestion } from "@/lib/types";
import { EnglishPyqsClient } from "./EnglishPyqsClient";
import { indexTopic, passageText, pickQuestions, type RawQuestion } from "./topic-bank";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/supabase", () => ({ getLocalProfile: () => ({id: "reader"}) }));
vi.mock("@/lib/vocab-engine", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/vocab-engine")>(),
  loadVocabDatasetCached: async () => ({ topics: { ows: [
    { id: "word", w: "Bridge", r: 12, em: "A crossing" },
    { id: "word2", w: "Arch", r: 2, em: "A curve" },
  ] } }),
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  push.mockClear();
  window.history.replaceState(null, "", "/");
  localStorage.clear(); sessionStorage.clear();
});

const questions: RawQuestion[] = Array.from({ length: 123 }, (_, idx) => ({
  id: "reused", q: "Prompt number " + (idx + 1), o: ["First","Second","Third","Last"], a: 0, s: "The first is correct",
  e: idx < 20 ? "SSC CGL" : "Other exam", y: idx < 20 ? "2024" : "2025",
}));
function mount(qs = questions, category = "vocabulary", id = "ows") {
  const data = { id: category, name: category, subs: [{ id, title: "Topic", questions: qs }] };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => data }));
  return render(<EnglishPyqsClient category={category} subcategory={id}/>);
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const openMode = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));
const passage = Array.from({ length: 15 }, (_, i) => ({
  ...questions[i], id: "rc:edu:" + Math.floor(i / 5) + ":" + i, passage: "Read this text " + Math.floor(i / 5),
}));

describe("English topic study and practice", () => {
  it("opens the standard interface picker before launching a filtered set in timed CBT", async () => {
    mount();
    await openMode("Study");
    fireEvent.change(screen.getByLabelText("Year"), { target: { value: "2025" } });
    expect(screen.getByText("PYQ sets (6)")).toBeTruthy();
    const card = screen.getByRole("article", { name: "Set 6 · 2025" });
    expect(card.classList.contains("mmh-mock-card")).toBe(true);
    expect(within(card).getByText("3 Qs")).toBeTruthy();
    expect(within(card).getByText("6 Marks")).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "Start test" }));
    expect(screen.getByText("Select Test Interface")).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
    click("Cancel");
    expect(sessionStorage.getItem("sp_saved_custom_quiz")).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Start test" }));
    click("Start Test");
    const params = new URL(push.mock.calls[0][0], location.origin).searchParams;
    expect(params.get("run")).toBe("cbt");
    expect(params.get("interface")).toBe("ediquity");
    const quiz = JSON.parse(sessionStorage.getItem("sp_saved_custom_quiz")!);
    expect(quiz.sections.Topic.map((q: QuizQuestion) => q.quid)).toEqual(["reused#121","reused#122","reused#123"]);
    expect(JSON.parse(sessionStorage.getItem("sp_test_preview")!)).toMatchObject({ qs: 3, marks: 6, mins: 5 });
  });
  it("uses the header's filtered pool and the chosen interface, mode and time", async () => {
    mount();
    await openMode("Study");
    fireEvent.change(screen.getByLabelText("Exam"), {target:{value:"SSC"}});
    click(/Start test \(20 Qs\)/);
    click(/TCS iON classic/);
    click(/⚡ Practice/);
    fireEvent.change(screen.getByDisplayValue("Auto (14 min)"), {target:{value:"30"}});
    click("Start Test");
    const params = new URL(push.mock.calls[0][0], location.origin).searchParams;
    expect(Object.fromEntries(params)).toMatchObject({run:"practice",interface:"tcs",mins:"30",english:"ows"});
    expect(JSON.parse(sessionStorage.getItem("sp_saved_custom_quiz")!).sections.Topic).toHaveLength(20);
  });
  it("resumes a paused test with the same interface, time limit, mode and question order", async () => {
    const key = reviewKey({category: "vocabulary", topic: "ows"});
    localStorage.setItem(key, JSON.stringify({ saved: {}, choices: {}, history: [], paused: {
      title: "My test", timed: true, iface: "ediquity", runMode: "practice", mins: 20, keys: ["reused#3", "reused"],
    } }));
    mount();
    await openMode("Tests");
    click(/Resume My test/);
    const params = new URL(push.mock.calls[0][0], location.origin).searchParams;
    expect(Object.fromEntries(params)).toMatchObject({ resume: "1", interface: "ediquity", run: "practice", mins: "20" });
    expect(params.has("mode")).toBe(false);
    const quiz = JSON.parse(sessionStorage.getItem("sp_saved_custom_quiz")!);
    expect(quiz.sections.Topic.map((q: QuizQuestion) => q.quid)).toEqual(["reused#3", "reused"]);
  });
  it("matches paused and submitted cards using their questions and can reattempt without a timer", async () => {
    const key = reviewKey({category: "vocabulary", topic: "ows"});
    const keys = indexTopic({id: "ows", title: "Topic", questions}).units.map(u => u.questions.map(q => q.key));
    localStorage.setItem(key, JSON.stringify({ saved: {}, choices: {},
      paused: { title: "Topic · Set 1", timed: true, keys: keys[0] },
      history: [{ title: "Topic · Set 2", time: 123, right: 18, wrong: 1, skipped: 1, keys: keys[1] }],
    }));
    mount();
    await openMode("Study");
    const first = within(screen.getByRole("article", {name: "Set 1"}));
    const second = within(screen.getByRole("article", {name: "Set 2"}));
    expect(first.getByText("Continue")).toBeTruthy();
    expect(second.getByText("Score 35.5 / 40")).toBeTruthy();
    fireEvent.click(second.getByText("Reattempt"));
    expect(screen.getByText(/replace your paused test/)).toBeTruthy();
    click(/No Timer/);
    click("Start Test");
    const params = new URL(push.mock.calls[0][0], location.origin).searchParams;
    expect(params.get("run")).toBe("practice_notimer");
    expect(params.has("mins")).toBe(false);
    expect(readEnglishProgress(key).paused).toBeUndefined();
  });
  it("opens word lists, marks revision words and reaches questions past 100", async () => {
    mount();
    await openMode("Study");
    fireEvent.click(await screen.findByRole("button", { name: /Most asked/ }));
    expect(screen.getByText("A crossing")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", {name: "Revise"})[0]);
    click("Word lists");
    click(/Revise 1/);
    expect(screen.getByText("Bridge")).toBeTruthy();
    expect(screen.queryByText("Arch")).toBeNull();
    click(/Browse all/);
    fireEvent.change(screen.getByRole("searchbox"), {target:{value:"number 123"}});
    expect(screen.getByText(/Prompt number 123/)).toBeTruthy();
    click("Hide answers");
    expect(screen.queryByText("The first is correct")).toBeNull();
    click("Show answer");
    expect(screen.getByText("The first is correct")).toBeTruthy();
  });
  it("filters practice sets by exam, checks answers, resumes, and tracks skips separately", async () => {
    const page = mount();
    await openMode("Practice");
    fireEvent.change(screen.getByLabelText("Exam"), {target:{value:"SSC"}});
    expect(screen.queryByText("Practice set 2")).toBeNull();
    click(/Practice set 1/);
    expect(screen.queryByText("The first is correct")).toBeNull();
    click(/Save question 1/);
    click(/Second/);
    expect(screen.getByText("Incorrect")).toBeTruthy();
    click("Next"); click("Skip");
    page.unmount();
    mount();
    fireEvent.click(await screen.findByRole("button", {name: /Resume .*Q3/}));
    click(/First/);
    click("Review");
    expect(screen.getByText("Wrong · 1")).toBeTruthy();
    expect(screen.getByText("Skipped · 1")).toBeTruthy();
    expect(screen.getByText("Saved · 1")).toBeTruthy();
    expect(screen.getByText("Correct · 1")).toBeTruthy();
    click(/Skipped ·/);
    expect(screen.getByText(/Prompt number 2$/)).toBeTruthy();
    click("Practice 1"); click(/First/); click("Finish");
    expect(screen.getByText("1 / 1 correct")).toBeTruthy();
    click("Topic review");
    expect(screen.getByText("Skipped · 0")).toBeTruthy();
  });
  it("filters SSC passages by exam and year in Study and Practice", async () => {
    const sources = ["ssc:cpo:2026:p1", "ssc:cgl:2025:tier1", "ssc:cgl:2024:tier2:p1"];
    mount(passage.map((q, i) => ({
      ...q, e: sources[Math.floor(i / 5)], y: String(2026 - Math.floor(i / 5)),
    })), "comprehension", "rc");
    await openMode("Study");
    const options = (name: string) => within(screen.getByLabelText(name)).getAllByRole("option").map(o => o.textContent);
    const select = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
    expect(options("Exam")).toEqual(["All exams", "SSC CGL", "SSC CPO"]);
    select("Exam", "SSC CGL");
    expect(options("Year")).toEqual(["All years", "2025", "2024"]);
    expect(screen.getByText("Reading passages (2)")).toBeTruthy();
    select("Year", "2025");
    expect(screen.getByText("Reading passages (1)")).toBeTruthy();
    expect(screen.getByText(/Passage 2 · SSC CGL 2025/)).toBeTruthy();
    select("Exam", "SSC CPO");
    expect(screen.getByText(/Passage 1 · SSC CPO 2026/)).toBeTruthy();
    click("Clear");
    expect(screen.getByText("Reading passages (3)")).toBeTruthy();
    click("Practice");
    select("Year", "2024");
    select("Exam", "SSC CGL");
    expect(screen.getByText(/5 matching PYQs/)).toBeTruthy();
    click(/Passage 3/);
    expect(screen.getByText("Question 1 of 5")).toBeTruthy();
    expect(screen.getByText(/Prompt number 11/)).toBeTruthy();
  });
  it("reads the exam and missing year from structured sources with extra qualifiers", () => {
    const bank = indexTopic({ id: "pj", title: "Para Jumbles", questions: [
      { ...questions[0], e: "ssc:delhi_police:hc_ministerial:2025", y: "" },
      { ...questions[1], e: "ssc:selpost:2024:graduate", y: "" },
    ] });
    expect(bank.exams).toEqual(["SSC Delhi Police", "SSC Selection Post"]);
    expect(bank.years).toEqual(["2025", "2024"]);
  });
  it("groups passages, preserves their order in tests and shows each passage once", async () => {
    const bank = indexTopic({ id:"rc", title:"Reading", questions:passage });
    const test = pickQuestions(bank, bank.questions, 10);
    expect(test).toHaveLength(10);
    expect(new Set(test.map(q => q.passage)).size).toBe(2);
    mount(passage,"comprehension","rc");
    await openMode("Study"); click(/Passage 2/);
    expect(screen.getAllByText(/Read this text 1/)).toHaveLength(1);
    expect(screen.getAllByRole("article")).toHaveLength(5);
    click("Practice 5");
    expect(screen.getByText("Question 1 of 5")).toBeTruthy();
    expect(passageText("one {{2}} two")).toContain("____ (2)");
    expect(passageText("A short piece\nNext line", true)).toBe("A. A short piece\nB. Next line");
  });
  it("connects timed tests to review without mixing duplicate source IDs or other topics", async () => {
    const page = mount();
    await openMode("Tests"); click("10");
    const panel = screen.getByText("Build a test").closest("section")!;
    fireEvent.click(within(panel).getByRole("button", {name:/Start test/}));
    click("Start Test");
    expect(push).toHaveBeenCalledWith(expect.stringContaining("run=cbt"));
    const quiz = JSON.parse(sessionStorage.getItem("sp_saved_custom_quiz")!);
    const list: QuizQuestion[] = quiz.sections.Topic;
    expect(new Set(list.map(q => q.quid)).size).toBe(10);
    recordEnglishTest(quiz.meta, quiz.sections, {ep_1:"1",ep_2:"2"}, 123);
    const state = readEnglishProgress(reviewKey(quiz.meta.englishTopic));
    expect(state.history[0]).toMatchObject({right:1,wrong:1,skipped:8});
    expect(englishBackPath(quiz.meta,true)).toBe("/english-pyqs/vocabulary/ows#review");
    expect(englishBackPath({...quiz.meta,attemptsKey:"mistakes"})).toBeNull();
    expect(readEnglishProgress(reviewKey({category:"grammar",topic:"other"})).history).toEqual([]);
    page.unmount();
    window.history.replaceState(null,"","#review");
    mount();
    expect(await screen.findByText("Wrong · 1")).toBeTruthy();
    expect(screen.getByText("Skipped · 8")).toBeTruthy();
  });
});
