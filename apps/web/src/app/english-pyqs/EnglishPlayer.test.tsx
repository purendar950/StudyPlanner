// @vitest-environment jsdom
vi.mock("@/lib/study-bank", () => ({
  loadStudyBank: async (route: string) => (await fetch(route)).json(),
}));
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { readEnglishProgress, reviewKey } from "@/lib/english-review";
import Player from "../test/page";
import { EnglishPyqsClient } from "./EnglishPyqsClient";
import { buildQuiz, indexTopic } from "./topic-bank";

const push = vi.fn();
let search = new URLSearchParams();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), useSearchParams: () => search }));
vi.mock("@/lib/supabase", () => ({ getLocalProfile: () => ({id: "reader", username: "learner"}) }));
vi.mock("@/lib/api", () => ({apiJson: async () => ({saved: {}, attempts: []}), apiFetch: async () => ({ok:true})}));
vi.mock("@/components/ai/FreeAiProviderStrip", () => ({ useAiShortLabel: () => "AI" }));
vi.mock("@/components/ai/AiTutorModal", () => ({ AiTutorModal: () => null }));
vi.mock("@/components/test/VerifyWithAiBar", () => ({ VerifyWithAiBar: () => null }));
vi.mock("@/components/SaveQuestionModal", () => ({ SaveQuestionModal: () => null }));
vi.mock("@/components/test/TestModals", () => ({
  TestModals: ({onSubmitQuiz, onSaveAndExit}: {onSubmitQuiz: () => void; onSaveAndExit: () => void}) =>
    <><button onClick={onSubmitQuiz}>Finish English</button><button onClick={onSaveAndExit}>Pause English</button></>,
}));
vi.mock("@/components/test/ResultDashboard", () => ({
  ResultDashboard: ({onBack}: {onBack: () => void}) => <button onClick={onBack}>Back to English</button>,
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  push.mockClear();
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

async function begin() {
  await screen.findByText("Ready");
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByText("I am ready to begin"));
}

it("starts a passage card through the default picker, instructions and Ediquity player", async () => {
  const topic = { id: "rc", title: "Reading", questions: [
    { id: "rc:sample:1", q: "First prompt", o: ["Option here","There","Again","Never"], a: 0, passage: "Example text" },
  ] };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ name: "Comprehension", subs: [topic] }) }));
  const page = render(<EnglishPyqsClient category="comprehension" subcategory="rc"/>);
  const card = await screen.findByRole("article", {name: "Passage 1"});
  fireEvent.click(within(card).getByRole("button", { name: "Start test" }));
  fireEvent.click(screen.getByText("Start Test"));
  search = new URL(push.mock.calls[0][0], location.origin).searchParams;
  page.unmount();
  const player = render(<Player/>);
  await begin();
  expect(await screen.findByText("Option here")).toBeTruthy();
  expect(player.container.querySelector(".cbt-shell:not(.ui-tcs)")).toBeTruthy();
  expect(screen.getByText(/Timed CBT/)).toBeTruthy();
});

it("pauses a real English test, restores the choice and submits the attempt to its review", async () => {
  search = new URLSearchParams("id=saved-custom&english=ows&run=cbt&interface=tcs&mode=reattempt&mins=15");
  const ref = {category:"vocabulary", topic:"ows"};
  const bank = indexTopic({id:"ows",title:"OWS",questions:[
    {id:"one",q:"First prompt",o:["Here","There","Again","Never"],a:0},
    {id:"two",q:"Second prompt",o:["A","B","C","D"],a:1},
  ]});
  sessionStorage.setItem("sp_saved_custom_quiz", JSON.stringify(buildQuiz(ref, "OWS test", bank.title, bank.questions)));
  const page = render(<Player/>);
  await begin();
  fireEvent.click(await screen.findByText("Here"));
  fireEvent.click(screen.getByText("Pause English"));
  expect(push).toHaveBeenCalledWith("/english-pyqs/vocabulary/ows#tests");
  expect(readEnglishProgress(reviewKey(ref)).paused).toMatchObject({ keys: ["one","two"], iface: "tcs", runMode: "cbt", mins: 15 });
  page.unmount();
  search.delete("mode");
  search.set("resume", "1");
  render(<Player/>);
  await waitFor(() => expect(screen.getByText("Here").closest("button")?.className).toContain("selected"));
  fireEvent.click(screen.getByText("Finish English"));
  fireEvent.click(await screen.findByText("Back to English"));
  expect(push).toHaveBeenCalledWith("/english-pyqs/vocabulary/ows#review");
  const report = readEnglishProgress(reviewKey(ref));
  expect(report.paused).toBeUndefined();
  expect(report.choices).toEqual({one:0,two:-1});
  expect(report.history[0]).toMatchObject({right:1,wrong:0,skipped:1});
});
