// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { apiJson, apiFetch } from "@/lib/api";
import { clearLocalAiConfig, loadAiConfig, saveAiConfig, syncAiConfigFromAccount } from "@/lib/ai-client";
import { FloatingAskAI } from "@/components/ai/FloatingAskAI";
import { StudyChat } from "./StudyChat";

const account = vi.hoisted(() => ({id:"student"}));
vi.mock("@/lib/supabase", () => ({ getSupabase: () => null, getLocalProfile: () => account }));
vi.mock("@/lib/api", () => ({ apiJson: vi.fn(), apiFetch: vi.fn() }));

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
  click("Chat options");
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

it("sends only a brief revision summary and excludes notes, raw scores and attempt IDs",async ()=>{
  api.mockResolvedValueOnce({kind:"study",topic:"tax",cards:[
    {kind:"note",title:"My course",text:"A private note",url:"/courses/1"},
  ]});
  open();
  submit("Search my notes for tax");
  await screen.findByText("A private note");
  expect(screen.queryByText("Explain")).toBeNull();
  const progress = {kind:"progress",attempts:2,right:3,wrong:5,accuracy:37.5,sections:[
    {name:"Maths",right:3,wrong:5,skipped:2,accuracy:37.5},
  ],topics:[{name:"Discount",right:1,wrong:3,skipped:2,accuracy:25}],id:"never-send"};
  api.mockResolvedValueOnce(progress);
  submit("Review my progress");
  await screen.findByText("37.5% accuracy");
  expect(await screen.findByText("Discount · 25%")).toBeTruthy();
  fireEvent.click(screen.getAllByRole("button",{name:"Plan revision"})[0]);
  api.mockResolvedValueOnce(progress);
  expect(provider).not.toHaveBeenCalled();
  click("Send message");
  await screen.findByText("Lesson 1");
  expect(payload(0).messages[1].content).toContain("revision plan for Discount");
  expect(payload(0).messages[1].content).toContain('"accuracyPercent":25');
  expect(JSON.stringify(payload(0))).not.toMatch(/37.5|private note|test-only|never-send|skipped/);
  expect(JSON.stringify(localStorage)).not.toContain("Lesson 1");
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
  fireEvent.click(await screen.findByText("Explain Discount"));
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

it("shows a sent message immediately, lets the student type ahead and keeps conversational context",async ()=>{
  open();
  const input=screen.getByLabelText("Message study assistant") as HTMLTextAreaElement;
  expect(screen.queryByRole("group",{name:"Study mode"})).toBeNull();
  fireEvent.change(input,{target:{value:"Hello!"}});
  fireEvent.keyDown(input,{key:"Enter",shiftKey:true});
  expect(api).not.toHaveBeenCalled();
  fireEvent.keyDown(input,{key:"Enter"});
  expect(screen.getByText("Hello!")).toBeTruthy();
  expect(screen.getByLabelText("Thinking")).toBeTruthy();
  expect(input.value).toBe("");
  fireEvent.change(input,{target:{value:"Can we chat in Hindi?"}});
  fireEvent.keyDown(input,{key:"Enter"});
  await screen.findByText("Lesson 1");
  expect(input.value).toBe("Can we chat in Hindi?");
  expect(provider).toHaveBeenCalledTimes(1);
  fireEvent.click(await screen.findByRole("button",{name:"Send message"}));
  await screen.findByText("Lesson 2");
  expect(payload(1).messages.slice(1).map((x:{content:string})=>x.content)).toEqual([
    "Hello!","Lesson 1","Can we chat in Hindi?",
  ]);
});

it("keeps notes local to the library, even when a student asks to explain the result", async ()=>{
  api.mockResolvedValueOnce({kind:"study",topic:"history",cards:[
    {kind:"note",title:"My class",text:"Private record",url:"/courses/1"},
  ]});
  open();
  submit("Search my notes for history");
  await screen.findByText("Private record");
  submit("Explain this");
  await screen.findByText(/notes stay private/);
  expect(provider).not.toHaveBeenCalled();
  submit("Hello");
  await screen.findByText("Lesson 1");
  expect(JSON.stringify(payload(0))).not.toContain("Private record");
});

it("continues casual and arithmetic questions without treating every mention of tests as a quiz", async ()=>{
  open();
  for (const [i,message] of ["Who are you?", "What is 20% of ₹500?", "How many questions should I practice?"].entries()) {
    submit(message);
    await screen.findByText("Lesson "+(i+1));
  }
  expect(api.mock.calls.every(([,req])=>JSON.parse(String(req?.body)).intent==="teacher")).toBe(true);
});

it("closes the floating conversation with Escape if a sending button loses focus", async ()=>{
  render(<FloatingAskAI pathname="/" aiLabel="My provider" settingsOpen={false} onSettings={vi.fn()}/>);
  click("Ask AI");
  await screen.findByText("StudyPlanner AI");
  fireEvent.keyDown(document.body,{key:"Escape"});
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("opens the complete Sci-Tech archive and pages through the current affairs results without a provider call", async ()=>{
  const query="Start tech current affairs January to December 2026";
  const result={kind:"study",topic:query,total:364,offset:0,nextOffset:6,
    cards:[{kind:"news",title:"Science, Space and Defence",url:"/current-affairs?date=2026-01-07",text:"January update"}],
    news:{section:"science-technology",filtered:false,latest:"2026-12-25",
      months:[16,16,22,25,29,27,37,33,54,44,36,25].map((count,i,counts)=>({
        month:"2026-"+String(i+1).padStart(2,"0"),offset:counts.slice(0,i).reduce((a,b)=>a+b,0),count
      }))}};
  api.mockResolvedValueOnce(result);
  open();
  submit(query);
  await screen.findByText("364 Sci-Tech updates");
  expect(screen.getByText("Read all 364 one-liners").getAttribute("href")).toBe("/current-affairs/monthly?q=Sci-Tech+2026");
  expect(JSON.parse(String(api.mock.calls[0][1]?.body))).toEqual({message:query,intent:"ask"});
  click("Quiz · choose months");
  click("Jan 2026 · 16 questions");
  click("Dec 2026 · 25 questions");
  expect(screen.getByText("Start quiz · 41 Q")).toBeTruthy();
  api.mockResolvedValueOnce({...result,offset:339,nextOffset:345,
    cards:[{kind:"news",title:"Science",url:"/current-affairs?date=2026-12-06",text:"December update"}]});
  fireEvent.change(screen.getByLabelText("Jump to news month"),{target:{value:"339"}});
  await screen.findByText("December update");
  expect(JSON.parse(String(api.mock.calls[1][1]?.body))).toEqual({message:query,intent:"ask",offset:339});
  api.mockResolvedValueOnce({...result,offset:345,nextOffset:null});
  submit("show more");
  await screen.findByText("Showing 346–346 of 364");
  expect(JSON.parse(String(api.mock.calls[2][1]?.body))).toEqual({message:query,intent:"ask",offset:345});
  expect(provider).not.toHaveBeenCalled();
});

it("supports direct and follow-up news quizzes without sending summaries to an AI model",async ()=>{
  const query="Sci-Tech January and March 2026";
  const result={kind:"study",topic:query,total:38,offset:0,nextOffset:6,
    cards:[{kind:"news",title:"Science",url:"/current-affairs",text:"Hidden answer"}],
    news:{section:"science-technology",filtered:false,latest:"2026-03-31",
      months:[{month:"2026-01",offset:0,count:16},{month:"2026-03",offset:16,count:22}]}};
  api.mockResolvedValue(result);
  open();
  submit("Make a 15-question quiz on "+query);
  await screen.findByText("Start quiz · 15 Q");
  expect(screen.queryByText("Hidden answer")).toBeNull();
  expect(JSON.parse(String(api.mock.calls[0][1]?.body))).toEqual({message:query,intent:"ask"});
  expect(screen.getByText("Read all 38 one-liners").getAttribute("href")).toBe("/current-affairs/monthly?q=Sci-Tech+Jan%2C+Mar+2026");
  submit("Quiz me on all of these");
  await screen.findByText("Start quiz · 38 Q");
  expect(JSON.parse(String(api.mock.calls[1][1]?.body))).toEqual({message:query,intent:"ask"});
  expect(provider).not.toHaveBeenCalled();
});

it("keeps draft keys out of localStorage and uses saved references through the API",async()=>{
  expect(JSON.stringify(localStorage)).not.toContain("test-only");
  const ref = "spref_"+"9".repeat(32);
  const synced = {...config,providers:[{...config.providers[0],apiKey:ref,apiKeys:[ref]}]};
  api.mockResolvedValueOnce({ok:true,config:synced});
  await syncAiConfigFromAccount();
  expect(loadAiConfig().providers[0].apiKey).toEqual(ref);
  expect(JSON.stringify(localStorage)).not.toContain("test-only");
  api.mockResolvedValueOnce({kind:"teacher",accountId:"student"});
  vi.mocked(apiFetch).mockResolvedValueOnce(Response.json({reply:"Sent securely",provider:"My provider",model:"math"}));
  open();
  submit("Hello!");
  await screen.findByText("Sent securely");
  expect(provider).not.toHaveBeenCalled();
  expect(vi.mocked(apiFetch).mock.calls.at(-1)?.[0]).toBe("/ai/chat");
});

it("restores the active chat, isolates accounts and resumes and deletes older chats", async () => {
  open();
  submit("Teach me fractions");
  await screen.findByText("Lesson 1");
  cleanup();
  account.id = "other";
  open();
  click("Chat history");
  expect(screen.getByText("No saved chats yet.")).toBeTruthy();
  expect(screen.queryByText("Lesson 1")).toBeNull();
  cleanup();
  account.id = "student";
  open();
  expect(screen.getByText("Lesson 1")).toBeTruthy();
  submit("Go on");
  await screen.findByText("Lesson 2");
  expect(payload(1).messages[2].content).toBe("Lesson 1");
  click("New chat");
  submit("Teach me algebra");
  await screen.findByText("Lesson 3");
  expect(payload(2).messages).toHaveLength(2);
  click("Chat history");
  fireEvent.click(screen.getByRole("button",{name:/Teach me fractions/}));
  expect(screen.queryByText("Lesson 3")).toBeNull();
  expect(screen.getByText("Lesson 2")).toBeTruthy();
  click("Chat history");
  fireEvent.click(screen.getAllByRole("button",{name:"Delete chat"})[1]);
  click("Delete");
  cleanup();
  open();
  expect(JSON.stringify(localStorage)).not.toMatch(/Lesson 1|test-only/);
  expect(screen.queryByText("Lesson 1")).toBeNull();
});

it("shows split UTF-8 deltas before completion, then saves exactly one completed reply",async()=>{
  let sink!: ReadableStreamDefaultController<Uint8Array>;
  provider.mockImplementationOnce(async()=>new Response(new ReadableStream({
    start(controller){sink=controller;},
  }),{headers:{"Content-Type":"text/event-stream"}}));
  open();
  submit("Teach me in Hindi");
  await vi.waitFor(()=>expect(sink).toBeDefined());
  const bytes = new TextEncoder().encode('data: {"choices":[{"delta":{"content":"नमस्ते "}}]}\r\n\r\n');
  for (const b of bytes) sink.enqueue(Uint8Array.of(b));
  await screen.findByText("नमस्ते");
  expect(payload(0).stream).toBe(true);
  expect(JSON.stringify(localStorage)).not.toContain("नमस्ते");
  sink.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"दोस्त"}}]}\n\ndata: [DONE]\n\n'));
  sink.close();
  await screen.findByText("नमस्ते दोस्त");
  await screen.findByRole("button",{name:"Send message"});
  cleanup();
  open();
  expect(screen.getAllByText("नमस्ते दोस्त")).toHaveLength(1);
});

