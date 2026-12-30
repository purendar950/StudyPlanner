// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { apiJson } from "@/lib/api";
import { callAiChat, buildQuestionDigest, detectSubjectKind, modelCapabilities } from "@/lib/ai-client";
import type { QuizQuestion } from "@/lib/types";
import { AiTutorModal } from "../AiTutorModal";
import { collectFigures } from "../tutor-figures";

const student = vi.hoisted(()=>({id:"one"}));
vi.mock("@/lib/supabase",()=>({getLocalProfile:()=>student}));
vi.mock("@/lib/api",()=>({apiJson:vi.fn(),apiFetch:vi.fn()}));
vi.mock("../FreeAiProviderStrip",()=>({FreeAiProviderStrip:()=>null}));
vi.mock("../AiSettingsModal",()=>({AiSettingsModal:()=>null}));
const text = (en:string)=>({en,hi:""});
const q:QuizQuestion={id:"x",quid:"q1",question:text("What is 2+2?"),option_1:text("one"),
  option_2:text("four"),option_3:text("six"),option_4:text("eight"),correct_score:1,negative_score:0,
  answer:"2",solution_text:text("Official working"),subject:"Maths",topic:"Addition"};
const props={open:true,onClose:vi.fn(),question:q,qNum:1,quizId:"abc",showCheck:true,mode:"practice" as const,lang:"en" as const};
const request=vi.fn();
const api=vi.mocked(apiJson);
function send(value:string) {
  const input=screen.getByLabelText("Ask about this question");
  fireEvent.change(input,{target:{value}});
  fireEvent.keyDown(input,{key:"Enter"});
}
beforeEach(()=>{
  student.id="one";
  localStorage.clear();
  api.mockReset();
  request.mockReset().mockImplementation(async()=>new Response(JSON.stringify({
    choices:[{message:{content:"Reply "+request.mock.calls.length}}],
  })));
  vi.stubGlobal("fetch",request);
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});

it("does not invent a key, handles option E and uses subject boundaries",()=>{
  for(const subject of ["Science","Physics","General Science","Biology"]) {
    expect(detectSubjectKind({...q,subject})).toBe("science");
  }
  for(const answer of ["", "0","5","6","unknown"]) {
    const d=buildQuestionDigest({...q,answer},"en",true);
    expect(d.ansLine).toBe("Official answer unavailable");
    expect(d.systemPrompt).not.toContain("Correct Answer:");
  }
  expect(buildQuestionDigest({...q,answer:"5",option_5:"ten"},"en",true).ansLine).toContain("E) ten");
  expect(buildQuestionDigest({...q,answer:"5",option_image_5:"choice.png"},"en",true).ansLine).toContain("E) [diagram]");
  expect(modelCapabilities("openai/o3-mini").reasoning).toBe(true);
  expect(modelCapabilities("gpt-4o").vision).toBe(true);
  expect(modelCapabilities("custom-text").vision).toBe(false);
});

it("includes option diagrams but does not expose solution diagrams before reveal",()=>{
  const visual={...q, question:text('<img src="plot.png" alt="bar chart">'),option_image_2:"b.png",solution_image:"s.png"};
  expect(collectFigures(visual,"en",false).map(f=>f.src)).toEqual(["plot.png","b.png"]);
  expect(collectFigures(visual,"en",true).at(-1)?.label).toBe("Solution");
});

it("restores only the active student's chat, preserves hints and keeps solutions out of retries",async()=>{
  const view=render(<AiTutorModal {...props} showCheck={false}/>);
  send("Give a hint");
  await screen.findByText("Reply 1");
  expect(request.mock.calls[0][1].body).not.toContain("Official working");
  view.rerender(<AiTutorModal {...props}/>);
  expect(screen.getByText("Reply 1")).toBeTruthy();
  send("Explain this");
  await screen.findByText("Reply 2");
  expect(request.mock.calls[1][1].body).toContain("Official working");
  view.rerender(<AiTutorModal {...props} showCheck={false}/>);
  expect(screen.queryByText("Reply 2")).toBeNull();
  view.unmount();
  render(<AiTutorModal {...props}/>);
  expect(screen.getByText("Reply 2")).toBeTruthy();
  student.id="two";
  act(()=>{window.dispatchEvent(new Event("spProfileUpdated"));});
  expect(screen.queryByText("Reply 2")).toBeNull();
});

