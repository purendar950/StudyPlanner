import { parseTimestampSec } from "./note-timestamp";

export interface PastedTranscript {
  /** "[MM:SS] text" lines, or plain lines when the pasted text has no times. */
  text: string;
  hasTimes: boolean;
}

const MAX_CHARS = 450_000;
const MIN_CHARS = 200;
const LINE_CHARS = 420;
const LINE_SEC = 20;

const CUE_RE = /^((?:\d{1,2}:)?\d{1,2}:\d{2})(?:[.,]\d{1,3})?\s*-->/;
const STAMP_RE = /^[[(]?((?:\d{1,2}:)?\d{1,3}:\d{2})(?:[.,]\d{1,3})?[\])]?(?:\s*[-–—|]\s*|\s+|$)(.*)$/;
// YouTube's screen-reader copy of each time, e.g. "1 minute, 5 seconds".
const SPOKEN_TIME_RE = /^\d+ (?:hours?|minutes?|seconds?)(?:, \d+ (?:minutes?|seconds?))*$/i;

function stamp(sec: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(sec / 3600);
  const rest = `${pad(Math.floor((sec % 3600) / 60))}:${pad(sec % 60)}`;
  return h ? `[${h}:${rest}]` : `[${rest}]`;
}

function wrap(text: string): string[] {
  return text.match(new RegExp(`\\S[\\s\\S]{0,${LINE_CHARS - 1}}(?=\\s|$)|\\S{1,${LINE_CHARS}}`, "g")) || [];
}

/** Read a transcript copied from YouTube, an SRT/VTT subtitle file, or plain text. */
export function parsePastedTranscript(raw: string): PastedTranscript {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.replace(/<[^>]+>/g, "").trim())
    .filter((l) => l && !/^(?:WEBVTT|Kind:|Language:)/.test(l) && !SPOKEN_TIME_RE.test(l));
  const cues = lines.map((l) => l.match(CUE_RE));
  const stamps = lines.map((l) => l.match(STAMP_RE));
  const isSubtitleFile = cues.some(Boolean);
  // When times sit on their own lines, a time inside a sentence is lecture text.
  const alone = stamps.filter((m) => m && !m[2]).length;
  const ownLine = alone * 2 >= stamps.filter(Boolean).length;

  const segments: Array<{ sec: number; text: string }> = [];
  const plain: string[] = [];
  let sec: number | null = null;
  let times = 0;
  lines.forEach((line, i) => {
    let text = line;
    const m = isSubtitleFile ? cues[i] : stamps[i];
    if (m && (isSubtitleFile || !ownLine || !m[2])) {
      sec = parseTimestampSec(m[1]);
      times += 1;
      text = isSubtitleFile ? "" : m[2];
    } else if (isSubtitleFile && /^\d+$/.test(line) && cues[i + 1]) {
      text = "";
    }
    if (!text) return;
    plain.push(text);
    segments.push({ sec: sec ?? 0, text });
  });

  const hasTimes = times >= 2;
  const out: string[] = [];
  if (hasTimes) {
    let start = 0;
    let parts: string[] = [];
    const flush = () => {
      for (const part of wrap(parts.join(" "))) out.push(`${stamp(start)} ${part.trim()}`);
      parts = [];
    };
    for (const seg of segments) {
      if (parts.length && (seg.sec - start >= LINE_SEC || seg.sec < start || parts.join(" ").length > LINE_CHARS)) flush();
      if (!parts.length) start = seg.sec;
      parts.push(seg.text);
    }
    if (parts.length) flush();
  } else {
    out.push(...wrap(plain.join(" ")).map((l) => l.trim()));
  }

  const text = out.join("\n");
  if (text.length < MIN_CHARS) throw new Error("This text is too short. Paste the full transcript of the lecture.");
  if (text.length > MAX_CHARS) throw new Error("This transcript is too long. Paste only the transcript of this one lecture.");
  return { text, hasTimes };
}
