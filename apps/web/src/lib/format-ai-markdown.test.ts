import { describe, expect, it } from "vitest";
import { formatAiMarkdown } from "./ai-client";

describe("formatAiMarkdown", () => {
  it("escapes HTML hidden inside math delimiters", () => {
    const out = formatAiMarkdown("Hi \\( <img src=x onerror=alert(1)> \\) and \\[ <svg onload=alert(1)> \\]");
    expect(out).not.toContain("<img");
    expect(out).not.toContain("<svg");
  });

  it("keeps the math itself", () => {
    expect(formatAiMarkdown("\\( a<b \\)")).toContain("\\( a&lt;b \\)");
  });
});
