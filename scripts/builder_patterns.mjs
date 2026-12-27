import { readFileSync } from "node:fs";
import { groupBySolution } from "../apps/web/src/app/maths-pyqs/solution-patterns.ts";

const [topic, questions] = JSON.parse(readFileSync(0, "utf8"));
const items = Object.entries(questions).filter(([,q]) =>
  typeof q.q === "string" && Array.isArray(q.o) && q.o.every(x=>typeof x==="string")
).map(([id,q]) => ({...q,id,s:typeof q.s==="string"?q.s:""}));
const groups = groupBySolution(topic, [{title:topic,items}]);
const methods = new Map();
for (const {items} of groups) {
  if (items.length < 2) continue;
  const ref = items.map(q=>q.id).sort()[0];
  for (const q of items) methods.set(q.id, ref);
}
process.stdout.write(JSON.stringify(Object.fromEntries(methods)));