it("streams saved account keys through the authenticated API and discards interrupted output", async()=>{
  const ref = "spref_"+"9".repeat(32);
  api.mockResolvedValueOnce({ok:true,config:{...config,providers:[{...config.providers[0],apiKey:ref,apiKeys:[ref]}]}});
  await syncAiConfigFromAccount();
  const response = (data:string)=>new Response(data,{headers:{"content-type":"text/event-stream"}});
  vi.mocked(apiFetch).mockResolvedValueOnce(response('data: {"delta":"Partial text"}\n\n'))
    .mockResolvedValueOnce(response('data: {"delta":"Complete answer"}\n\ndata: {"done":true}\n\n'));
  open();
  submit("Hello");
  await screen.findByText(/didn’t respond/);
  expect(JSON.stringify(localStorage)).not.toContain("Partial text");
  click("Send message");
  await screen.findByText("Complete answer");
  expect(JSON.parse(String(vi.mocked(apiFetch).mock.calls.at(-1)?.[1]?.body)).stream).toBe(true);
  expect(provider).not.toHaveBeenCalled();
});

it("does not persist retrieved notes or include them in follow-up prompts",async()=>{
  open();
  submit("Explain fractions");
  await screen.findByText("Lesson 1");
  api.mockResolvedValueOnce({kind:"study",topic:"fractions",cards:[
    {kind:"note",title:"Private",text:"Secret excerpt",url:"/courses/private"},
  ]});
  submit("Search my notes for fractions");
  await screen.findByText("Secret excerpt");
  cleanup();
  open();
  expect(screen.getByText("Refresh results")).toBeTruthy();
  expect(JSON.stringify(localStorage)).not.toMatch(/Secret excerpt|courses\/private/);
  submit("Continue our lesson");
  await screen.findByText("Lesson 2");
  expect(payload(1).messages[2].content).toBe("Lesson 1");
  expect(JSON.stringify(payload(1))).not.toMatch(/my notes|Secret excerpt/);
});

