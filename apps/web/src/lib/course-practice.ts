import {
  courseNoteCacheKey, formatHms, getCourseNote, notifyCourseNoteUpdated, parseStoredCourseNote,
  pickLoadedCourseNote, saveCourseNote, type CourseQuizQuestion, type CoursePyqItem,
} from "./courses-client";
import { backupNote } from "./course-note-versions";
import { getNotesJob } from "./notes-job";

export type PracticeQuestion = CourseQuizQuestion & {
  userAnswer?: number;
  examTitle?: string;
};
export type TutorQuestion = {
  videoId: string;
  chapter: string;
  question: PracticeQuestion;
};

export function fromPyq(item: CoursePyqItem): PracticeQuestion | null {
  const answerIndex = Number(item.answer) - 1;
  const valid = item.options.map((text, index) => ({ text, index })).filter(o => o.text?.trim());
  const correctAnswer = valid.findIndex(o => o.index === answerIndex);
  if (!item.question || valid.length < 2 || correctAnswer < 0) return null;
  return {
    question: item.question, options: valid.map(o => o.text), correctAnswer,
    explanation: item.solution, examTitle: item.examTitle,
  };
}

export function escapeText(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function timeTag(seconds?: number) {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return "";
  const stamp = "[" + formatHms(seconds) + "]";
  return '<strong class="sp-note-ts" data-timestamp="' + stamp + '">' + stamp + "</strong> ";
}

const pendingNotes = new Set<string>();

/** Shared by Tutor and Quiz. A failed read must never turn into an empty note PUT. */
export async function appendPracticeNote(enrollmentId: string, videoId: string, fragment: string) {
  const key = courseNoteCacheKey(enrollmentId, videoId);
  const job = getNotesJob();
  if (pendingNotes.has(key) || (job?.videoId === videoId && job.enrollmentId === enrollmentId &&
      (job.status === "running" || job.status === "stopping"))) {
    throw new Error("Notes are being updated. Try again when they finish.");
  }
  pendingNotes.add(key);
  try {
    const before = localStorage.getItem(key);
    const local = parseStoredCourseNote(before);
    let html = local.html;
    if (!local.localOnly) {
      const remote = await getCourseNote(enrollmentId, videoId);
      if (typeof remote.contentHtml !== "string") throw new Error("Unable to load your notes. Please retry.");
      if (localStorage.getItem(key) !== before) throw new Error("Notes changed. Please retry.");
      html = pickLoadedCourseNote(local, remote.contentHtml, remote.updatedAt).html;
    }
    if (html.includes(fragment)) return;
    backupNote(enrollmentId, videoId, { ...local, html });
    const next = html + fragment;
    if (local.localOnly) {
      notifyCourseNoteUpdated(enrollmentId, videoId, next, {localOnly:true});
      if (parseStoredCourseNote(localStorage.getItem(key)).html !== next) {
        throw new Error("Could not save on this device. Check available storage.");
      }
    } else {
      const saved = await saveCourseNote(enrollmentId, videoId, next);
      if (localStorage.getItem(key) === before) {
        notifyCourseNoteUpdated(enrollmentId, videoId, saved.contentHtml, {ts: Date.parse(saved.updatedAt)});
      }
    }
  } finally {
    pendingNotes.delete(key);
  }
}
