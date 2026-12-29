import {expect,it} from "vitest";
import { nextItem, updateTopic, type PracticeItem } from "./coach";

it("spaces reviews and resets after a miss without advancing twice a day",()=>{
  let list=updateTopic([],"Discount",true,1);
  expect(list[0].due).toBe(2);
  for(const gap of [3,7,15,30,30]){
    const day=list[0].due;
    list=updateTopic(list,"discount",true,day);
    list=updateTopic(list,"Discount",true,day);
    expect(list).toHaveLength(1);
    expect(list[0].due).toBe(day+gap);
  }
  const day=list[0].due;
  list=updateTopic(list,"Discount",false,day);
  expect(list[0]).toMatchObject({stage:0,due:day+1,total:12,right:11});
});

it("selects a different topic after success and revisits a similar stem after a miss",()=>{
  const q=(topic:string,en:string,level?:number)=>({topic,level,question:{en}} as PracticeItem);
  const last=q("Interest","Find rate of interest",2);
  const pool=[q("Interest","Find loan price",1),q("Ratio","Find this ratio",3),q("Interest","Find annual rate of interest",1)];
  expect(nextItem(pool,[],last,true)).toBe(pool[1]);
  expect(nextItem(pool,[],last,false)).toBe(pool[2]);
});