it("keeps two mounted chat views in sync and clears retrieved data when access expires",async()=>{
  const first = open();
  submit("Explain ratios");
  await screen.findByText("Lesson 1");
  const second = open();
  const a = within(first.container);
  const b = within(second.container);
  expect(b.getByText("Lesson 1")).toBeTruthy();
  function sendSecond(message:string) {
    fireEvent.change(b.getByLabelText("Message study assistant"),{target:{value:message}});
    fireEvent.click(b.getByRole("button",{name:"Send message"}));
  }
  api.mockResolvedValueOnce({kind:"study",topic:"tax",cards:[
    {kind:"note",title:"My course",text:"Private note",url:"/courses/1"},
  ]});
  sendSecond("Search my notes for tax");
  await b.findByText("Private note");
  expect(a.getByText("Refresh results")).toBeTruthy();
  api.mockRejectedValueOnce(Object.assign(Error("Timed test"), {status:403}));
  sendSecond("Teach me fractions");
  await b.findByText("Timed test");
  expect(b.queryByText("Private note")).toBeNull();
  expect(b.getByText("Lesson 1")).toBeTruthy();
  fireEvent.click(b.getByRole("button",{name:"New chat"}));
  expect(a.queryByText("Lesson 1")).toBeNull();
});

const question = {kind:"pyq",title:"Paper",text:"What is 20% of 250?",answer:"50",solution:"250 divided by 5",url:"/maths"};
const hit = {kind:"study",topic:"percentage",exact:true,cards:[question,
  {...question,text:"Other private question",solution:"unrelated solution",url:"/other"}]};
