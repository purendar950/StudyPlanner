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

export function pickLang(val: LangText | string | undefined, lang: "en" | "hi" | "bilingual"): string {
  if (!val) return "";
  if (typeof val === "string") return val;
  const en = val.en || "";
  const hi = val.hi || "";
  if (lang === "hi") return hi || en;
  if (lang === "bilingual" && en && hi && en !== hi) {
    return `${en}<div style="margin-top:6px;opacity:0.85;font-size:0.94em">${hi}</div>`;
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
