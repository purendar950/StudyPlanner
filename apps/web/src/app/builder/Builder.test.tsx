// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { callAiChat } from "@/lib/ai-client";
import { apiJson } from "@/lib/api";
import BuilderPage from "./page";

vi.mock("@/lib/api", () => ({ apiJson: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ getLocalProfile: () => ({ id: "test" }) }));
vi.mock("@/lib/ai-client", () => ({ formatAiMarkdown: (s: string) => s, loadAiConfig: () => ({}), getActiveProvider: () => null, getActiveBuiltinId: () => "pollinations", callAiChat: vi.fn() }));
vi.mock("@/components/ai/AiSettingsModal", () => ({ AiSettingsModal: () => null }));
vi.mock("@/components/ai/FreeAiProviderStrip", () => ({
  FreeAiProviderStrip: () => null, useAiShortLabel: () => "Test AI",
}));

const facets = {
  isPaid: false, activePkgs: [], years: ["2026", "2025"], subjects: ["Maths", "Science"],
  topicsBySubject: { Maths: ["Ratio", "Profit and Loss"], Science: ["Motion"] },
  exams: ["cgl","chsl","mts","cpo","ntpc-ug","group-d","alp"].map(id => ({
    id, label: id.toUpperCase(), board: "exam", freeTests: 3, paidTests: 2,
  })), totalCatalogTests: 35,
};

const api = vi.mocked(apiJson);
function bodyFor(url: string) {
  const call = api.mock.calls.find(([path]) => path === url);
  return JSON.parse(String(call?.[1]?.body));
}

beforeEach(() => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn() });
  window.history.replaceState(null, "", "/builder");
  vi.mocked(callAiChat).mockReset();
  api.mockReset();
  api.mockImplementation(async (path, init) => {
    if (path === "/builder/facets") return facets;
    if (path === "/builder/saved") return { items: [] };
    if (path === "/builder/save") return { id: "test-1", isPinned: true };
    if (path === "/builder/find") {
      const { offset } = JSON.parse(String(init?.body));
      return {
        quiz: { meta: { title: "PYQ practice" }, sections: { Matches: [1, 2].map(n => ({
          id: "q" + n, question: { en: "A train crosses a platform " + n, hi: "हिन्दी प्रश्न " + n },
          sourceTitle: "Shift " + n, sourceExam: "cgl", sourceYear: "2026", matchType: "exact",
          option_1: { en: "120 m" },
        })) } }, manifest: { id: "matches" },
        report: { totalTestsMatched: 72, totalTestsScanned: 60, totalPoolMatched: 2, lockedTestsCount: 0,
          search: { exams: [], years: [], offset, nextOffset: offset ? null : 60, previousOffset: 0, batchSize: 60 } },
      };
    }
    if (path === "/builder/parse") return {
      usedAi: false,
      blueprint: { title: "Full mock", exams: ["alp"], years: [], difficulty: "all",
        shuffle: true, onlyMistakes: false, excludeAttempted: false, durationMinutes: 10,
        correctScore: 1, negativeScore: 0.33,
        sections: [{ name: "Science", subject: "Science", topics: [], count: 10 }] },
    };
    if (path === "/builder/generate") {
      const draft = JSON.parse(String(init?.body));
      return { status: "ready", manifest: { id: "sample" },
        quiz: { meta: { title: draft.title, duration_seconds: 600, section_order: ["A"] },
          sections: { A: [{ id: "q1", question: { en: "Question text" }, matchType: "all" }] } },
        report: { totalRequested: 10, totalMatched: 10, totalTestsScanned: 3, totalTestsMatched: 8,
          totalSourcesUsed: 5, sourcesUsed: [], lockedTestsCount: 0, warnings: [] } };
    }
    throw Error("Unexpected request");
  });
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("keeps selected exams visible and posts the edited filters and topics", async () => {
  render(<BuilderPage />);
  await screen.findByText("Show all 7 exams");
  expect(screen.queryByRole("button", { name: /ALP/ })).toBeNull();
  const search = screen.getByLabelText("Search exams");
  fireEvent.change(search, { target: { value: "alp" } });
  fireEvent.click(screen.getByRole("button", { name: /ALP/ }));
  fireEvent.change(search, { target: { value: "" } });
  expect(screen.getByRole("button", { name: /ALP/ }).closest("button")?.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByText("Clear years"));
  fireEvent.click(screen.getByRole("button", { name: "2025" }));
  fireEvent.change(screen.getByLabelText("Add topic"), { target: { value: "Ratio, ratio, Tax" } });
  fireEvent.click(screen.getByLabelText("Remove Tax"));
  fireEvent.click(screen.getByText("Skip attempted"));
  fireEvent.click(screen.getByText("My mistakes only"));
  fireEvent.change(screen.getByLabelText("Minutes"), { target: { value: "45" } });
  fireEvent.click(screen.getByText("Build from filters"));
  await screen.findByText(/Some candidate papers/);
  expect(bodyFor("/builder/generate")).toMatchObject({
    exams: ["cgl", "alp"], years: ["2025"], onlyMistakes: true, excludeAttempted: false,
    durationMinutes: 45, sections: [{ topics: ["profit and loss", "Ratio"] }],
  });
});