const route = (label:string) => provider.mockImplementationOnce(async()=>Response.json({choices:[{message:{content:label}}]}));

it("rechecks the last exact match and sends only its question, answer and solution", async()=>{
  api.mockResolvedValueOnce(hit).mockResolvedValueOnce(hit);
  open();
  submit("Search library for percentage");
  await screen.findByText("250 divided by 5");
  submit("Why is that the answer?");
  await screen.findByText("Lesson 1");
  expect(api.mock.calls[0][1]?.body).toBe(api.mock.calls[1][1]?.body);
  const sent = payload(0).messages[1].content;
  expect(sent).toContain(question.text);
  expect(sent).toContain('"answer":"50"');
  expect(sent).toContain(question.solution);
  expect(sent).not.toMatch(/Other private|unrelated solution|\/maths/);
  await screen.findByRole("button",{name:"Send message"});
  expect(JSON.stringify(localStorage)).not.toMatch(/250 divided by 5|Lesson 1/);
  api.mockRejectedValueOnce(Object.assign(Error("Pass expired"),{status:402}));
  submit("Why not option C?");
  await screen.findByText("Pass expired");
  expect(provider).toHaveBeenCalledTimes(1);
});

it("never forwards an ambiguous, changed or private result",async()=>{
  api.mockResolvedValueOnce({...hit,exact:false});
  open();
  submit("Search library for discount");
  await screen.findByText("250 divided by 5");
  submit("Why is that the answer?");
  await screen.findByText(/Choose the source/);
  api.mockResolvedValueOnce(hit).mockResolvedValueOnce({...hit,cards:[{...question,answer:"changed"}]});
  submit("Search library for 20 percent");
  await screen.findAllByText("250 divided by 5");
  await screen.findByRole("button",{name:"Send message"});
  submit("Why is that the answer?");
  await screen.findByText(/source changed/);
  api.mockResolvedValueOnce({kind:"study",topic:"tax",cards:[{kind:"note",title:"My notes",text:"Secret",url:"/notes"}]});
  submit("Search my notes for tax");
  await screen.findByText("Secret");
  submit("Why is that the answer?");
  await screen.findByText(/notes stay private/);
  expect(provider).not.toHaveBeenCalled();
});

it("classifies concept questions and falls back to teaching on unsupported output", async()=>{
  open();
  route("teach");
  submit("What is compound interest?");
  await screen.findByText("Lesson 2");
  expect(payload(0).messages[0].content).toContain("teach, search, quiz or progress");
  expect(payload(1).messages[1].content).toBe("What is compound interest?");
  await screen.findByRole("button",{name:"Send message"});
  route("quiz; start test now");
  submit("An idea about interest");
  await screen.findByText("Lesson 4");
  expect(payload(2).messages).toHaveLength(2);
  expect(JSON.stringify(payload(2))).not.toContain("Lesson 2");
  expect(api.mock.calls.every(([,req])=>JSON.parse(String(req?.body)).intent==="teacher")).toBe(true);
});

it("uses recent topic results on study advice, never on an unrelated question",async()=>{
  const progress={kind:"progress",attempts:4,sections:[],topics:[
    {name:"Ratios",accuracy:20,right:1,wrong:4,skipped:1}],right:1,wrong:4,accuracy:20};
  api.mockResolvedValueOnce(progress);
  open();
  submit("What should I study today?");
  await screen.findByText("Lesson 1");
  expect(payload(0).messages[1].content).toContain("Ratios");
  await screen.findByRole("button",{name:"Send message"});
  submit("Teach me biology");
  await screen.findByText("Lesson 2");
  expect(JSON.stringify(payload(1))).not.toMatch(/Ratios|Lesson 1/);
});

it.each(["search","progress","quiz"])("dispatches only the allowed %s intent with the original input",async(intent)=>{
  const input="Could we work on discount today?";
  route(intent);
  api.mockResolvedValueOnce({kind:"teacher",accountId:"student"}).mockResolvedValueOnce(
    intent==="search"?hit:intent==="progress"?{kind:"progress",attempts:0,sections:[]}:
      {kind:"quiz",draft:{topic:"discount",count:5,run:"practice_notimer",exam:""},
        available:0,questions:[],coverage:{papers:1,catalog:1},manifest:null});
  open();
  submit(input);
  await vi.waitFor(()=>expect(api).toHaveBeenCalledTimes(2));
  expect(JSON.parse(String(api.mock.calls[1][1]?.body))).toEqual({message:input,intent:intent==="search"?"ask":intent});
  expect(provider).toHaveBeenCalledTimes(1);
  expect(api.mock.calls.some(([url])=>url==="/builder/save")).toBe(false);
});

it("keeps unrelated new questions separate and carries a selected result through follow-ups", async()=>{
  api.mockResolvedValueOnce({...hit,exact:false}).mockResolvedValueOnce(hit).mockResolvedValueOnce(hit);
  open();
  submit("Search library for percentage");
  await screen.findByText("250 divided by 5");
  fireEvent.click(screen.getAllByRole("button",{name:"Explain"})[0]);
  await screen.findByRole("button",{name:"Send message"});
  submit("How did you get 50?");
  await screen.findByRole("button",{name:"Send message"});
  expect(payload(1).messages[1].content).toContain("250 divided by 5");
  submit("Why is the sky blue?");
  await screen.findByRole("button",{name:"Send message"});
  expect(JSON.stringify(payload(2))).not.toMatch(/250 divided by 5|Lesson 1|Lesson 2/);
});

