// @vitest-environment jsdom
vi.mock("@/lib/study-bank", () => ({
  loadStudyBank: async (route: string) => (await fetch(route)).json(),
}));
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MathsPyqsClient, type ExamNode } from "./MathsPyqsClient";
import { getNotebook, quickRules } from "./discount-notebook";
import { correctTopics } from "./topic-index";
import { groupBySolution } from "./solution-patterns";
import { topicBank } from "./topic-bank";
import index from "./discount-types.json";
import { discountBank, makeSets, questionCount, SET_SIZE } from "./discount-bank";

const push = vi.fn();
vi.mock("@/lib/supabase", () => ({ getLocalProfile: () => ({ id: "tester" }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
  push.mockClear();
});

const source = JSON.parse(readFileSync(process.env.BANK_SOURCE + "/maths-pyqs/ssc.json", "utf8"));
const topic: { name: string; exams: ExamNode[] } = source.topicTree.find((t: { name: string }) => t.name === "Discount");
const bank = discountBank(topic.exams, source.questions);
const corrected = correctTopics(source, "ssc").topicTree.find(t => t.name === "Discount")!;
const live = topicBank("Discount", "ssc", corrected.exams, source.questions);
const ids = index.flatMap(group => group.ids);

function dialogSupport() {
  // jsdom does not implement the native modal methods.
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) { this.open = true; },
    close(this: HTMLDialogElement) { this.open = false; },
  });
}

async function mount(allTypes = true) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ok: true, json: async () => correctTopics(source, "ssc")}));
  render(<MathsPyqsClient mode="topic" topicName="discount"/>);
  const tab = await screen.findByRole("button", {name: /All types/}, {timeout: 8000});
  if (allTypes) fireEvent.click(tab);
}

describe("SSC Discount unique sets", () => {
  it("covers each source ID exactly once across all sets, including reused paper listings", () => {
    const all = topic.exams.flatMap(e => e.years.flatMap(y => y.mocks.flatMap(m => m.ids)));
    expect(all.length).toBe(2824);
    expect(bank.grouped).toBe(2191);
    expect(new Set(ids)).toEqual(new Set(all));
    expect(ids.length).toBe(bank.grouped);
    expect(new Set(index.map(g => g.title)).size).toBe(index.length);
    expect(bank.types.length).toBe(index.length);
    expect(bank.types.map(g => g.items.length)).toEqual(index.map(g => g.ids.length).sort((a,b) => b - a));
    expect(bank.sets.slice(0,-1).every(s => s.length === SET_SIZE)).toBe(true);
    expect(bank.sets.at(-1)?.length).toBe(index.length % SET_SIZE || SET_SIZE);
    expect(bank.types.flatMap(g => g.items).every(q => q.q && q.o[q.a] && q.s)).toBe(true);
  });

  it("groups different amounts while keeping forward and inverse calculations separate", () => {
    const find = (text: string) => bank.types.find(group => group.items.some(q => q.q.includes(text)));
    const forward = find("A product is marked at ₹500 with a 20% discount");
    expect(forward?.title).toBe("Selling price after one discount");
    expect(find("An item has a marked price of ₹1500. If sold with a 12% discount")).toBe(forward);
    expect(find("the selling price of a book is ₹453.60")?.title).toBe("Marked price before one discount");
  });

  it("opens the example, resets answers on variant change and retains the exam list", async () => {
    dialogSupport();
    await mount();
    const group = live.types[0];
    fireEvent.click(screen.getByRole("button", {name: new RegExp("^×" + group.items.length + " .*" + group.title)}));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText(group.items[0].q)).toBeTruthy();
    fireEvent.click(dialog.getByText(group.items[0].o[group.items[0].a]));
    expect(dialog.getByRole("status").textContent).toMatch(/Correct/);
    fireEvent.click(dialog.getByRole("button", {name: "Next question"}));
    expect(dialog.queryByRole("status")).toBeNull();
    expect(dialog.getByText(group.items[1].q)).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", {name: "Close questions"}));
    fireEvent.click(screen.getByRole("button", {name: /By exam/}));
    expect(screen.getAllByRole("link").map(link => link.getAttribute("href"))).toContain("/maths-pyqs/topic/discount/ssc-cgl-pyst");
  });

  it.each([0, live.sets.length-1])("launches only the displayed representatives for set index %i", async page => {
    await mount();
    const set = live.sets[page];
    fireEvent.change(screen.getByLabelText("Choose set"), {target:{value:String(page)}});
    expect(screen.getAllByRole("listitem").length).toBe(set.length);
    fireEvent.click(screen.getByRole("button", {name: /Start set/}));
    fireEvent.click(screen.getByRole("button", {name: "Start Test"}));
    const url = new URL(push.mock.calls[0][0], "https://study.test");
    expect(url.pathname).toBe("/test");
    expect(url.searchParams.get("id")).toBe("saved-custom");
    const quiz = JSON.parse(sessionStorage.getItem("sp_saved_custom_quiz")!);
    const qs = quiz.sections[url.searchParams.get("section")!];
    expect(qs.map((q: { quid: string }) => q.quid)).toEqual(set.map(g => g.items[0].id));
    expect(qs[0].topic).toBe("Discount · ×" + set[0].items.length);
  });
});

