"use client";

import { sanitizeHtml } from "@/lib/sanitize-html";
import { useEffect, useRef } from "react";
import type { LangText } from "@/lib/types";

declare global {
  interface Window {
    MathJax?: {
      tex?: { inlineMath?: string[][]; displayMath?: string[][] };
      options?: { skipHtmlTags?: string[] };
      startup?: { promise?: Promise<void> };
      typesetClear?: (els?: HTMLElement[]) => void;
      typesetPromise?: (els?: HTMLElement[]) => Promise<void>;
    };
  }
}

const MATHJAX_CDN_PRIMARY = "https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/tex-mml-chtml.js";
const MATHJAX_CDN_FALLBACK = "https://cdnjs.cloudflare.com/ajax/libs/mathjax/3.2.2/es5/tex-mml-chtml.js";
const MATHJAX_SRI = "sha384-Wuix6BuhrWbjDBs24bXrjf4ZQ5aFeFWBuKkFekO2t8xFU0iNaLQfp2K6/1Nxveei";

function ensureMathJaxConfig() {
  if (typeof window === "undefined" || window.MathJax) return;
  window.MathJax = {
    tex: {
      inlineMath: [["\\(", "\\)"], ["$", "$"]],
      displayMath: [["\\[", "\\]"], ["$$", "$$"]],
    },
    options: { skipHtmlTags: ["script", "noscript", "style", "textarea", "pre"] },
  };
}

function injectPinnedMathJaxScript(src: string) {
  if (typeof document === "undefined") return;
  ensureMathJaxConfig();
  const exists = Array.from(document.scripts).some((s) => s.src === src);
  if (exists) return;
  const sc = document.createElement("script");
  sc.src = src;
  sc.integrity = MATHJAX_SRI;
  sc.crossOrigin = "anonymous";
  sc.async = true;
  document.head.appendChild(sc);
}

const readyCallbacks = new Set<() => void>();
let pollTimer: number | null = null;
let fallbackInjected = false;
let typesetChain: Promise<void> = Promise.resolve();

function ensureMathJaxReady(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  if (window.MathJax?.typesetPromise) {
    const start = window.MathJax.startup?.promise || Promise.resolve();
    start.then(cb).catch(cb);
    return () => {};
  }

  readyCallbacks.add(cb);
  if (pollTimer === null) {
    const startedAt = Date.now();
    pollTimer = window.setInterval(() => {
      if (window.MathJax?.typesetPromise) {
        if (pollTimer !== null) {
          window.clearInterval(pollTimer);
          pollTimer = null;
        }
        const start = window.MathJax.startup?.promise || Promise.resolve();
        start
          .catch(() => {})
          .finally(() => {
            const cbs = Array.from(readyCallbacks);
            readyCallbacks.clear();
            cbs.forEach((fn) => fn());
          });
        return;
      }
      const elapsed = Date.now() - startedAt;
      // If primary CDN failed or stalled > 2.5s, inject backup MathJax CDN once (pinned + SRI)
      if (elapsed > 2500 && !fallbackInjected) {
        fallbackInjected = true;
        injectPinnedMathJaxScript(MATHJAX_CDN_FALLBACK);
      }
      if (elapsed > 20000 && pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
        readyCallbacks.clear();
      }
    }, 120);
  }

  return () => {
    readyCallbacks.delete(cb);
  };
}

function queueMathJaxTypeset(el: HTMLElement): Promise<void> {
  const mj = window.MathJax;
  if (!mj?.typesetPromise) return Promise.resolve();
  const startup = mj.startup?.promise || Promise.resolve();
  typesetChain = typesetChain
    .catch(() => {})
    .then(() => startup.catch(() => {}))
    .then(() => {
      if (!el.isConnected) return;
      try {
        mj.typesetClear?.([el]);
      } catch {}
      return mj.typesetPromise!([el]);
    })
    .catch(() => {});
  return typesetChain;
}