it("blocks external solution prompts, freeform answers and history during a timed CBT",async()=>{
  render(<AiTutorModal {...props} showCheck={false} mode="cbt"/>);
  expect(screen.queryByText("Open in ChatGPT")).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
  fireEvent.click(screen.getByText(/Concept Hint/));
  await screen.findByText("Reply 1");
  expect(request.mock.calls[0][1].body).not.toContain("Official working");
  expect(request.mock.calls[0][1].body).not.toContain("What is 2+2?");
  expect(localStorage.getItem("sp:tutor:v1:one")).toBeNull();
});

it("shows streamed text and cancels without saving an incomplete response",async()=>{
  request.mockImplementation(async()=>new Response(new ReadableStream({
    start(c){c.enqueue(new TextEncoder().encode('data: {"delta":"First step"}\n\n'));}
  }),{headers:{"content-type":"text/event-stream"}}));
  render(<AiTutorModal {...props}/>);
  send("Show steps");
  await screen.findByText("First step");
  fireEvent.click(screen.getByLabelText("Stop response"));
  await screen.findByDisplayValue("Show steps");
  expect(request.mock.calls[0][1].signal.aborted).toBe(true);
  expect(localStorage.getItem("sp:tutor:v1:one")).toBeNull();
});

it("never substitutes an AI-generated question or reveals a key in a related card button",async()=>{
  api.mockResolvedValueOnce({items:[]}).mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce({items:[{...q,quid:"other",sourceExam:"CGL",sourceYear:"2025"}]});
  render(<AiTutorModal {...props}/>);
  const related=screen.getByText(/3 Related PYQs/);
  fireEvent.click(related);
  await screen.findByText(/No verified questions/);
  fireEvent.click(related);
  await screen.findByText(/Could not load related/);
  send("Show related PYQs");
  await screen.findByText(/CGL 2025/);
  expect(screen.getByText("Reveal answer")).toBeTruthy();
  expect(request).not.toHaveBeenCalled();
});

it("replaces a retried turn and detects explicit answer conflicts",async()=>{
  render(<AiTutorModal {...props}/>);
  send("Explain");
  await screen.findByText("Reply 1");
  request.mockResolvedValueOnce(new Response(JSON.stringify({choices:[{message:{content:"Correct answer: A"}}]})));
  fireEvent.click(screen.getByLabelText("Retry"));
  await waitFor(()=>expect(screen.getByRole("alert").textContent).toContain("conflicts"));
  await screen.findByText("Correct answer: A");
  expect(screen.queryByText("Reply 1")).toBeNull();
  fireEvent.click(screen.getByLabelText("Edit message"));
  expect(screen.getByDisplayValue("Explain")).toBeTruthy();
});

it("limits context to the eight most recent exchanges from this provider", async()=>{
  const turns=Array.from({length:12},(_,i)=>({prompt:"Prompt "+i,reply:"Answer "+i,providerKey:"pollinations",model:"test"}));
  localStorage.setItem("sp:tutor:v1:one",JSON.stringify([{id:JSON.stringify(["abc","q1","en"])+":solution:2",turns}]));
  render(<AiTutorModal {...props}/>);
  send("Continue");
  await screen.findByText("Reply 1");
  const {messages}=JSON.parse(request.mock.calls[0][1].body);
  expect(messages).toHaveLength(18);
  expect(messages[1].content).toBe("Prompt 4");
  expect(messages.at(-1).content).toBe("Continue");
});

it("uses the configured reasoning model's completion budget on direct requests",async()=>{
  await callAiChat([{role:"user",content:"Calculate"}],
    {id:"test",name:"Test",model:"o3-mini",baseUrl:"https://ai.example.test/v1",apiKey:"fixture"});
  const body=JSON.parse(request.mock.calls[0][1].body);
  expect(body.max_completion_tokens).toBeGreaterThanOrEqual(3000);
  expect(body.temperature).toBeUndefined();
  expect(body.max_tokens).toBeUndefined();
});