it("waits for an explicit AI build, previews the result and clears it after edits", async () => {
  render(<BuilderPage />);
  await screen.findByText("Show all 7 exams");
  fireEvent.click(screen.getByText("CGL full mock"));
  expect(api.mock.calls.some(([path]) => path === "/builder/parse")).toBe(false);
  fireEvent.click(screen.getByText("Build with AI"));
  await screen.findByText("Full mock");
  expect(bodyFor("/builder/parse").prompt).toContain("Tier 1");
  expect(bodyFor("/builder/generate").exams).toEqual(["alp"]);
  fireEvent.click(screen.getByText(/Preview Qs/));
  expect(screen.getByText("No topic filter")).toBeTruthy();
  fireEvent.click(screen.getByText("Save to Cloud"));
  await screen.findByText(/Saved to Cloud/);
  expect(bodyFor("/builder/save").manifest.id).toBe("sample");
  fireEvent.click(screen.getByText("Add section"));
  expect(screen.queryByText(/Start Test/)).toBeNull();
  expect(screen.getByLabelText("Requested questions").textContent).toBe("35");
});

it("allows a retry after catalogue failure and keeps free plan information visible", async () => {
  api.mockImplementationOnce(async () => ({ items: [] })).mockRejectedValueOnce(Error("Catalogue offline"));
  render(<BuilderPage />);
  fireEvent.click(await screen.findByText("Retry"));
  await screen.findByText(/Free plan/);
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(screen.getByText("Reset filters"));
  expect(screen.getByText("Any exam")).toBeTruthy();
  expect(screen.getByText("21 free")).toBeTruthy();
});

it("invalidates the old result before a pending topic commits on blur", async () => {
  render(<BuilderPage />);
  await screen.findByText("Show all 7 exams");
  fireEvent.click(screen.getByText("Build from filters"));
  await screen.findByText(/Start Test/);
  const topic = screen.getByLabelText("Add topic");
  fireEvent.change(topic, { target: { value: "Ratio" } });
  expect(screen.queryByText(/Start Test/)).toBeNull();
  fireEvent.blur(topic);
  expect(screen.getByLabelText("Remove Ratio")).toBeTruthy();
});

it("bypasses AI for exact text and saves just the checked hits", async () => {
  render(<BuilderPage/>);
  await screen.findByText("Show all 7 exams");
  fireEvent.click(screen.getByText("Find questions"));
  fireEvent.click(screen.getByText("Exact wording"));
  fireEvent.change(screen.getByLabelText("Search question text"), { target: { value: "crosses a platform" } });
  fireEvent.change(screen.getByLabelText("Exam"), { target: { value: "cgl" } });
  fireEvent.click(screen.getByText("Search PYQs"));
  await screen.findByText("2 matching questions");
  expect(callAiChat).not.toHaveBeenCalled();
  expect(bodyFor("/builder/find")).toMatchObject({ exam: "cgl", mode: "exact", concepts: [] });
  fireEvent.click(screen.getByText("हिन्दी"));
  await screen.findByText("हिन्दी प्रश्न 2");
  fireEvent.click(screen.getByLabelText("Select question 1"));
  expect(screen.getByText("Practice (1)")).toBeTruthy();
  fireEvent.click(screen.getByText("Save test"));
  await screen.findByText("Saved");
  expect(bodyFor("/builder/save")).toMatchObject({ selectedIds: ["q2"], manifest: { id: "matches" }, totalQuestions: 1 });
});

it("uses only short AI search phrases and reuses them for the next batch", async () => {
  vi.mocked(callAiChat).mockResolvedValue({ reply: '["train passes platform", null, "train passes platform"]', provider: "test", model: "test" });
  render(<BuilderPage/>);
  await screen.findByText("Show all 7 exams");
  fireEvent.click(screen.getByText("Find questions"));
  fireEvent.click(screen.getByText("A train crosses a platform"));
  fireEvent.click(screen.getByText("Search PYQs"));
  fireEvent.click(await screen.findByText("Search next papers"));
  await screen.findByText("Previous papers");
  expect(callAiChat).toHaveBeenCalledTimes(1);
  expect(bodyFor("/builder/find")).toMatchObject({ mode: "similar", concepts: ["train passes platform"] });
  const pages = api.mock.calls.filter(([path]) => path === "/builder/find");
  expect(JSON.parse(String(pages[1][1]?.body)).offset).toBe(60);
});

it("still searches when the provider fails", async () => {
  vi.mocked(callAiChat).mockRejectedValue(Error("Unavailable"));
  render(<BuilderPage/>);
  await screen.findByText("Show all 7 exams");
  fireEvent.click(screen.getByText("Find questions"));
  fireEvent.click(screen.getByText("Two successive discounts"));
  fireEvent.click(screen.getByText("Search PYQs"));
  await screen.findByText(/Searched with keywords/);
  expect(bodyFor("/builder/find").concepts).toEqual([]);
});