it("falls back to real progress for revision requests if the model is unavailable",async()=>{
  api.mockResolvedValueOnce({kind:"teacher",accountId:"student"}).mockResolvedValueOnce(
    {kind:"progress",attempts:1,sections:[],topics:[{name:"Algebra",accuracy:0,right:0,wrong:4,skipped:0}],
      right:0,wrong:4,accuracy:0});
  provider.mockImplementation(async()=>new Response("unavailable",{status:429}));
  open();
  submit("Which chapters need more work based on my recent results?");
  expect(await screen.findByText("Algebra · 0%")).toBeTruthy();
  expect(screen.getByText(/AI advice is unavailable/)).toBeTruthy();
});

const mixedPreview={kind:"quiz",draft:{topic:"discount",count:1,run:"practice_notimer",exam:"cgl",exams:["chsl"],year:"2025",years:["2026"],unique:true},
  manifest:{meta:{title:"Mixed practice"}},available:1,correct:2,penalty:.5,seconds:60,
  questions:[{text:"Practice prompt",source:"SSC CGL Shift 1",repeatCount:7}],coverage:{papers:3,catalog:3}};

it("previews a personal quiz locally and saves only after a click",async()=>{
  api.mockResolvedValueOnce(mixedPreview).mockResolvedValueOnce({id:"CUSTOM-123"});
  open();
  submit("10 questions on my weak topics");
  await screen.findByText(/CGL \+ CHSL/);
  expect(screen.getByText(/SSC CGL Shift 1 · ×7/)).toBeTruthy();
  expect(api).toHaveBeenCalledTimes(1);
  click("Save quiz");
  await screen.findByText("Quiz saved");
  expect(api.mock.calls[1][0]).toBe("/builder/save");
  expect(provider).not.toHaveBeenCalled();
  expect(JSON.stringify(localStorage)).not.toMatch(/Practice prompt|Mixed practice/);
});

it("limits meaning expansion to a topic and retains the selected filters",async()=>{
  api.mockResolvedValueOnce(mixedPreview).mockResolvedValueOnce({kind:"teacher",accountId:"student"})
    .mockResolvedValueOnce({...mixedPreview,concepts:["price cut"]});
  open();
  submit("10 discount questions");
  await screen.findByText("Find related by meaning");
  route('["price cut"]');
  click("Find related by meaning");
  await screen.findByText(/Related terms/);
  expect(payload(0).messages[1].content).toBe("discount");
  expect(JSON.parse(String(api.mock.calls[2][1]?.body))).toMatchObject({concepts:["price cut"],draft:{exams:["chsl"]}});
});

it("revalidates a single PYQ before saving and before starting similar practice", async()=>{
  const one={...hit,cards:[{...question,quid:"u1",kind:"pyq",subject:"Maths",topic:"Percentage"}]};
  api.mockResolvedValueOnce(one).mockResolvedValueOnce(one).mockResolvedValueOnce({ok:true})
    .mockResolvedValueOnce(one).mockResolvedValueOnce(mixedPreview);
  open();
  submit("Search library for percentage");
  await screen.findByText("Save question");
  click("Save question");
  await screen.findByText(/Question saved/);
  expect(api.mock.calls[2][0]).toBe("/saved/save");
  submit("5 questions like this one");
  await screen.findByText(/CGL \+ CHSL/);
  expect(JSON.parse(String(api.mock.calls[4][1]?.body)).anchor).toBe("u1");
  expect(provider).not.toHaveBeenCalled();
});

it("requires confirmation before creating a week and resumes a partial save",async()=>{
  api.mockResolvedValueOnce({kind:"progress",attempts:2,sections:[],topics:[{name:"Decimals",right:1,wrong:4}]})
    .mockResolvedValueOnce([{id:"p1",title:"Study"}]).mockResolvedValueOnce({ok:true}).mockRejectedValueOnce(Error("offline"));
  open();
  submit("Add a 7-day revision plan");
  await screen.findByText("Add 7 days to Planner");
  expect(api).toHaveBeenCalledTimes(2);
  click("Add 7 days to Planner");
  await screen.findByText(/1 of 7 added/);
  click("Add remaining days");
  await screen.findByText("Open Planner");
  const calls=api.mock.calls.filter(([url])=>url==="/planner/items").map(([,opts])=>JSON.parse(String(opts?.body)));
  expect(calls).toHaveLength(8);
  expect(new Set(calls.map(r=>r.date)).size).toBe(7);
  expect(calls[0].title).toContain("Decimals");
  expect(JSON.stringify(localStorage)).not.toContain("Decimals");
});

