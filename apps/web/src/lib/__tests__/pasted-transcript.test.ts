import { describe, expect, it } from "vitest";
import { parsePastedTranscript } from "../pasted-transcript";

const pad = "word ".repeat(60).trim();

describe("parsePastedTranscript", () => {
  it("reads YouTube's copied transcript and keeps times said in the lecture as text", () => {
    const r = parsePastedTranscript(`0:00\nArticle 14\n0:05\n5 seconds\n10:30 train example ${pad}\n1:02:03\n1 hour, 2 minutes, 3 seconds\nthe end`);
    expect(r.hasTimes).toBe(true);
    expect(r.text.startsWith("[00:00] Article 14 10:30 train example word")).toBe(true);
    expect(r.text.endsWith("[1:02:03] the end")).toBe(true);
    expect(r.text).not.toContain("seconds");
  });

  it("reads times written in front of each line", () => {
    const r = parsePastedTranscript(`[00:00] first\n(01:15) second ${pad}\n75:20 - third`);
    expect(r.text.split("\n")).toEqual(["[00:00] first", `[01:15] second ${pad}`, "[1:15:20] third"]);
  });

  it("reads SRT and VTT files", () => {
    const srt = parsePastedTranscript(`1\n00:00:01,000 --> 00:00:04,000\n<i>Hello</i> 1947\n\n2\n00:01:05,500 --> 00:01:09,000\n1947\n${pad}`);
    expect(srt.text).toBe(`[00:01] Hello 1947\n[01:05] 1947 ${pad}`);
    const vtt = parsePastedTranscript(`WEBVTT\n\n00:01.000 --> 00:04.000\nHello\n\n01:05.000 --> 01:09.000\n${pad}`);
    expect(vtt.text).toBe(`[00:01] Hello\n[01:05] ${pad}`);
  });

  it("splits long plain text into lines without inventing times", () => {
    const r = parsePastedTranscript("राष्ट्रपति ".repeat(500));
    expect(r.hasTimes).toBe(false);
    expect(r.text).not.toContain("[");
    expect(Math.max(...r.text.split("\n").map((l) => l.length))).toBeLessThanOrEqual(420);
    expect(r.text.split(/\s+/)).toHaveLength(500);
  });

  it("rejects text too short to be a lecture", () => {
    expect(() => parsePastedTranscript("0:00\nhi")).toThrow(/too short/);
  });
});