it("searches study material without sending notes to an AI provider or creating a mock", async () => {
  render(<BuilderPage/>);
  await screen.findByText("Show all 7 exams");
  fireEvent.click(screen.getByText("Find questions"));
  fireEvent.change(screen.getByLabelText("Source"), { target: { value: "study:personal" } });
  fireEvent.change(screen.getByLabelText("Search question text"), { target: { value: "successive discount" } });
  api.mockResolvedValueOnce({total:1, offset:0, nextOffset:null, items:[
    {kind:"note",title:"Maths revision",text:"Successive discount",url:"/courses/abc?video=lecture"},
  ]});
  fireEvent.click(screen.getByText("Search materials"));
  expect((await screen.findByText("Open source")).getAttribute("href")).toBe("/courses/abc?video=lecture");
  expect(bodyFor("/builder/materials")).toMatchObject({kind:"personal",query:"successive discount"});
  expect(screen.queryByText("Save test")).toBeNull();
  expect(callAiChat).not.toHaveBeenCalled();
});

it("answers with a source and only shares the selected record on an explicit explanation", async () => {
  history.replaceState(null,"","/builder?mode=chat");
  render(<BuilderPage/>);
  await screen.findByText("Show all 7 exams");
  expect(screen.getByText("Ask AI").closest("button")?.getAttribute("aria-pressed")).toBe("true");
  const source = {kind:"study",exact:true,topic:"indica",cards:[{
    kind:"fact", title:"History", text:"Who wrote Indica?", answer:"Megasthenes", url:"/general-awareness/history#fact-5",
  }]};
  api.mockResolvedValueOnce(source);
  fireEvent.click(screen.getByText("Who wrote Indica?"));
  await screen.findByText("Megasthenes");
  expect(screen.getByText("Open source").getAttribute("href")).toBe(source.cards[0].url);
  expect(callAiChat).not.toHaveBeenCalled();
  api.mockResolvedValueOnce(source);
  vi.mocked(callAiChat).mockResolvedValue({reply:"Explanation here",provider:"Test model",model:"test"});
  fireEvent.click(screen.getByText("हिन्दी में समझाएँ"));
  await screen.findByText("Explanation here");
  const messages = vi.mocked(callAiChat).mock.calls[0][0];
  expect(messages[0].content).toContain("Hindi");
  expect(JSON.parse(messages[1].content)).toEqual({text:"Who wrote Indica?",answer:"Megasthenes"});
  fireEvent.click(screen.getByLabelText("New chat"));
  expect(screen.queryByText("Megasthenes")).toBeNull();
});

it("keeps the quiz context for follow-ups, starts only on confirmation and saves the revised preview", async () => {
  render(<BuilderPage/>);
  await screen.findByText("Show all 7 exams");
  fireEvent.click(screen.getByText("Ask AI"));
  const draft = {topic:"discount",year:"2025",exam:"cgl",count:10,minutes:0,skip:false,run:"practice_notimer"};
  const quiz = {kind:"quiz",draft,questions:[{text:"First question",source:"CGL"}],available:1,
    coverage:{papers:1,catalog:3},correct:2,penalty:0.5,seconds:300,manifest:{meta:{title:"Original"}}};
  api.mockResolvedValueOnce(quiz);
  fireEvent.click(screen.getByText("Make a quiz"));
  await screen.findByText(/Which topic should I use/);
  expect(api.mock.calls.some(([path])=>path==="/builder/chat")).toBe(false);
  fireEvent.change(screen.getByLabelText("Message study assistant"),{target:{value:"SSC CGL discount"}});
  fireEvent.click(screen.getByLabelText("Send message"));
  await screen.findByText(/I found only 1 of 10/);
  expect(bodyFor("/builder/chat")).toEqual({intent:"quiz",message:"10 questions on SSC CGL discount"});
  expect(api.mock.calls.some(([path])=>path==="/builder/save")).toBe(false);
  const updated = {...quiz,draft:{...draft,minutes:8,run:"practice"},seconds:480,manifest:{meta:{title:"Updated"}}};
  api.mockResolvedValueOnce(updated);
  fireEvent.click(screen.getByText("8 minutes"));
  await screen.findByText(/8 min · \+2/);
  const turns = api.mock.calls.filter(([path])=>path==="/builder/chat");
  expect(JSON.parse(String(turns[1][1]?.body))).toMatchObject({draft,message:"8 minutes"});
  api.mockRejectedValueOnce(Error("Network unavailable"));
  fireEvent.click(screen.getByText("Start 1 question"));
  await screen.findByText("Network unavailable");
  expect(bodyFor("/builder/save")).toMatchObject({manifest:updated.manifest, totalQuestions:1});
  expect(callAiChat).not.toHaveBeenCalled();
});