it("keeps the file and generated answer out of local chat history",async()=>{
  const files=await import("./chat-files");
  const read=vi.spyOn(files,"readStudyFile").mockResolvedValue({label:"Image preview",image:"data:image/jpeg;base64,ABC"});
  try{
    open();
    fireEvent.change(screen.getByLabelText("Attach a study file"),{target:{files:[new File(["x"],"private.jpg")]}});
    await screen.findByText(/Image preview/);
    expect(provider).not.toHaveBeenCalled();
    submit("Check this handwritten step");
    await screen.findByText("Lesson 1");
    expect(payload(0).messages[1].content[1].image_url.url).toContain("data:image/jpeg");
    expect(JSON.stringify(localStorage)).not.toMatch(/private.jpg|base64|Lesson 1|handwritten step/);
  } finally {read.mockRestore();}
});

it("handles unavailable voice APIs and retains typed text",async()=>{
  open();
  fireEvent.change(screen.getByLabelText("Message study assistant"),{target:{value:"My draft"}});
  click("Voice input");
  expect(screen.getByText(/Voice input is unavailable/)).toBeTruthy();
  expect(screen.getByDisplayValue("My draft")).toBeTruthy();
});

it("only sends the selected wrong option after an explicit explanation request",async()=>{
  const reviewed={kind:"study",topic:"Mistake review",cards:[{...question,choice:"B",selected:"A",choices:["40","50"]}]};
  api.mockResolvedValueOnce(reviewed).mockResolvedValueOnce(reviewed);
  open();
  submit("Review one mistake");
  await screen.findByText("You picked A · 40");
  expect(provider).not.toHaveBeenCalled();
  submit("Why not option A?");
  await screen.findByText("Lesson 1");
  expect(payload(0).messages[1].content).toContain('"selected":"A"');
  expect(JSON.stringify(localStorage)).not.toMatch(/250 divided by 5|Lesson 1/);
});

it("shows a transcribed stem for correction before a private pattern search",async()=>{
  const files=await import("./chat-files");
  const read=vi.spyOn(files,"readStudyFile").mockResolvedValue({label:"Image preview",image:"data:image/jpeg;base64,QABC"});
  try {
    api.mockResolvedValueOnce({kind:"teacher",accountId:"student"}).mockResolvedValueOnce({...mixedPreview,scanMode:"pattern"});
    route("private stem 35");
    open();
    fireEvent.change(screen.getByLabelText("Attach a study file"),{target:{files:[new File(["x"],"original.jpg")]}});
    await screen.findByText("Find PYQs from image");
    click("Find PYQs from image");
    const stem=await screen.findByLabelText("Scanned question");
    expect(screen.getByDisplayValue("private stem 35")).toBeTruthy();
    expect(api).toHaveBeenCalledTimes(1);
    fireEvent.change(stem,{target:{value:"private stem 25"}});
    click("Same pattern");
    await screen.findByText("Edit scanned question");
    expect(JSON.parse(String(api.mock.calls[1][1]?.body))).toEqual({intent:"scan",message:"private stem 25",scanMode:"pattern"});
    expect(JSON.stringify(localStorage)).not.toMatch(/private stem|Practice prompt|original.jpg|QABC/);
    click("Edit scanned question");
    expect(screen.getByDisplayValue("private stem 25")).toBeTruthy();
  } finally {read.mockRestore();}
});

it("adapts the next question, remembers topic scores per account and clears them", async()=>{
  const q=(id:string,topic:string,level:number)=>({id,quid:"u"+id,question:{en:"Prompt "+id},option_1:{en:"One"},option_2:{en:"Two"},topic,level});
  api.mockResolvedValueOnce(mixedPreview).mockResolvedValueOnce({id:"CUSTOM-123"})
    .mockResolvedValueOnce({questions:[q("1","Discount",2),q("2","Ratio",3),q("3","Discount",1)]})
    .mockResolvedValueOnce({answer:"2",solution_text:{en:"Worked solution"}});
  open();
  submit("10 discount questions");
  await screen.findByText("Save & practise adaptively");
  click("Save & practise adaptively");
  await screen.findByText("Prompt 1");
  expect(screen.queryByText("Worked solution")).toBeNull();
  fireEvent.click(screen.getByText("One"));
  await screen.findByText("Worked solution");
  expect(api.mock.calls[3][0]).toBe("/builder/chat/practice/CUSTOM-123/check");
  expect(JSON.parse(String(api.mock.calls[3][1]?.body))).toEqual({lid:"1",quid:"u1",runMode:"practice_notimer"});
  click("Next question");
  await screen.findByText("Prompt 3");
  expect(JSON.stringify(localStorage)).not.toMatch(/Worked solution|Prompt 1|Prompt 3/);
  click("End practice");
  submit("Smart revision");
  expect(await screen.findByText(/0\/1 correct/)).toBeTruthy();
  cleanup();account.id="another";open();
  click("Smart revision");
  expect(screen.queryByText(/0\/1 correct/)).toBeNull();
  cleanup();account.id="student";open();
  submit("Smart revision");
  expect(await screen.findByText(/0\/1 correct/)).toBeTruthy();
  click("Clear coach memory");
  click("Delete all topic scores and dates");
  expect(screen.queryByText(/0\/1 correct/)).toBeNull();
});

