// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { sanitizeHtml } from "./sanitize-html";

describe("sanitizeHtml", () => {
  it("removes script handlers and dangerous links", () => {
    const out = sanitizeHtml(
      '<img src=x onerror=alert(1)><svg onload=alert(1)></svg><script>alert(1)</script><a href="javascript:alert(1)">x</a>'
    );
    expect(out).not.toMatch(/onerror|onload|<script|javascript:/i);
  });

  it("keeps note and question formatting", () => {
    const html = '<p class="sp-note-box" style="color:#fff"><strong data-timestamp="[01:00]">Hi</strong></p>';
    expect(sanitizeHtml(html)).toBe(html);
  });
});
