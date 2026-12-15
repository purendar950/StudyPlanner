"use client";

import { useEffect, useRef } from "react";
import type { LangText } from "@/lib/types";

declare global {
  interface Window {
    MathJax?: {
      typesetPromise?: (els?: HTMLElement[]) => Promise<void>;
    };
  }
}

export function splitExamTag(raw: string | undefined): { body: string; tag: string } {
  const s = String(raw || "");
  const m = s.match(/(\s*(?:<br\s*\/?>)?\s*\[(?:RRB|RPF|SSC|Delhi\s+Police|IB|DSSSB)[^\]]+\]\s*)$/i);
  if (!m || m.index === undefined) return { body: s, tag: "" };
  return {
    body: s.slice(0, m.index),
    tag: m[1].replace(/<br\s*\/?>/gi, "").replace(/^[\s[]+|[\s\]]+$/g, ""),
  };
}

export function mdBoldToHtml(html: string): string {
  const s = String(html || "");
  if (!s.includes("**")) return s;
  let inBold = false;
  const out = s
    .split(/(<[^>]+>|\$\$[\s\S]+?\$\$|\$[^$\n]+?\$|\\\([\s\S]+?\\\))/g)
    .map((seg) => {
      if (!seg || seg[0] === "<" || seg[0] === "$" || seg.startsWith("\\(")) return seg;
      let res = "";
      let rest = seg;
      for (;;) {
        const openIdx = rest.indexOf("**");
        if (openIdx < 0) {
          res += rest;
          break;
        }
        if (inBold) {
          res += rest.slice(0, openIdx) + "</strong>";
          inBold = false;
          rest = rest.slice(openIdx + 2);
          continue;
        }
        const after = rest.slice(openIdx + 2);
        const closeIdx = after.indexOf("**");
        res += rest.slice(0, openIdx);
        if (closeIdx >= 0) {
          res += "<strong>" + after.slice(0, closeIdx) + "</strong>";
          rest = after.slice(closeIdx + 2);
          continue;
        }
        res += "<strong>" + after;
        inBold = true;
        break;
      }
      return res;
    })
    .join("");
  return inBold ? out + "</strong>" : out;
}

export function pickQuestionHtml(
  val: LangText | string | undefined,
  lang: "en" | "hi" | "bilingual"
): { html: string; tag: string } {
  if (!val) return { html: "", tag: "" };
  if (typeof val === "string") {
    const p = splitExamTag(val);
    return { html: mdBoldToHtml(p.body), tag: p.tag };
  }
  const pe = splitExamTag(val.en || "");
  const ph = splitExamTag(val.hi || "");
  const tag = pe.tag || ph.tag || "";
  const e = mdBoldToHtml(pe.body);
  const h = mdBoldToHtml(ph.body);
  if (lang === "hi") return { html: h || e, tag };
  if (lang === "bilingual" && e && h && e !== h) {
    return { html: `${e}<div class="hi-block">${h}</div>`, tag };
  }
  return { html: e || h, tag };
}

export function pickLang(val: LangText | string | undefined, lang: "en" | "hi" | "bilingual"): string {
  if (!val) return "";
  if (typeof val === "string") return mdBoldToHtml(val);
  const en = mdBoldToHtml(val.en || "");
  const hi = mdBoldToHtml(val.hi || "");
  if (lang === "hi") return hi || en;
  if (lang === "bilingual" && en && hi && en !== hi) {
    return `${en}<div class="hi-block">${hi}</div>`;
  }
  return en || hi;
}

export function pickImg(val: LangText | string | undefined, lang: "en" | "hi" | "bilingual"): string {
  if (!val) return "";
  if (typeof val === "string") return val.trim();
  const en = (val.en || "").trim();
  const hi = (val.hi || "").trim();
  if (lang === "hi") return hi || en;
  return en || hi;
}

export function MathText({ html, className }: { html: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (ref.current && window.MathJax?.typesetPromise) {
      window.MathJax.typesetPromise([ref.current]).catch(() => {});
    }
  }, [html]);

  return <div ref={ref} className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}