it("keeps local scores private unless the student chooses to share them for advice",async()=>{
  const data={enabled:true,share:false,topics:[{name:"Conic sections",right:1,total:5,stage:0,due:1,updated:1}]};
  localStorage.setItem("sp:coach:v1:student",JSON.stringify(data));
  open();
  click("Smart revision · 1 due");
  expect(screen.getByText("Conic sections")).toBeTruthy();
  click("Back to chat");
  const stats={kind:"progress",sections:[],attempts:1,right:1,wrong:1,accuracy:50};
  api.mockResolvedValueOnce(stats);
  submit("What should I study today?");
  await screen.findByText("Lesson 1");
  expect(JSON.stringify(payload(0))).not.toContain("Conic sections");
  click("Smart revision · 1 due");
  fireEvent.click(screen.getByLabelText(/Share up to 3 topic scores/));
  click("Back to chat");
  api.mockResolvedValueOnce(stats);
  submit("What should I study today?");
  await screen.findByText("Lesson 2");
  expect(JSON.stringify(payload(1))).toContain("Conic sections");
  expect(localStorage.getItem("sp:study-chat:v1:student")).not.toContain("Conic sections");
});

it("adds only supported weak topics and revises the chosen topic without storing the query in chat",async()=>{
  api.mockResolvedValueOnce({kind:"progress",attempts:3,right:4,wrong:3,accuracy:57,sections:[],topics:[
    {name:"Average",accuracy:60,right:3,wrong:2,skipped:0},{name:"Other",accuracy:50,right:1,wrong:1,skipped:0}
  ]}).mockResolvedValueOnce(mixedPreview);
  open();
  submit("Review my progress");
  await screen.findByText("Add weak topics to revision");
  click("Add weak topics to revision");
  const panel=within(screen.getByRole("region",{name:"Study coach"}));
  expect(panel.getByText("Average")).toBeTruthy();
  expect(panel.queryByText("Other")).toBeNull();
  click("Practice");
  await screen.findByText("Save & practise adaptively");
  expect(JSON.parse(String(api.mock.calls[1][1]?.body))).toMatchObject({intent:"quiz",message:"10 questions on Average"});
  expect(localStorage.getItem("sp:study-chat:v1:student")).not.toContain("Average");
});

it("offers adaptive practice from a mixed pool when asked for an adaptive quiz",async()=>{
  api.mockResolvedValueOnce(mixedPreview);
  open();
  submit("Make an adaptive quiz on discount");
  await screen.findByText("Save & practise adaptively");
  expect(JSON.parse(String(api.mock.calls[0][1]?.body))).toMatchObject({intent:"quiz",message:"Make a quiz on discount"});
});

const weakDiscount={name:"Discount",right:2,wrong:3,skipped:1,accuracy:40,missedTests:2};
const insightSample={tests:[{title:"Private mock title",date:"2026-01-03T12:00:00Z",number:1,
  right:2,wrong:3,accuracy:40,timed:4,slow:1,avg:30,elapsed:150,sections:[],topics:[weakDiscount]}],
  tagged:1,affected:1,mistakes:[weakDiscount]};

it("plans a time-boxed mission and requests a signed preview without saving personal topics in chat",async()=>{
  api.mockResolvedValueOnce(insightSample).mockResolvedValueOnce(mixedPreview);
  open();
  click("Today's mission");
  await screen.findByText("Discount");
  fireEvent.change(screen.getByLabelText("Study time"),{target:{value:"15"}});
  fireEvent.click(screen.getByLabelText("Discount"));
  expect(screen.getByText("Mission complete")).toBeTruthy();
  click("Preview up to 10 questions");
  await screen.findByText("Save & practise adaptively");
  expect(JSON.parse(String(api.mock.calls[1][1]?.body))).toMatchObject({intent:"guided",draft:{topic:"Discount",count:10}});
  expect(localStorage.getItem("sp:study-chat:v1:student")).not.toContain("Discount");
  expect(provider).not.toHaveBeenCalled();
});

it("uses a selected trend exam and year for practice",async()=>{
  const trends={years:["2025","2024"],total:5,tagged:4,topics:[{name:"Percentage",count:4,years:{"2025":4}}]};
  api.mockResolvedValueOnce(trends).mockResolvedValueOnce(trends).mockResolvedValueOnce(mixedPreview);
  open();
  submit("SSC CHSL 2024 exam trends");
  await screen.findByText("Percentage · 4");
  expect(api.mock.calls[0][0]).toContain("exam=chsl&year=2024");
  fireEvent.change(screen.getByLabelText("Exam year"),{target:{value:"2025"}});
  await screen.findByText("Practise this topic");
  click("Practise this topic");
  await screen.findByText("Save & practise adaptively");
  expect(JSON.parse(String(api.mock.calls[2][1]?.body))).toMatchObject({intent:"guided",draft:{topic:"Percentage",exam:"chsl",year:"2025"}});
});

it("limits a mistake lookup to the chosen topic and handles a resolved mistake",async()=>{
  api.mockResolvedValueOnce(insightSample).mockResolvedValueOnce({kind:"study",topic:"Mistake review",cards:[]});
  open();submit("Mistake analysis");
  await screen.findByText("Review open mistake");
  click("Review open mistake");
  await screen.findByText(/No eligible indexed mistake/);
  expect(JSON.parse(String(api.mock.calls[1][1]?.body))).toMatchObject({intent:"mistake",draft:{topic:"Discount"}});
  expect(provider).not.toHaveBeenCalled();
});

