import DOMPurify from "dompurify";

/**
 * Clean HTML before it is assigned to innerHTML (question content, AI replies, notes).
 * Browser only: returns "" during server rendering, where there is no DOM to parse with.
 */
export function sanitizeHtml(html: string): string {
  if (typeof window === "undefined") return "";
  return DOMPurify.sanitize(String(html || ""), {
    FORBID_TAGS: ["style", "form", "input", "button", "textarea", "select"],
  });
}
