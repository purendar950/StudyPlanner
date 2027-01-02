import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight, CirclePlay, LibraryBig, ListVideo, NotebookPen, Sparkles, Trash2, X } from "lucide-react";
import type { CourseEnrollment } from "@/lib/courses-client";

function CourseDialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);

  return (
    <dialog ref={ref} className="cs-dialog" aria-labelledby="cs-dialog-title" onClose={close}
      onClick={(e) => { if (e.target === e.currentTarget) ref.current?.close(); }}>
      <div>
        <div className="cs-caption">
          <h2 id="cs-dialog-title">{title}</h2>
          <button className="cs-icon" type="button" aria-label="Close" onClick={() => ref.current?.close()}><X size={18} /></button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

function SampleLesson({ close }: { close: () => void }) {
  const [answer, setAnswer] = useState<number>();
  return (
    <CourseDialog title="Sample course" close={close}>
      <div className="cs-cover">
        <img src="/courses/quant.svg" alt="" />
        <span className="cs-subject"><small>SSC CGL</small><strong>Quantitative Aptitude</strong></span>
      </div>
      <h3>Successive discounts</h3>
      <p><NotebookPen size={15} /> 02:15 · Lecture note</p>
      <p>A 20% discount on ₹1,000 brings the price to ₹800. A second discount of 10% saves ₹80 more. You pay ₹720.</p>
      <h3>What is the total discount?</h3>
      <div className="cs-answers">
        {[25, 28, 30].map((value) => (
          <button key={value} type="button" className="cs-btn" aria-pressed={answer === value} onClick={() => setAnswer(value)}>{value}%</button>
        ))}
      </div>
      {answer && <p role="status">{answer === 28 ? "Correct! ₹280 saved on ₹1,000 is 28%." : "Try again. Divide the saving of ₹280 by ₹1,000."}</p>}
      <small>This example won’t be added to your library or Planner.</small>
    </CourseDialog>
  );
}

export function EmptyLibrary() {
  const [preview, setPreview] = useState(false);
  return (
    <div className="cs-empty">
      <div className="cs-blank">
        <span className="cs-empty-icon"><LibraryBig size={32} /></span>
        <h3>No courses yet</h3>
        <p>Your courses and watch progress will appear here.</p>
        <button type="button" className="cs-text-btn" onClick={() => setPreview(true)}>
          <CirclePlay size={17} /> Preview a sample course <ArrowRight size={15} />
        </button>
      </div>
      <div className="cs-benefits">
        <div><ListVideo /><span>Auto chapters<small>Jump to any part of a lecture.</small></span></div>
        <div><NotebookPen /><span>Timestamped notes<small>Save a note at the right moment.</small></span></div>
        <div><Sparkles /><span>AI tutor &amp; quizzes<small>Ask a question or take a quick quiz.</small></span></div>
      </div>
      {preview && <SampleLesson close={() => setPreview(false)} />}
    </div>
  );
}

interface ManageProps {
  course: CourseEnrollment;
  close: () => void;
  remove: (id: string) => Promise<void>;
}

export function ManageCourse({ course, close, remove }: ManageProps) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function handleRemove() {
    if (!confirm) return setConfirm(true);
    setBusy(true);
    setError(false);
    try {
      await remove(course.id);
      close();
    } catch {
      setBusy(false);
      setError(true);
    }
  }
  return (
    <CourseDialog title={confirm ? "Remove course?" : "Course details"} close={close}>
      <h3>{course.title}</h3>
      {confirm ? (
        <p>This will remove the course from your library. This action can’t be undone.</p>
      ) : (
        <>
          {course.channel_title && <p>{course.channel_title}</p>}
          <p>{course.completedVideos ?? 0} of {course.totalVideos ?? 0} lectures completed</p>
          {course.target_date && <p>Target date · {course.target_date}</p>}
        </>
      )}
      {error && <p role="alert" className="cs-error">Could not remove this course. Please try again.</p>}
      <div className="cs-answers">
        <button type="button" className="cs-btn" onClick={close}>{confirm ? "Cancel" : "Close"}</button>
        <button type="button" className="cs-btn cs-danger" onClick={handleRemove} disabled={busy}>
          <Trash2 size={16} /> {busy ? "Removing…" : confirm ? "Confirm removal" : "Remove course"}
        </button>
      </div>
    </CourseDialog>
  );
}
