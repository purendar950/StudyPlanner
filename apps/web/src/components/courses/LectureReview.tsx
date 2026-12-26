"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Check,
  Clock,
  ImagePlus,
  ListFilter,
  PenLine,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { courseAiChat, findCoursePyqs, type CoursePyqItem } from "@/lib/courses-client";
import { currentTopic, exportNotes, noteClock, reviewTopics, type Topic } from "@/lib/note-review";
import { compressImageFile, InlinePyqPractice } from "./CourseAiTutorTab";
import "./lecture-review.css";

export const views = ["Complete", "Exam", "One-liners", "Recall", "PYQs"] as const;
export type View = (typeof views)[number];

type Props = {
  html: string;
  editor: React.RefObject<HTMLDivElement | null>;
  children: React.ReactNode;
  videoId: string;
  enrollmentId: string;
  videoTitle: string;
  activeChapter: string;
  paid: boolean;
  writing: boolean;
  view: View;
  changeView: (view: View) => void;
  follow: boolean;
  toggleFollow: () => void;
  pauseFollow: () => void;
  sec: number;
  now: () => number;
  seek: (sec: number) => void;
  add: (message: string, sec: number) => void;
  language: string;
};

function Stamp({ topic, seek }: { topic: Topic; seek: Props["seek"] }) {
  return topic.sec == null ? null : (
    <button className="lr-stamp" type="button" onClick={() => seek(topic.sec!)}>
      <Clock size={12} />
      {noteClock(topic.sec)}
    </button>
  );
}

function RelatedQuestions({ topic, title, paid }: { topic: string; title: string; paid: boolean }) {
  const [query, setQuery] = useState(topic);
  const [results, setResults] = useState<CoursePyqItem[]>([]);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  if (!paid) return <p>Related questions require an active pass. You can still revise your notes in Recall.</p>;
  const search = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !query.trim()) return;
    setBusy(true);
    setStatus("");
    setResults([]);
    try {
      const res = await findCoursePyqs({
        videoTitle: title,
        activeChapter: topic,
        topicQuery: query.trim(),
        limit: 5,
      });
      setResults(res.items);
      setStatus(
        res.items.length
          ? "From your question bank · " + res.items.length + " matched"
          : "No accessible matches in this search. Try a shorter topic or a specific phrase.",
      );
    } catch {
      setStatus("Could not load questions. Check your connection and pass, then try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <h3>Related PYQs</h3>
      <p className="lr-sub">Search your question bank using this topic or a phrase from your lecture.</p>
      <form className="lr-row" onSubmit={search}>
        <input
          aria-label="Question topic"
          placeholder="e.g. Nobel Prize"
          value={query}
          disabled={busy}
          maxLength={180}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button className="lr-primary" disabled={busy || !query.trim()}>
          {busy ? "Searching…" : "Find PYQs"}
        </button>
      </form>
      {topic && topic !== query && !busy && (
        <button type="button" onClick={() => setQuery(topic)}>
          Use current topic
        </button>
      )}
      <p className="lr-sub" role="status">
        {status}
      </p>
      {results.length > 0 && <InlinePyqPractice items={results} />}
    </>
  );
}

