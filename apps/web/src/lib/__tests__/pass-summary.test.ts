// @vitest-environment jsdom
import { expect, it } from "vitest";
import { clearLocalProfile, getActivePassSummary, getLocalProfile, saveLocalProfile } from "../supabase";

it("keeps the initial pass label identical to the server until the shell loads the profile", () => {
  const initial = getActivePassSummary(null);
  try {
    saveLocalProfile({
      id: "student", email: "", username: "student", full_name: "Student", role: "student", is_paid: true,
      passes: [{ id: "all-access", name: "Pro", exp: Math.floor(Date.now() / 1000) + 3600, includes: ["all"] }],
    });
    expect(getActivePassSummary(null)).toEqual(initial);
    expect(getActivePassSummary(getLocalProfile()).isPaid).toBe(true);
    expect(getActivePassSummary().isPaid).toBe(true);
  } finally {
    clearLocalProfile();
  }
});