function escapeHtmlBasic(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function convertMathExprToHtml(rawTex: string): string {
  let s = escapeHtmlBasic(rawTex.trim());

  // Unwrap formatting macros
  for (let i = 0; i < 3; i++) {
    s = s.replace(/\\(?:text|mathrm|mathbf|textbf|boldsymbol)\{([^{}]*)\}/g, "$1");
  }

  // \sqrt{...}
  for (let i = 0; i < 3; i++) {
    s = s.replace(/\\sqrt\{([^{}]+)\}/g, "√($1)");
  }

  // \frac / \dfrac / \tfrac (inner-to-outer passes for nested fractions)
  for (let i = 0; i < 4; i++) {
    s = s.replace(
      /\\(?:d|t)?frac\{([^{}]+)\}\{([^{}]+)\}/g,
      '<span class="sp-frac"><span class="sp-fn">$1</span><span class="sp-fd">$2</span></span>'
    );
  }

  const symbolMap: Array<[RegExp, string]> = [
    [/\\times\b/g, "×"],
    [/\\div\b/g, "÷"],
    [/\\cdot\b/g, "·"],
    [/\\pm\b/g, "±"],
    [/\\mp\b/g, "∓"],
    [/\\Rightarrow\b|\\implies\b/g, "⇒"],
    [/\\Leftarrow\b/g, "⇐"],
    [/\\Leftrightarrow\b|\\iff\b/g, "⇔"],
    [/\\rightarrow\b|\\to\b/g, "→"],
    [/\\leftarrow\b/g, "←"],
    [/\\leq?\b/g, "≤"],
    [/\\geq?\b/g, "≥"],
    [/\\neq?\b/g, "≠"],
    [/\\approx\b/g, "≈"],
    [/\\equiv\b/g, "≡"],
    [/\\propto\b/g, "∝"],
    [/\\infty\b/g, "∞"],
    [/\\pi\b/g, "π"],
    [/\\theta\b/g, "θ"],
    [/\\alpha\b/g, "α"],
    [/\\beta\b/g, "β"],
    [/\\gamma\b/g, "γ"],
    [/\\delta\b/g, "δ"],
    [/\\Delta\b/g, "Δ"],
    [/\\lambda\b/g, "λ"],
    [/\\mu\b/g, "μ"],
    [/\\sigma\b/g, "σ"],
    [/\\sum\b/g, "Σ"],
    [/\\degree\b|\\circ\b/g, "°"],
    [/\\angle\b/g, "∠"],
    [/\\triangle\b/g, "△"],
    [/\\perp\b/g, "⊥"],
    [/\\parallel\b/g, "∥"],
    [/\\therefore\b/g, "∴"],
    [/\\because\b/g, "∵"],
    [/\\left|\\right/g, ""],
    [/\\%/g, "%"],
    [/\\[,;:! ]/g, " "],
  ];
  for (const [re, rep] of symbolMap) {
    s = s.replace(re, rep);
  }

  // Superscripts & subscripts
  s = s.replace(/\^\{([^{}]+)\}/g, "<sup>$1</sup>");
  s = s.replace(/\^([A-Za-z0-9°])/g, "<sup>$1</sup>");
  s = s.replace(/_\{([^{}]+)\}/g, "<sub>$1</sub>");
  s = s.replace(/_([A-Za-z0-9])/g, "<sub>$1</sub>");

  return s.replace(/\{([^{}]+)\}/g, "$1").trim();
}

function normalizeMathDelimiters(html: string): string {
  return String(html || "").replace(/\\\\([()[\]])/g, "\\$1");
}

function hasMathDelimiters(html: string): boolean {
  return /\\\(|\\\[|\$\$|\$[^$\n]+\$/.test(html);
}

export function renderFallbackMathHtml(html: string): string {
  const s = normalizeMathDelimiters(html);
  if (!hasMathDelimiters(s)) return s;

  return s
    .split(/(<[^>]+>|\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$[^$\n]+?\$)/g)
    .map((seg) => {
      if (!seg || seg[0] === "<") return seg;
      if (seg.startsWith("$$") && seg.endsWith("$$") && seg.length > 4) {
        return `<span class="sp-math-blk">${convertMathExprToHtml(seg.slice(2, -2))}</span>`;
      }
      if ((seg.startsWith("\\(") && seg.endsWith("\\)")) || (seg.startsWith("\\[") && seg.endsWith("\\]"))) {
        const inner = convertMathExprToHtml(seg.slice(2, -2));
        return seg.startsWith("\\[")
          ? `<span class="sp-math-blk">${inner}</span>`
          : `<span class="sp-math-in">${inner}</span>`;
      }
      if (seg.startsWith("$") && seg.endsWith("$") && seg.length > 2) {
        const rawInner = seg.slice(1, -1).trim();
        // Avoid rewriting normal price text like "$100 ... $200"
        if (/^\d[\d,.]*(?:\s|$)/.test(rawInner)) return seg;
        return `<span class="sp-math-in">${convertMathExprToHtml(rawInner)}</span>`;
      }
      return seg;
    })
    .join("");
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
    .split(/(<[^>]+>|\$\$[\s\S]+?\$\$|\$[^$\n]+?\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\])/g)
    .map((seg) => {
      if (!seg || seg[0] === "<" || seg[0] === "$" || seg.startsWith("\\(") || seg.startsWith("\\[")) return seg;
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
    const el = ref.current;
    if (!el) return;
    let cancelled = false;
    const rawHtml = normalizeMathDelimiters(html);

    const needsMath = hasMathDelimiters(rawHtml);

    if (!needsMath) {
      el.innerHTML = sanitizeHtml(rawHtml);
      return;
    }

    // Inject pinned + SRI MathJax lazily only when math content renders
    if (typeof window !== "undefined" && !window.MathJax?.typesetPromise) {
      injectPinnedMathJaxScript(MATHJAX_CDN_PRIMARY);
    }

    if (window.MathJax?.typesetPromise) {
      el.innerHTML = sanitizeHtml(rawHtml);
      queueMathJaxTypeset(el);
      return;
    }

    // Show clean formatted fallback immediately (no raw \( \frac{...} \) text), then upgrade when MathJax finishes loading
    el.innerHTML = sanitizeHtml(renderFallbackMathHtml(rawHtml));

    const cancelWait = ensureMathJaxReady(() => {
      if (cancelled || !el.isConnected) return;
      el.innerHTML = sanitizeHtml(rawHtml);
      queueMathJaxTypeset(el);
    });

    return () => {
      cancelled = true;
      cancelWait();
    };
  }, [html]);

  return <div ref={ref} className={className} suppressHydrationWarning />;
}