function Revision({ topics, view, seek }: { topics: Topic[]; view: View; seek: Props["seek"] }) {
  const [filter, setFilter] = useState("");
  const [hide, setHide] = useState(false);
  const [show, setShow] = useState(false);
  const [seen, setSeen] = useState<Set<number>>(new Set());
  const [card, setCard] = useState(0);
  const base = topics.some((t) => !t.summary && t.facts.length) ? topics.filter((t) => !t.summary) : topics;
  const recall = base.flatMap((topic) => topic.facts.filter((f) => !f.review).map((fact) => ({ fact, topic })));
  if (view === "Recall") {
    const item = recall[card];
    if (!recall.length)
      return (
        <p>Add facts or a comparison table to your notes to practise recall. Unconfirmed facts are left out.</p>
      );
    const advance = (correct: boolean) => {
      const next = new Set(seen);
      if (correct) next.add(card);
      setSeen(next);
      setShow(false);
      for (let i = 1; i <= recall.length; i++) {
        const j = (card + i) % recall.length;
        if (!next.has(j)) {
          setCard(j);
          break;
        }
      }
    };
    return (
      <div className="lr-card">
        <div className="lr-between">
          <strong>
            {seen.size} / {recall.length} recalled
          </strong>
          {item && <Stamp topic={item.topic} seek={seek} />}
        </div>
        <progress value={seen.size} max={recall.length} />
        {seen.size >= recall.length || !item ? (
          <>
            <h3>Revision complete</h3>
            <button
              onClick={() => {
                setCard(0);
                setSeen(new Set());
                setShow(false);
              }}
            >
              Practise again
            </button>
          </>
        ) : (
          <>
            <div className="lr-sub">{item.topic.title}</div>
            <h3>
              {item.fact.cue === item.topic.title ? "What do you remember about this topic?" : item.fact.cue}
            </h3>
            {show ? (
              <>
                <p className="lr-answer">{item.fact.answer}</p>
                <div className="lr-row">
                  <button onClick={() => advance(false)}>Review again</button>
                  <button className="lr-primary" onClick={() => advance(true)}>
                    <Check size={15} /> Got it
                  </button>
                </div>
              </>
            ) : (
              <button className="lr-primary" onClick={() => setShow(true)}>
                Show answer
              </button>
            )}
          </>
        )}
      </div>
    );
  }

  const exam = view === "Exam";
  const sorted = exam ? [...topics.filter((t) => t.summary), ...base.filter((t) => !t.summary)] : base;
  const query = filter.trim().toLowerCase();
  const groups = sorted
    .map((t) => {
      const selected =
        exam && t.facts.some((f) => f.priority) ? t.facts.filter((f) => f.priority || f.review) : t.facts;
      return {
        ...t,
        facts: selected.filter((f) => [t.title, f.cue, f.answer].join(" ").toLowerCase().includes(query)),
      };
    })
    .filter((t) => t.facts.length);
  return (
    <>
      <div className="lr-row">
        <input
          aria-label="Search revision"
          placeholder="Search revision…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        {!exam && <button onClick={() => setHide(!hide)}>{hide ? "Show answers" : "Hide answers"}</button>}
      </div>
      <p className="lr-sub">
        {exam ? "Summary, key terms, formulas and exam alerts" : "One fact per line"} ·{" "}
        {groups.reduce((n, g) => n + g.facts.length, 0)} facts
      </p>
      {!groups.length && (
        <p>{query ? "No matching facts." : "Use bullets, a table or paragraphs for revision."}</p>
      )}
      {groups.map((t) => (
        <details className="lr-group" key={t.position} open>
          <summary>{t.title}</summary>
          <Stamp topic={t} seek={seek} />
          {t.facts.map((f, i) => (
            <div className="lr-fact" key={i}>
              <strong>{f.cue}</strong>
              {hide ? (
                <details>
                  <summary>Reveal</summary>
                  <span>{f.answer}</span>
                </details>
              ) : (
                <span>{f.answer}</span>
              )}
              {f.review && <small>Check this against the lecture</small>}
            </div>
          ))}
        </details>
      ))}
    </>
  );
}

