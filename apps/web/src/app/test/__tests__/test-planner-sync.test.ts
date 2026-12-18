import { describe, expect, it } from "vitest";
import { plannerBackLink, readPlannerItemId, shouldSync } from "../../../lib/planner-sync";

describe("planner sync helpers", () => {
  it("reads pi from a generated test URL", () => {
    expect(readPlannerItemId("?id=X&ak=cgl&b=ssc&run=cbt&pi=item-42")).toBe("item-42");
    expect(readPlannerItemId("?id=X")).toBe("");
  });
  it("keeps pi on the back link and adds the scheduled date", () => {
    expect(plannerBackLink("/planner?d=2026-12-18", "item-42")).toContain("pi=item-42");
    expect(plannerBackLink("/planner", "item-42", "2026-12-18")).toContain("d=2026-12-18");
    expect(plannerBackLink("/planner", "")).toBe("/planner");
  });
  it("validates the item id before syncing", () => {
    expect(shouldSync("item-42")).toBe(true);
    expect(shouldSync("")).toBe(false);
    expect(shouldSync("bad id!")).toBe(false);
  });
});
