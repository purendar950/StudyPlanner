import { pickImg, pickLang } from "@/components/MathText";
import type { QuizQuestion, LangText } from "@/lib/types";

export type Figure = { label: string; src: string; alt: string };

export function collectFigures(q: QuizQuestion, lang: "en" | "hi" | "bilingual", revealed: boolean) {
  const figures: Figure[] = [];
  function add(label: string, text: LangText | string | undefined, image?: string | LangText) {
    const src = pickImg(image, lang);
    if (src) figures.push({label, src, alt: ""});
    const html = pickLang(text, lang);
    if (!/<(?:img|svg)\b/i.test(html)) return;
    // Inert markup only. Never mount question HTML or execute embedded scripts.
    const template = document.createElement("template");
    template.innerHTML = html;
    template.content.querySelectorAll("img, svg").forEach(el => {
      const svg = el.localName === "svg";
      const url = svg ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(el))
        : el.getAttribute("src") || "";
      const alt = (el.getAttribute("alt") || el.querySelector("title")?.textContent || "").slice(0, 250);
      if (!url || url !== src) figures.push({label, src: url, alt});
    });
  }
  add("Question", q.question, q.question_image);
  for (const n of [1,2,3,4,5] as const) {
    add("Option " + "ABCDE"[n-1], q[`option_${n}`], q[`option_image_${n}`]);
  }
  if (revealed) add("Solution", q.solution_text, q.solution_image);
  return figures;
}

// Compose labelled panels into the one image accepted by the existing chat API.
// Only pixels are sent, never the original storage URL or its query parameters.
export async function renderFigures(figures: Figure[], signal: AbortSignal) {
  if (figures.length > 8) throw Error("Too many diagrams. Use Ask AI with a screenshot instead.");
  const panels = await Promise.all(figures.map(async ({src,label}) => {
    if (!src) throw Error("Missing diagram");
    const url = new URL(src, location.href);
    if (!(url.protocol === "https:" || url.origin === location.origin || /^data:image\/(?:svg\+xml|png|jpeg|webp|gif)[;,]/i.test(src))) {
      throw Error("Unsupported diagram");
    }
    const img = new Image();
    img.referrerPolicy = "no-referrer";
    img.crossOrigin = "anonymous";
    const abort = () => img.removeAttribute("src");
    signal.throwIfAborted();
    signal.addEventListener("abort", abort, {once:true});
    const timer = setTimeout(abort, 10000);
    try {
      img.src = url.href;
      await img.decode();
      signal.throwIfAborted();
      if (!img.naturalWidth || !img.naturalHeight) throw Error("Invalid diagram");
      const scale = Math.min(1, 1250 / img.naturalWidth, 1100 / img.naturalHeight);
      return {img, label, w: img.naturalWidth*scale, h: img.naturalHeight*scale};
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    }
  }));
  const height = panels.reduce((h,p) => h+p.h+44, 0);
  const scale = Math.min(1, 2400 / height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(Math.max(260, ...panels.map(p=>p.w+24))*scale);
  canvas.height = Math.ceil(height*scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("No image support");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.scale(scale,scale);
  ctx.fillStyle = "#111";
  ctx.font = "bold 19px sans-serif";
  let y = 0;
  for (const panel of panels) {
    ctx.fillText(panel.label,12,y+22);
    ctx.drawImage(panel.img,12,y+32,panel.w,panel.h);
    y += panel.h+44;
  }
  const data = canvas.toDataURL("image/jpeg",0.85);
  if (data.length > 2800000 || !data.startsWith("data:image/")) throw Error("Large image");
  return data;
}