// Local calendar export keeps revision reminders independent of the AI service.
function reminders(title: string) {
  const at = new Date();
  const safe = (title || "Lecture notes").replace(/[\r\n,;\\]/g, " ").slice(0, 60);
  const day = (dt: Date) =>
    [dt.getFullYear(), String(dt.getMonth() + 1).padStart(2, "0"), String(dt.getDate()).padStart(2, "0")].join("");
  const events = [1, 3, 7, 15].map((offset) => {
    const dt = new Date(at);
    dt.setDate(dt.getDate() + offset);
    return [
      "BEGIN:VEVENT",
      "UID:" + crypto.randomUUID() + "@studyplanner",
      "DTSTAMP:" + at.toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z",
      "DTSTART;VALUE=DATE:" + day(dt),
      "SUMMARY:Revise " + safe,
      "URL:" + location.origin + location.pathname,
      "END:VEVENT",
    ].join("\r\n");
  });
  const content = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//StudyPlanner//Revision//EN",
    ...events,
    "END:VCALENDAR",
    "",
  ].join("\r\n");
  const a = document.createElement("a");
  a.download = "StudyPlanner-revision.ics";
  a.href = URL.createObjectURL(new Blob([content], { type: "text/calendar" }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export function LectureReview(p: Props) {
  const [panel, setPanel] = useState<"topics" | "capture" | "settings" | null>(null);
  const [query, setQuery] = useState("");
  const [size, setSize] = useState(15);
  const [draft, setDraft] = useState("");
  const [stamp, setStamp] = useState<number | null>(null);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState("");
  const upload = useRef<HTMLInputElement>(null);
  const [snippet, setSnippet] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const complete = p.view === "Complete";
  // Delay re-indexing during manual typing. Switching to a revision mode or
  // opening search always uses the current editor content immediately.
  const [settled, setSettled] = useState(p.html);
  useEffect(() => {
    if (p.writing) return;
    if (document.activeElement !== p.editor.current) {
      setSettled(p.html);
      return;
    }
    const timer = window.setTimeout(() => setSettled(p.html), 300);
    return () => window.clearTimeout(timer);
  }, [p.html, p.writing, p.editor]);
  const note = p.writing ? "" : complete && !panel ? settled : p.html;
  const topics = useMemo(() => reviewTopics(note), [note]);
  const index = currentTopic(topics, p.sec);
  const topic = topics[index];
  const firstTopic = topics.find((t) => !t.personal && !t.summary);
  const verifyCount = useMemo(() => topics.filter((t) => /\[verify\]/i.test(t.text)).length, [topics]);
  useEffect(() => {
    try {
      const n = Number(localStorage.getItem("sp_notes_size"));
      if (n >= 13 && n <= 21) setSize(n);
    } catch {}
  }, []);
  useEffect(() => {
    if (p.writing) {
      setPanel(null);
      setCollapsed(false);
    }
  }, [p.writing]);

  const choose = (t: Topic) => {
    p.changeView("Complete");
    setCollapsed(false);
    setPanel(null);
    if (t.sec !== null) p.seek(t.sec);
    p.pauseFollow();
    requestAnimationFrame(() => {
      const el = p.editor.current;
      if (!el) return;
      const part = el.children[t.position - 1];
      el.scrollTo?.({
        top: part ? el.scrollTop + part.getBoundingClientRect().top - el.getBoundingClientRect().top - 14 : 0,
      });
    });
  };
  const capture = () => {
    const sel = window.getSelection();
    setSnippet(
      complete && sel && p.editor.current?.contains(sel.anchorNode) && p.editor.current.contains(sel.focusNode)
        ? sel.toString().trim().slice(0, 3000)
        : "",
    );
    setPanel(panel === "capture" ? null : "capture");
  };
  const assist = async (file?: File) => {
    if (working || draft.trim() || (!file && !snippet)) return;
    const when = p.now();
    setStamp(when);
    setWorking(true);
    setMessage("");
    try {
      const response = await courseAiChat({
        mode: "notes",
        enrollmentId: p.enrollmentId,
        videoId: p.videoId,
        videoTitle: "",
        videoDescription: "",
        activeChapter: "",
        timestamp: when,
        imageDataUrl: file ? await compressImageFile(file) : undefined,
        messages: [
          {
            role: "user",
            content:
              (file
                ? "Transcribe only what is visible on my lecture slide. Preserve all table entries and formulas. Mark illegible details [verify]."
                : "Rewrite only this selected passage as concise exam facts. Keep names, numbers and uncertainty unchanged.") +
              " Return plain text in " +
              p.language +
              " without commentary or markdown." +
              (file ? "" : "\n" + snippet),
          },
        ],
      });
      if (!response.reply.trim()) throw new Error();
      setDraft(response.reply.trim());
      setMessage("Check this draft before adding it.");
    } catch {
      setMessage(
        file
          ? "Could not read the slide. Try an image-capable AI provider."
          : "Could not rewrite this selection. Try again.",
      );
    } finally {
      setWorking(false);
    }
  };
  const resize = (n: number) => {
    setSize(n);
    try {
      localStorage.setItem("sp_notes_size", String(n));
    } catch {}
  };
  const sources = topics.some((t) => t.sources.length);
  return (
    <div className="lr" style={{ "--lr-size": size + "px" } as React.CSSProperties}>
      {topic?.position && complete ? (
        <style>
          {".lr .sp-notes-editor > .sp-note-section:nth-child(" +
            topic.position +
            "){border-left:3px solid var(--lr-green);padding-left:12px;background:linear-gradient(90deg,var(--lr-tint),transparent)}"}
        </style>
      ) : null}
      {!p.writing && (
        <>
          <nav aria-label="Study modes" className="lr-nav">
            {views.map((v) => (
              <button
                type="button"
                key={v}
                aria-pressed={v === p.view}
                title={v === "Exam" ? "Exam-focused notes" : v === "One-liners" ? "Last-minute revision" : v}
                onClick={() => {
                  p.changeView(v);
                  setPanel(null);
                }}
              >
                {v}
              </button>
            ))}
          </nav>
          <div className="lr-row lr-tools">
            <button
              title="Search notes and jump to a topic"
              aria-expanded={panel === "topics"}
              onClick={() => setPanel(panel === "topics" ? null : "topics")}
            >
              <Search size={14} /> Topics
              {verifyCount > 0 && <span className="lr-count">{verifyCount} to check</span>}
            </button>
            {complete && (
              <button aria-pressed={p.follow} onClick={p.toggleFollow}>
                Follow {p.follow ? "on" : "off"}
              </button>
            )}
            <button
              className="lr-right"
              aria-label="Reading and export options"
              title="Reading and export options"
              onClick={() => setPanel(panel === "settings" ? null : "settings")}
            >
              <ListFilter size={15} />
            </button>
            <button
              className="lr-primary"
              onMouseDown={(e) => e.preventDefault()}
              onClick={capture}
              aria-expanded={panel === "capture"}
            >
              <PenLine size={13} />
              {draft ? "Draft" : "Add note"}
            </button>
          </div>
          {panel && (
            <div
              className="lr-panel"
              onKeyDown={(e) => {
                if (e.key === "Escape") setPanel(null);
              }}
            >
              <div className="lr-between">
                <strong>
                  {panel === "topics" ? "Find in notes" : panel === "capture" ? "My notes" : "Reading & export"}
                </strong>
                <button onClick={() => setPanel(null)} aria-label="Close panel">
                  <X size={14} />
                </button>
              </div>
              {panel === "topics" && (
                <>
                  <input
                    autoFocus
                    type="search"
                    placeholder="Topic or keyword…"
                    value={query}
                    aria-label="Find in notes"
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  <div className="lr-row">
                    {verifyCount > 0 && <button onClick={() => setQuery("[verify]")}>Needs review</button>}
                    <button
                      onClick={() => {
                        setCollapsed(!collapsed);
                        p.changeView("Complete");
                        setPanel(null);
                      }}
                    >
                      {collapsed ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
                      {collapsed ? "Expand topics" : "Headings only"}
                    </button>
                  </div>
                  {topics
                    .filter((t) => t.text.toLowerCase().includes(query.trim().toLowerCase()))
                    .map((t) => (
                      <div className="lr-index" key={t.position}>
                        <button aria-current={topic?.position === t.position} onClick={() => choose(t)}>
                          {t.sec !== null && <span>{noteClock(t.sec)}</span>} {t.title}
                        </button>
                        {t.sources.map((url) => (
                          <a key={url} href={url} target="_blank" rel="noopener noreferrer">
                            {new URL(url).hostname} ↗
                          </a>
                        ))}
                      </div>
                    ))}
                  {!topics.some((t) => t.text.toLowerCase().includes(query.trim().toLowerCase())) && (
                    <p className="lr-sub">No matching topics.</p>
                  )}
                  {sources && (
                    <p className="lr-sub">
                      Links are search results consulted for that transcript segment. Check individual claims
                      before memorising them.
                    </p>
                  )}
                </>
              )}
              {panel === "capture" && (
                <>
                  <textarea
                    autoFocus
                    value={draft}
                    disabled={working}
                    aria-label="Personal note"
                    placeholder="Memory trick, doubt or correction…"
                    onChange={(e) => {
                      setDraft(e.target.value);
                      setMessage("");
                      if (!e.target.value) setStamp(null);
                      else if (stamp === null) setStamp(p.now());
                    }}
                  />
                  <div className="lr-between">
                    <small>Kept when AI notes regenerate</small>
                    <button
                      className="lr-primary"
                      disabled={!draft.trim() || working}
                      onClick={() => {
                        p.add(draft.trim(), stamp ?? p.now());
                        setDraft("");
                        setStamp(null);
                        setPanel(null);
                        setMessage("");
                        p.changeView("Complete");
                      }}
                    >
                      Add at {noteClock(stamp ?? p.sec)}
                    </button>
                  </div>
                  {p.paid && !draft && (
                    <>
                      <div className="lr-row">
                        <input
                          ref={upload}
                          type="file"
                          hidden
                          accept="image/jpeg,image/png,image/webp"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = "";
                            if (file) void assist(file);
                          }}
                        />
                        <button disabled={working} onClick={() => upload.current?.click()}>
                          <ImagePlus size={14} />
                          Read slide
                        </button>
                        {snippet && (
                          <button disabled={working} onClick={() => void assist()}>
                            <Sparkles size={14} />
                            Rewrite selection
                          </button>
                        )}
                      </div>
                      <small>
                        {!snippet && "Select text in Complete before opening Add note to rewrite it. "}Only the
                        chosen image or selection goes to your AI provider.
                      </small>
                    </>
                  )}
                  <div role="status">{working ? "Preparing your draft…" : message}</div>
                </>
              )}
              {panel === "settings" && (
                <>
                  <div className="lr-row">
                    <button disabled={size <= 13} onClick={() => resize(size - 1)}>
                      A−
                    </button>
                    {size}px
                    <button disabled={size >= 21} onClick={() => resize(size + 1)}>
                      A+
                    </button>
                  </div>
                  <div className="lr-row">
                    <button onClick={() => exportNotes(p.html, p.videoTitle, false)}>Markdown</button>
                    <button onClick={() => exportNotes(p.html, p.videoTitle, true)}>Print / PDF</button>
                  </div>
                  <button onClick={() => reminders(p.videoTitle)}>Download revision calendar</button>
                  <small>Import the calendar to review in 1, 3, 7 and 15 days.</small>
                </>
              )}
            </div>
          )}
        </>
      )}
      <div
        className={"lr-full" + (collapsed ? " lr-outline" : "")}
        hidden={!complete && !p.writing}
        onClick={(e) => {
          if (collapsed && (e.target as Element).closest(".sp-note-section")) setCollapsed(false);
        }}
      >
        {p.children}
      </div>
      {!complete && !p.writing && (
        <div className="lr-scroll" key={p.view}>
          {p.view === "PYQs" ? (
            <RelatedQuestions
              paid={p.paid}
              title={p.videoTitle}
              topic={topic?.title || p.activeChapter || firstTopic?.title || ""}
            />
          ) : (
            <Revision topics={topics} view={p.view} seek={p.seek} />
          )}
        </div>
      )}
    </div>
  );
}
