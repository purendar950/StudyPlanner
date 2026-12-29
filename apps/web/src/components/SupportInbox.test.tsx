// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {apiJson} from "@/lib/api";
import {SupportInbox} from "./SupportInbox";
vi.mock("@/lib/api",()=>({apiJson:vi.fn()}));
vi.mock("@/lib/supabase",()=>({getLocalProfile:()=>({id:"owner"})}));
afterEach(cleanup);
it("keeps replies and actions bound to the selected thread even for identical names",async()=>{
 const mock=vi.mocked(apiJson);
 const items=["a","b"].map((user_id,i)=>({user_id,latest:i+1,last_student:i+1,display_name:"Alex",
    category:"General",preview:"Message "+user_id,updated_at:"2026-12-01",state:"pending",urgent:false,seen:2}));
 mock.mockImplementation(async(path,opts)=>{
   if(opts?.method==="POST")return {};
   if(path.includes("/thread/")){
     const selected=items[path.endsWith("/2")?1:0];
     return {case:selected,paid:false,profile:{username:selected.user_id},messages:[{sender:"student",id:"1",text:"Private "+selected.user_id,createdAt:"2026-12-01",status:"sent"}]};
   }
   return {counts:{pending:2},total:2,items,mode:"Offline"};
 });
 render(<SupportInbox/>);
 fireEvent.click(await screen.findByText("Message a"));
 await screen.findByText("Private a");
 fireEvent.change(screen.getByLabelText("Reply to student"),{target:{value:"Draft A"}});
 fireEvent.click(screen.getByText("Message b"));
 await screen.findByText("Private b");
 expect(screen.queryByText("Private a")).toBeNull();
 expect(screen.queryByDisplayValue("Draft A")).toBeNull();
 fireEvent.change(screen.getByLabelText("Reply to student"),{target:{value:"For B"}});
 fireEvent.click(screen.getByText("Send reply"));
 await waitFor(()=>expect(mock.mock.calls.some(([path,opts])=>path.endsWith("/thread/2") && String(opts?.body).includes("For B"))).toBe(true));
 expect(JSON.stringify(mock.mock.calls)).not.toContain("Draft A");
});
