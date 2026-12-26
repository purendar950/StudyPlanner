import { parseTimestampSec } from "./note-timestamp";

export type Fact = { cue: string; answer: string; review: boolean; priority: boolean };
export type Topic = {
  title: string;
  sec: number | null;
  facts: Fact[];
  text: string;
  sources: string[];
  position: number;
  summary: boolean;
  personal: boolean;
};

function text(node: Element | null) {
  return (node?.textContent || "").replace(/\s+/g, " ").trim();
}

export function noteClock(seconds: number) {
  const s = Math.floor(Math.max(0, seconds));
  const pad = (n: number) => String(n).padStart(2, "0");
  return (s >= 3600 ? pad(Math.floor(s / 3600)) + ":" : "") + pad(Math.floor(s / 60) % 60) + ":" + pad(s % 60);
}

/** Read an inert copy. Review controls never become part of the editable/saved HTML. */
export function reviewTopics(html: string): Topic[] {
  if (!html || typeof DOMParser === "undefined") return [];
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("sub,sup").forEach((el) => el.replaceWith((el.tagName === "SUP" ? "^" : "_") + text(el)));
  const sections = Array.from(doc.querySelectorAll(".sp-note-section,.sp-note-summary,.sp-note-personal"));
  const positions = new Map(Array.from(doc.body.children, (el, i) => [el, i + 1] as const));
  // Preserve manually typed text outside the generated containers as well.
  const typed = doc.createElement("section");
  for (const node of Array.from(doc.body.childNodes)) {
    if (
      node instanceof Element &&
      (node.matches(
        ".sp-note-header,.sp-note-footer,.sp-note-ref,.sp-note-section,.sp-note-summary,.sp-note-personal",
      ) ||
        node.querySelector(".sp-note-section,.sp-note-summary,.sp-note-personal"))
    )
      continue;
    if (!node.textContent?.trim()) continue;
    if (node instanceof Element && node.matches("p,ul,ol,table,blockquote")) typed.append(node.cloneNode(true));
    else {
      const line = doc.createElement("p");
      line.append(node.cloneNode(true));
      typed.append(line);
    }
  }
  if (typed.childNodes.length) sections.push(typed);
  const result: Topic[] = [];
  const seen = new Set<string>();
  for (const section of sections) {
    const summary = section.classList.contains("sp-note-summary");
    const personal = section === typed || section.classList.contains("sp-note-personal");
    const title =
      section === typed
        ? "My notes"
        : personal
          ? "My note"
          : text(section.querySelector("h3,h2")) || (summary ? "Quick revision" : "Topic " + (result.length + 1));
    const sec = parseTimestampSec(section.querySelector("[data-timestamp]")?.getAttribute("data-timestamp") || "");
    const sources: string[] = [];
    section.querySelectorAll(".sp-note-ref").forEach((ref) => {
      const url = text(ref);
      try {
        const parsed = new URL(url);
        if (parsed.protocol === "https:" && !parsed.username && !parsed.password) sources.push(parsed.href);
      } catch {}
      ref.remove();
    });
    const full = text(section);
    const facts: Fact[] = [];
    const add = (label: string, body: string, priority: boolean) => {
      const cue = label.replace(/[\s:–—]+$/, "").trim() || title;
      const answer = body.replace(/^[\s:–—]+/, "").trim();
      const key = [title, cue, answer].join("|").toLowerCase();
      if (!answer || seen.has(key)) return;
      seen.add(key);
      facts.push({ cue, answer, priority: priority || summary, review: /\[verify\]/i.test(cue + " " + answer) });
    };
    const position = positions.get(section) ?? 0;
    const rows = section.classList.contains("sp-note-personal")
      ? [section]
      : Array.from(section.querySelectorAll("li, tr, blockquote, p"));
    rows.forEach((el) => {
      if (el.parentElement?.closest("li, tr, blockquote, p")) return;
      if (el.tagName === "TR") {
        const cells = Array.from(el.querySelectorAll("td"), text);
        if (cells.length >= 2) add(cells[0], cells.slice(1).filter(Boolean).join(" · "), true);
        return;
      }
      const label = text(el.querySelector(".sp-note-callout-title"));
      el.querySelectorAll("[data-timestamp],.sp-note-callout-title").forEach((n) => n.remove());
      const line = text(el);
      const lead = text(el.querySelector("strong,b"));
      if (lead && line.startsWith(lead) && lead.length < line.length) add(lead, line.slice(lead.length), true);
      else if (lead && line.endsWith(lead) && lead !== line) add(line.slice(0, -lead.length), lead, true);
      else {
        const pair = line.match(/^(.{2,95}?)(?:\s*→\s*|:\s+|\s+[—–]\s+)(.+)$/);
        if (pair) add(pair[1], pair[2], true);
        else add(label || title, line, Boolean(label || el.tagName === "BLOCKQUOTE"));
      }
    });
    if (facts.length || full) result.push({ title, sec, facts, sources, position, summary, personal, text: full });
  }
  return result;
}

export function currentTopic(topics: Topic[], sec: number) {
  let active = -1,
    latest = -1;
  topics.forEach((topic, i) => {
    if (!topic.summary && !topic.personal && topic.sec !== null && topic.sec <= sec && topic.sec >= latest) {
      active = i;
      latest = topic.sec;
    }
  });
  return active;
}

export function noteMarkdown(html: string) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("sup,sub").forEach((el) => el.replaceWith((el.tagName === "SUP" ? "^" : "_") + text(el)));
  doc.querySelectorAll("br").forEach((el) => el.replaceWith("\n"));
  doc.querySelectorAll("tr,.sp-note-sec-head").forEach((row) => {
    row.textContent = Array.from(row.children, text).filter(Boolean).join(" · ");
  });
  doc.querySelectorAll("div,section,h2,h3,h4,h5,p,li,tr,blockquote,.sp-note-ref").forEach((el) => {
    const prefix = el.matches("h2,h3,h4,h5,.sp-note-sec-head")
      ? "## "
      : el.matches("blockquote")
        ? "> "
        : el.matches("li")
          ? "- "
          : "";
    el.prepend("\n" + prefix);
    el.append("\n");
  });
  return (doc.body.textContent || "").replace(/\n{3,}/g, "\n\n").trim();
}

export function exportNotes(html: string, title: string, print: boolean) {
  const body = noteMarkdown(html);
  if (print) {
    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;width:0;height:0;border:0";
    document.body.appendChild(frame);
    const page = frame.contentDocument!;
    page.title = title;
    const paper = page.createElement("div");
    paper.style.cssText = "white-space:pre-wrap;font:14px/1.5 system-ui;overflow-wrap:anywhere";
    paper.textContent = body.replace(/^## /gm, "");
    page.body.appendChild(paper);
    frame.contentWindow!.print();
    setTimeout(() => frame.remove(), 60000);
  } else {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([body], { type: "text/markdown;charset=utf-8" }));
    link.download = (title || "StudyPlanner").replace(/[^\p{L}\p{N} -]+/gu, "").slice(0, 80) + ".md";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  }
}