describe("Discount formula practice", () => {
  it("accounts for every distinct question in exactly one collection", () => {
    const { methods, extra, other } = bank;
    expect([methods.length, questionCount(methods), questionCount(extra), questionCount(other)]).toEqual([60,1867,93,231]);
    expect(methods.every(g => g.rule && g.parts?.length && g.items.length > 1)).toBe(true);
    const all = [...methods, ...extra, ...other].flatMap(g => g.items.map(q => q.id));
    expect(all.length).toBe(ids.length);
    expect(new Set(all)).toEqual(new Set(ids));
    const sets = makeSets(methods);
    expect(sets.map(s => s.length)).toEqual([20,20,20]);
    expect(sets.map(questionCount)).toEqual([1492,269,106]);
    expect(new Set(methods.map(m => m.items[0].id)).size).toBe(methods.length);
    const sizes = methods.map(m => m.items.length);
    expect(sizes).toEqual([...sizes].sort((a,b) => b - a));
    expect(other.some(g => g.title.includes("Rectangle"))).toBe(true);
  });

  it("combines equivalent rates, keeps inverse operations separate and filters variants", async () => {
    dialogSupport();
    await mount(false);
    const net = live.methods.find(g => g.title === "Equivalent discount")!;
    expect(bank.methods.find(g => g.method === "net")?.parts?.map(p => p.items.length)).toEqual([78,61,4]);
    expect(net.parts?.flatMap(p => p.items)).toEqual(net.items);
    const first = screen.getAllByRole("listitem");
    expect(first).toHaveLength(20);
    expect(screen.getByText("Reverse successive discounts")).toBeTruthy();
    expect(screen.getByText("Price after successive discounts")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Show formulas"));
    expect(screen.queryByText(net.rule!)).toBeNull();
    fireEvent.click(screen.getByRole("button", {name: new RegExp("×" + net.items.length + " · View questions for Equivalent discount")}));
    const modal = within(screen.getByRole("dialog"));
    expect(modal.getByText(net.items[0].q)).toBeTruthy();
    fireEvent.change(modal.getByLabelText("Question type"), {target:{value:"2"}});
    expect(modal.getByText(net.parts![2].items[0].q)).toBeTruthy();
    expect(within(modal.getByLabelText("Jump to question")).getAllByRole("option")).toHaveLength(net.parts![2].items.length);
    fireEvent.click(modal.getByRole("button", {name:"Close questions"}));
    fireEvent.click(screen.getByRole("button", {name:/Special cases/}));
    expect(screen.getByText(live.extra[0].title)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", {name:/Related topics/}));
    expect(screen.getByText(live.other[0].title)).toBeTruthy();
  });

  it("retries a missed method, advances on success, and saves the original question locally", async () => {
    dialogSupport();
    await mount(false);
    const [a, b] = live.methods[0].items;
    fireEvent.click(screen.getByText("Smart practice"));
    const modal = within(screen.getByRole("dialog"));
    fireEvent.click(modal.getByLabelText("Save for revision"));
    fireEvent.click(modal.getByText(a.o[(a.a + 1) % 4]));
    fireEvent.click(modal.getByText("Try similar"));
    expect(modal.getByText(b.q)).toBeTruthy();
    expect(modal.getByText(live.methods[0].title)).toBeTruthy();
    fireEvent.click(modal.getByText(b.o[b.a]));
    fireEvent.click(modal.getByText("Next method"));
    expect(modal.getByText(live.methods[1].title)).toBeTruthy();
    for (let i = 1; i < SET_SIZE; i++) fireEvent.click(modal.getByText("Skip method"));
    expect(modal.getByText("1 of 20 methods solved")).toBeTruthy();
    expect(modal.getByText(/1 after a retry/)).toBeTruthy();
    cleanup();
    await mount(false);
    fireEvent.click(screen.getByLabelText("Saved for revision (1)"));
    expect(within(screen.getByRole("dialog")).getByText(a.q)).toBeTruthy();
  });

  it.each([0,1,2])("starts set index %i with only its 20 examples in the site test engine", async page => {
    await mount(false);
    const set = makeSets(live.methods)[page];
    fireEvent.click(screen.getByText("Set " + (page + 1)));
    fireEvent.click(screen.getByRole("button", {name:/Start set/}));
    fireEvent.click(screen.getByRole("button", {name:"Start Test"}));
    const url = new URL(push.mock.calls[0][0], "https://study.test");
    const quiz = JSON.parse(sessionStorage.getItem("sp_saved_custom_quiz")!);
    expect(url.pathname).toBe("/test");
    const qs = quiz.sections[url.searchParams.get("section")!];
    expect(qs.map((q: { quid: string }) => q.quid)).toEqual(set.map(g => g.items[0].id));
    expect(qs[0].topic).toBe("Discount · ×" + set[0].items.length);
  });
});

describe("Discount formula sheet", () => {
  it("links the worked notes to all three collections with no repeated or missing PYQs", () => {
    const pages = getNotebook(bank);
    expect(pages).toHaveLength(104);
    expect(pages.every(p => p.question && p.answer && p.formula && p.steps.length >= 3 && p.practice.items.length)).toBe(true);
    for (const rule of quickRules) {
      expect(pages.some(p => p.method === rule.method)).toBe(true);
    }
    for (const page of pages) {
      expect(page.hindi).toMatch(/[\u0900-\u097f]/);
      expect(new Set(page.choices).size).toBe(4);
      expect(page.choices[page.correct]).toBeTruthy();
      expect(page.practice.rule).not.toMatch(/[\[\]]/);
    }
    const covered = pages.flatMap(p => p.practice.items.map(q => q.id));
    expect(covered.length).toBe(ids.length);
    expect(new Set(covered)).toEqual(new Set(ids));
  });

  it("keeps Unique Questions after All types and opens the selected formula's own practice group", async () => {
    dialogSupport();
    await mount(false);
    const tabs = within(screen.getByRole("group", { name: "Browse Discount" })).getAllByRole("button");
    expect(tabs.slice(0,5).map(t => t.textContent?.replace(/[0-9]/g, "").trim())).toEqual(["Methods","All types","Unique Questions","By exam","Formula Sheet"]);
    fireEvent.click(tabs[4]);
    await screen.findByRole("heading", {name:"Discount amount"}, {timeout:8000});
    expect(document.querySelectorAll(".dn-rule")).toHaveLength(6);
    expect(document.querySelectorAll(".dn-frac")).toHaveLength(9);
    fireEvent.click(screen.getByRole("button", {name:/^Example for Single discount/}));
    const example = screen.getByRole("article", {name:"Equivalent discount"});
    expect(example.querySelector("[lang=hi]")?.textContent).toMatch(/छूट/);
    expect(example.querySelector(".dn-right")?.textContent).toContain("28%");
    fireEvent.click(screen.getByRole("button", {name:"Formulas", pressed:false}));
    fireEvent.click(screen.getByRole("button", {name:"Examples"}));
    const first = await screen.findByRole("article",{ name:"Profit after markup and discount" },{timeout:8000});
    expect(within(first).getAllByRole("listitem")).toHaveLength(5);
    fireEvent.click(screen.getByRole("button", {name:"Next formula"}));
    expect(screen.getByRole("article", {name:"Cost from discount and profit"})).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox"), {target:{value:"equivalent discount"}});
    fireEvent.click(screen.getByRole("button", {name:/13 Equivalent discount/}));
    fireEvent.click(screen.getByRole("button", {name:"×" + live.methods.find(g => g.method === "net")!.items.length + " PYQs"}));
    expect(screen.getByRole("dialog",{name:"Equivalent discount"})).toBeTruthy();
    fireEvent.click(screen.getByRole("button",{name:"Close questions"}));
    fireEvent.change(screen.getByLabelText("Go to formula page"), {target:{value:String((screen.getByLabelText("Go to formula page") as HTMLSelectElement).options.length - 1)}});
    expect(screen.getByRole("button", {name:"Next formula"}).hasAttribute("disabled")).toBe(true);
    fireEvent.click(tabs[0]);
    expect(screen.getByRole("button",{name:/Smart practice/})).toBeTruthy();
  }, 35000);
});

it("opens Average basics, bilingual examples and a test from the current methods", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ok: true, json: async () => correctTopics(source, "ssc")}));
  render(<MathsPyqsClient mode="topic" topicName="average"/>);
  fireEvent.click(await screen.findByRole("button", {name:"Formula Sheet"}, {timeout:8000}));
  await screen.findByRole("heading", {name:"Sum and mean"}, {timeout:8000});
  expect(document.querySelector(".dn-rule h3")?.textContent).toBe("Sum and mean");
  fireEvent.click(screen.getByRole("button", {name:"Example for Sum and mean"}));
  const example = screen.getByRole("article", {name:"Sum and mean"});
  expect(example.querySelector("[lang=hi]")?.textContent).toContain("औसत");
  expect(example.querySelector(".dn-right")?.textContent).toContain("104");
  fireEvent.click(screen.getByRole("button", {name:/Methods/}));
  fireEvent.click(screen.getByRole("button", {name:/Start set/}));
  fireEvent.click(screen.getByRole("button", {name:"Start Test"}));
  const quiz = JSON.parse(sessionStorage.getItem("sp_saved_custom_quiz")!);
  const section = new URL(push.mock.calls[0][0], "https://study.test").searchParams.get("section")!;
  expect(quiz.sections[section][0].topic).toMatch(/^Average · ×/);
});