it("sends only a selected test summary to AI on request and excludes its response from saved history",async()=>{
  api.mockResolvedValueOnce(insightSample);
  open();submit("Analyse my last mock");
  await screen.findByText("Get AI feedback");
  expect(provider).not.toHaveBeenCalled();
  click("Get AI feedback");
  await screen.findByText("Lesson 1");
  expect(payload(0).messages[1].content).toContain("Discount");
  expect(JSON.stringify(payload(0))).not.toMatch(/Private mock title|2026-01-03/);
  expect(localStorage.getItem("sp:study-chat:v1:student")).not.toMatch(/Lesson 1|Discount/);
});

it("offers target practice for new students and isolates data when changing accounts",async()=>{
  api.mockResolvedValueOnce(insightSample).mockResolvedValueOnce({tests:[],mistakes:[],tagged:0,affected:0});
  open();submit("Daily mission");
  await screen.findByText("Discount");
  account.id="new-student";
  fireEvent(window,new Event("spProfileUpdated"));
  submit("Daily mission");
  await screen.findByText("Mixed practice for your target exam · 30 min");
  expect(screen.queryByText("Discount")).toBeNull();
});

const supportInbox={available:true,hasMore:false,messages:[]};
const supportMessage={id:"1",sender:"student",text:"Private problem",status:"sent",createdAt:"2026-12-29T12:00:00Z"};

it("keeps an explicit support request separate from AI and shows the admin reply",async()=>{
  api.mockResolvedValueOnce(supportInbox).mockResolvedValueOnce(supportMessage)
    .mockResolvedValueOnce({...supportInbox,messages:[supportMessage,{...supportMessage,id:"2",sender:"admin",text:"Try again now."}]});
  open();
  submit("/admin Private problem");
  await screen.findByRole("button",{name:"Send to admin"});
  await screen.findByDisplayValue("Private problem");
  expect(api.mock.calls.length).toBe(1);
  click("Send to admin");
  await screen.findByText("Private problem",{selector:"p"});
  expect(api.mock.calls[1][0]).toBe("/notifications/support");
  expect(api.mock.calls[1][1]?.headers).toMatchObject({"X-Support-Account":"student"});
  const payload=JSON.parse(String(api.mock.calls[1][1]?.body));
  expect(payload.text).toBe("Private problem");
  expect(payload.clientId).toBeTruthy();
  click("Refresh support");
  await screen.findByText("Try again now.");
  click("Back to AI chat");
  expect(screen.queryByText("Private problem")).toBeNull();
  expect(provider).not.toHaveBeenCalled();
  expect(JSON.stringify(localStorage)).not.toMatch(/Private problem|Try again now/);
});

it("never carries support messages into another signed-in account",async()=>{
  api.mockResolvedValueOnce({...supportInbox,messages:[supportMessage]}).mockResolvedValueOnce(supportInbox);
  open();click("Contact admin");
  await screen.findByText("Private problem");
  account.id="other-student";
  fireEvent(window,new Event("spProfileUpdated"));
  click("Message admin");
  await screen.findByText("How can we help?");
  expect(screen.queryByText("Private problem")).toBeNull();
});

it("reuses the request id for uncertain support delivery and disables unconfigured sends",async()=>{
  api.mockResolvedValueOnce(supportInbox).mockRejectedValueOnce(Error("timeout")).mockResolvedValueOnce(supportMessage)
    .mockResolvedValueOnce({...supportInbox,available:false});
  open();click("Contact admin");
  await screen.findByText("How can we help?");
  fireEvent.change(screen.getByLabelText("Message admin"),{target:{value:"Private problem"}});
  click("Send to admin");
  await screen.findByText(/Delivery unconfirmed/);
  click("Send to admin");
  await screen.findByText("Private problem",{selector:"p"});
  expect(api.mock.calls[1][1]?.body).toBe(api.mock.calls[2][1]?.body);
  click("Refresh support");
  await screen.findByText(/Admin support is currently unavailable/);
  fireEvent.change(screen.getByLabelText("Message admin"),{target:{value:"Hello"}});
  expect(screen.getByRole("button",{name:"Send to admin"}).hasAttribute("disabled")).toBe(true);
});

it("offers a private payment handoff with an editable draft and no automatic sending",async()=>{
  api.mockResolvedValue(supportInbox);
  open();submit("Payment done but pass not activated");
  expect(api).not.toHaveBeenCalled();
  click("Review & contact admin");
  await screen.findByText("How can we help?");
  expect((screen.getByLabelText("Message admin") as HTMLTextAreaElement).value).toContain("pass not activated");
  expect(api.mock.calls.every(c=>!c[1]?.method)).toBe(true);
  expect(provider).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Message admin"),{target:{value:"Revised message"}});
  click("Back to AI chat");click("Contact admin");
  await screen.findByDisplayValue("Revised message");
  account.id="different";fireEvent(window,new Event("spProfileUpdated"));click("Contact admin");
  expect(screen.queryByDisplayValue("Revised message")).toBeNull();
  sessionStorage.clear();
});
