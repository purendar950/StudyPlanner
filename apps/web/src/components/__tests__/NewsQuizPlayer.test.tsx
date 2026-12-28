// @vitest-environment jsdom
import { loadNewsQuiz, saveNewsQuiz } from "@/lib/news-quiz-storage";
import {cleanup,fireEvent,render,screen} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import Player from "@/app/test/page";
import type { QuizQuestion, StoredResultRecord } from "@/lib/types";
import { articles } from "../current-affairs/daily-editions";
import { assembleNewsQuiz } from "../current-affairs/news-quiz";

const push = vi.fn();
const params = new URLSearchParams({id:"saved-custom",section:"Current Affairs",ak:"current-affairs",mode:"reattempt"});
vi.mock("next/navigation",()=>({useRouter:()=>({push}),useSearchParams:()=>params}));
vi.mock("@/lib/supabase",()=>({getLocalProfile:()=>({id:"student",username:"learner"})}));
vi.mock("@/lib/api",()=>({apiJson:async()=>({saved:{},attempts:[]}),apiFetch:async()=>({ok:true})}));
vi.mock("@/components/ai/FreeAiProviderStrip",()=>({useAiShortLabel:()=>"AI"}));
vi.mock("@/components/ai/AiTutorModal",()=>({AiTutorModal:()=>null}));
vi.mock("@/components/test/VerifyWithAiBar",()=>({VerifyWithAiBar:()=>null}));
vi.mock("@/components/SaveQuestionModal",()=>({SaveQuestionModal:()=>null}));
vi.mock("@/components/test/TestModals",()=>({
  TestModals:({onSubmitQuiz}:{onSubmitQuiz:()=>void})=><button onClick={onSubmitQuiz}>Submit answers</button>,
}));
vi.mock("@/components/test/ResultDashboard",()=>({
  ResultDashboard:({record,onBack}:{record:StoredResultRecord;onBack:()=>void})=>
    <button onClick={onBack}>Score {record.payload.score} of {record.payload.total}</button>,
}));

afterEach(()=>{params.delete("newsId");params.set("mode","reattempt");cleanup();sessionStorage.clear();localStorage.clear();push.mockClear();});
it.each(["ediquity","tcs"])("scores a multi-month quiz in the %s test engine and returns to quizzes",async iface=>{
  const section="science-technology";
  const months=["2026-01","2026-03"].map(month=>({month,
    count:articles.filter(a=>a.newsMonth===month && a.topicSlug===section).length}));
  const quiz=assembleNewsQuiz({section,months},"Sci-Tech",2);
  sessionStorage.setItem("sp_saved_custom_quiz",JSON.stringify(quiz));
  params.set("interface",iface);
  params.set("run",iface==="tcs"?"practice_notimer":"cbt");
  const {container}=render(<Player/>);
  await screen.findByText("Ready");
  fireEvent.click(screen.getByRole("button",{name:"Next"}));
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByText("I am ready to begin"));
  await screen.findByText(/Fill in the blank/);
  const first=(quiz.sections["Current Affairs"] as QuizQuestion[])[0];
  expect(container.querySelector(".cbt-shell")?.classList.contains("ui-tcs")).toBe(iface==="tcs");
  const choices=container.querySelectorAll(".cbt-opt");
  expect(choices).toHaveLength(4);
  fireEvent.click(choices[Number(first.answer)-1]);
  if (iface==="tcs") expect(await screen.findByText(/News of .*2026/)).toBeTruthy();
  fireEvent.click(screen.getByText("Submit answers"));
  fireEvent.click(await screen.findByText("Score 2 of 4"));
  expect(push).toHaveBeenCalledWith("/current-affairs?tab=quiz");
});

it("reopens the exact TCS no-timer quiz after another quiz and loss of tab storage",async()=>{
  const month = "2026-01";
  const scope = {months:[{month,count:articles.filter(a=>a.newsMonth===month).length}]};
  const quiz = assembleNewsQuiz(scope,"January",3);
  const other = assembleNewsQuiz(scope,"January again",4);
  const id = await saveNewsQuiz("student","learner",quiz);
  await saveNewsQuiz("student","learner",other);
  sessionStorage.clear();
  expect(await loadNewsQuiz("another-student",id)).toBeNull();
  expect(await loadNewsQuiz("student",id)).toEqual(quiz);
  params.delete("mode");
  params.set("interface","tcs");
  params.set("run","practice_notimer");
  params.set("newsId",id);
  const {container}=render(<Player/>);
  await screen.findByText("Ready");
  fireEvent.click(screen.getByRole("button",{name:"Next"}));
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByText("I am ready to begin"));
  await screen.findByText(/Fill in the blank/);
  const first=(quiz.sections["Current Affairs"] as QuizQuestion[])[0];
  fireEvent.click(container.querySelectorAll(".cbt-opt")[Number(first.answer)-1]);
  expect(await screen.findByText(/News of .*2026/)).toBeTruthy();
  fireEvent.click(screen.getByText("Submit answers"));
  expect(await screen.findByText("Score 2 of 6")).toBeTruthy();
});

it.each([null, "bad-id", "1700000000000-"+"a".repeat(32)])("offers the quiz picker for a missing quiz (%s)", async id=>{
  params.delete("mode");
  params.set("run","practice_notimer");
  params.set("interface","tcs");
  if (id) {
    params.set("newsId",id);
    sessionStorage.setItem("sp_saved_custom_quiz",JSON.stringify({meta:{id:"saved-custom",attemptsKey:"current-affairs"},
      sections:{"Current Affairs":[{quid:"ca_other"}]}}));
  }
  render(<Player/>);
  fireEvent.click(await screen.findByRole("button",{name:/Choose Current Affairs quiz/}));
  expect(push).toHaveBeenCalledWith("/current-affairs?tab=quiz");
  expect(screen.queryByText(/Saved Questions|Retry/)).toBeNull();
});
