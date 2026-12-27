// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiJson } from "@/lib/api";
import { clearLocalAiConfig, loadAiConfig, saveAiConfig, syncAiConfigFromAccount } from "@/lib/ai-client";
import { FloatingAskAI } from "@/components/ai/FloatingAskAI";
import { StudyChat } from "./StudyChat";

const account = vi.hoisted(() => ({id:"student"}));
vi.mock("@/lib/supabase", () => ({ getLocalProfile: () => account }));
vi.mock("@/lib/api", () => ({ apiJson: vi.fn() }));

const api = vi.mocked(apiJson);
const config = { activeId:"own", providers:[
  { id:"own",name:"My provider",model:"math",baseUrl:"https://provider.example/v1",apiKey:"test-only" },
] };
const provider = vi.fn();
const open = () => render(<StudyChat aiLabel="My provider" iface="tcs" onSettings={vi.fn()} onSaved={vi.fn()}
    onBusy={vi.fn()} setIface={vi.fn()}/>);
const click = (name: string) => fireEvent.click(screen.getByRole("button",{name}));
function submit(message: string) {
  fireEvent.change(screen.getByLabelText("Message study assistant"), {target:{value:message}});
  click("Send message");
}
function payload(index: number) {
  return JSON.parse(provider.mock.calls[index][1].body);
}

beforeEach(() => {
  account.id = "student";
  localStorage.clear();
  api.mockReset().mockResolvedValue({kind:"teacher",accountId:"student"});
  provider.mockReset().mockImplementation(async () => new Response(JSON.stringify({
    choices:[{message:{content:"Lesson "+provider.mock.calls.length}}],
  })));
  vi.stubGlobal("fetch",provider);
  saveAiConfig(config,false);
});
afterEach(()=>{ cleanup(); clearLocalAiConfig(); vi.unstubAllGlobals(); });

it("uses the account's provider for teaching and retains only its own recent conversation",async ()=>{
  api.mockResolvedValueOnce({ok:true,config});
  clearLocalAiConfig();
  await syncAiConfigFromAccount();
  open();
  click("Personal AI Teacher");
  fireEvent.change(screen.getByLabelText("Teaching style"), {target:{value:"Hints only"}});
  fireEvent.change(screen.getByLabelText("Teaching language"), {target:{value:"Hinglish"}});
  submit("Teach me fractions");
  await screen.findByText("Lesson 1");
  expect(provider.mock.calls[0][0]).toBe("https://provider.example/v1/chat/completions");
  expect(payload(0).model).toBe("math");
  expect(payload(0).messages[0].content).toMatch(/Hinglish.*hint/);
  expect(JSON.stringify(api.mock.calls)).not.toContain("Teach me fractions");
  submit("What if I use thirds?");
  await screen.findByText("Lesson 2");
  expect(payload(1).messages.map((m:{content:string})=>m.content).slice(1)).toEqual([
    "Teach me fractions","Lesson 1","What if I use thirds?",
  ]);
  saveAiConfig({...config,providers:[{...config.providers[0],model:"english"}]},false);
  submit("A new topic");
  await screen.findByText("Lesson 3");
  expect(payload(2).messages.length).toBe(2);
  expect(payload(2).model).toBe("english");
});

it("only sends the editable revision prompt, keeping scores and personal notes private",async ()=>{
  api.mockResolvedValueOnce({kind:"study",topic:"tax",cards:[
    {kind:"note",title:"My course",text:"A private note",url:"/courses/1"},
  ]});
  open();
  submit("Search my notes for tax");
  await screen.findByText("A private note");
  expect(screen.queryByText("Explain")).toBeNull();
  api.mockResolvedValueOnce({kind:"progress",attempts:2,right:3,wrong:5,accuracy:37.5,sections:[
    {name:"Maths",right:3,wrong:5,skipped:2,accuracy:37.5},
  ]});
  submit("Review my progress");
  await screen.findByText("37.5% accuracy");
  click("Plan revision");
  expect(provider).not.toHaveBeenCalled();
  click("Send message");
  await screen.findByText("Lesson 1");
  expect(payload(0).messages[1].content).toContain("revision plan for Maths");
  expect(JSON.stringify(payload(0))).not.toMatch(/37.5|private note|test-only/);
});

it("denies access during a timed exam or after another account takes over",async ()=>{
  open();
  api.mockRejectedValueOnce(Object.assign(Error("Timed test"), {status:403}));
  submit("Teach me fractions");
  await screen.findByText("Timed test");
  account.id="other";
  expect(loadAiConfig().providers).toHaveLength(0);
  submit("Teach me fractions");
  await screen.findByText(/selection changed/);
  expect(provider).not.toHaveBeenCalled();
});

it("keeps a minimized floating session and offers the current topic without reading page contents",async ()=>{
  render(<FloatingAskAI pathname="/maths-pyqs/topic/discount" aiLabel="My provider" settingsOpen={false} onSettings={vi.fn()}/>);
  click("Ask AI");
  await screen.findByText("Practise this topic");
  click("Personal AI Teacher");
  fireEvent.click(screen.getByText("Teach this topic"));
  await screen.findByText("Lesson 1");
  expect(payload(0).messages[1].content).toBe("Teach me Discount");
  click("Minimize Ask AI");
  expect(screen.queryByRole("dialog")).toBeNull();
  click("Ask AI");
  expect(screen.getByText("Lesson 1")).toBeTruthy();
  click("New chat");
  expect(screen.queryByText("Lesson 1")).toBeNull();
});

it("keeps the draft when a provider fails without trying unrelated providers",async ()=>{
  open();
  provider.mockImplementation(async()=>new Response("upstream error",{status:429}));
  submit("Teach me ratio");
  await screen.findByText(/didn’t respond/);
  expect(provider).toHaveBeenCalledTimes(1);
  expect((screen.getByLabelText("Message study assistant") as HTMLTextAreaElement).value).toBe("Teach me ratio");
});

it("uses the student's lesson topic for quiz follow-ups, never the AI reply",async ()=>{
  open();
  submit("Teach me discount with examples");
  await screen.findByText("Lesson 1");
  api.mockResolvedValueOnce({kind:"quiz",draft:{topic:"discount",count:5,run:"practice_notimer",exam:""},
    available:0, questions:[], coverage:{papers:10,catalog:100}, manifest:null});
  submit("Quiz me");
  await screen.findByText(/No matches for discount/);
  expect(JSON.parse(String(api.mock.calls[1][1]?.body))).toEqual({message:"5 questions on discount",intent:"quiz"});
  expect(api.mock.calls.some(([url])=>url==="/builder/save")).toBe(false);
  expect(provider).toHaveBeenCalledTimes(1);
});

it("ignores an outdated config response after a model switch or sign-out",async ()=>{
  api.mockResolvedValueOnce({ok:true,config});
  const first = syncAiConfigFromAccount();
  saveAiConfig({...config,activeId:"puter"},false);
  await first;
  expect(loadAiConfig().activeId).toBe("puter");
  api.mockResolvedValueOnce({ok:true,config});
  const second = syncAiConfigFromAccount();
  account.id="other";
  expect(await second).toBeNull();
  expect(loadAiConfig().providers).toHaveLength(0);
});