describe("Full type tests in the StudyPlanner engine", () => {
  const correctedTopic = correctTopics(source, "ssc").topicTree.find(t => t.name === "Profit and Loss")!;
  const profit = topicBank(correctedTopic.name, "ssc", correctedTopic.exams, source.questions);
  async function openTypes() {
    dialogSupport();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ok: true, json: async () => correctTopics(source, "ssc")}));
    render(<MathsPyqsClient mode="topic" topicName="profit-and-loss"/>);
    fireEvent.click(await screen.findByRole("button", {name:/All types/}, {timeout:8000}));
  }

  function checkLaunch(ids: string[]) {
    fireEvent.click(screen.getByRole("button", {name:"Start Test"}));
    const url = new URL(push.mock.calls[0][0], "https://study.test");
    expect(url.pathname).toBe("/test");
    expect(url.searchParams.get("id")).toBe("saved-custom");
    expect(url.searchParams.get("mode")).toBe("reattempt");
    const quiz = JSON.parse(sessionStorage.getItem("sp_saved_custom_quiz")!);
    const qs = quiz.sections[url.searchParams.get("section")!];
    expect(qs.map((q: { quid: string }) => q.quid)).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
    expect(JSON.parse(sessionStorage.getItem("sp_test_preview")!).qs).toBe(ids.length);
    expect(quiz.meta.duration_seconds).toBe(Math.max(5, Math.round(ids.length * 0.72)) * 60);
  }

  it("starts one representative from all 52 Profit and Loss types even from the last page", async () => {
    await openTypes();
    fireEvent.change(screen.getByLabelText("Choose set"), {target:{value:"2"}});
    expect(screen.getByRole("button", {name:/Start set · 12 Qs/})).toBeTruthy();
    fireEvent.click(screen.getByRole("button", {name:"Start all 52 types"}));
    checkLaunch(profit.types.map(g => g.items[0].id));
  });

  const unique = groupBySolution(correctedTopic.name, profit.types);
  async function openUnique() {
    await openTypes();
    fireEvent.click(screen.getByRole("button", {name:"Unique Questions"}));
    return screen.getByRole("region", {name:"Unique Questions"});
  }

  it("shows independent solving patterns and launches the full selection from any set", async () => {
    const list = await openUnique();
    expect(unique.length).toBeGreaterThan(profit.types.length);
    expect(unique.length).toBeLessThan(profit.sources.size);
    const rows = [...list.querySelectorAll("li")];
    expect(rows.map(row => row.querySelector("h2")?.textContent)).toEqual(unique.slice(0,SET_SIZE).map(g => g.title));
    const first = within(rows[0]);
    const q = unique[0].items[0];
    fireEvent.click(first.getByText(q.o[q.a]));
    expect(first.getByRole("status").textContent).toContain("Correct");
    fireEvent.click(first.getByRole("button", {name:"Save for revision"}));
    expect(first.getByRole("button", {name:"Save for revision", pressed:true})).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Choose unique set"), {target:{value:"1"}});
    fireEvent.change(screen.getByLabelText("Choose unique set"), {target:{value:"0"}});
    expect(within(list).getByRole("status").textContent).toContain("Correct");
    fireEvent.change(screen.getByLabelText("Choose unique set"), {target:{value:"2"}});
    fireEvent.click(within(list).getByText("Start all " + unique.length + " questions"));
    checkLaunch(unique.map(g => g.items[0].id));
    const questions = Object.values(JSON.parse(sessionStorage.getItem("sp_saved_custom_quiz")!).sections).flat();
    expect(questions[0]).toMatchObject({topic: "Profit and Loss · ×" + unique[0].items.length});
  });

  it("filters the complete test to patterns with a single question", async () => {
    const list = await openUnique();
    const singles = unique.filter(g => g.items.length === 1);
    fireEvent.click(within(list).getByText("×1 only (" + singles.length + ")"));
    expect([...list.querySelectorAll(".ds-row button")].every(b => b.textContent === "×1")).toBe(true);
    fireEvent.click(within(list).getByText("Start all " + singles.length + " questions"));
    checkLaunch(singles.map(g => g.items[0].id));
  });

  it("launches only the current unique set when requested", async () => {
    const list = await openUnique();
    fireEvent.change(screen.getByLabelText("Choose unique set"), {target:{value:"1"}});
    fireEvent.click(within(list).getByText("Start set · 20 Qs"));
    checkLaunch(unique.slice(20,40).map(g => g.items[0].id));
  });

  it("opens and launches all IDs behind a solving pattern, including the example", async () => {
    const list = await openUnique();
    fireEvent.click(list.querySelector(".ds-row button")!);
    const modal = within(screen.getByRole("dialog"));
    fireEvent.click(modal.getByRole("button", {name:"Start all " + unique[0].items.length + " questions"}));
    checkLaunch(unique[0].items.map(q => q.id));
  });

  it("starts every variant of the first type from the beginning even when browsing a later question", async () => {
    await openTypes();
    fireEvent.click(screen.getByRole("button", {name:/^×371 · View questions/}));
    const modal = within(screen.getByRole("dialog"));
    fireEvent.click(modal.getByRole("button", {name:"Next question"}));
    fireEvent.click(modal.getByRole("button", {name:"Start all 371 questions"}));
    expect(document.querySelector(".ds-dialog")).toBeNull();
    checkLaunch(profit.types[0].items.map(q => q.id));
    expect(JSON.parse(sessionStorage.getItem("sp_test_preview")!).section).toBe("SSC · Profit and Loss · Type 1");
  });

  it("respects the selected subgroup in the variant dialog", async () => {
    dialogSupport();
    await mount(false);
    const group = live.methods.find(m => m.method === "net")!;
    const part = group.parts![1];
    fireEvent.click(screen.getByRole("button", {name:/View questions for Equivalent discount/}));
    const modal = within(screen.getByRole("dialog"));
    fireEvent.change(modal.getByLabelText("Question type"), {target:{value:"1"}});
    fireEvent.click(modal.getByRole("button", {name:"Start all " + part.items.length + " questions"}));
    checkLaunch(part.items.map(q => q.id));
  });
});
