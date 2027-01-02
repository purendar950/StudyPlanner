import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays, ChevronDown, Clock, Link2, Plus } from "lucide-react";
import { getLocalProfile } from "@/lib/supabase";
import { importCourse } from "@/lib/courses-client";

export function CourseImport({ onRefresh }: { onRefresh: () => Promise<void> }) {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const [perDay, setPerDay] = useState(1);
  const [syncPlanner, setSyncPlanner] = useState(true);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (importing) return;
    if (!url.trim()) {
      setError("Paste a YouTube video or playlist link to create a course.");
      e.currentTarget.querySelector("input")?.focus();
      return;
    }
    if (!getLocalProfile()) {
      window.dispatchEvent(new Event("spOpenAuth"));
      return;
    }
    setImporting(true);
    setError("");
    try {
      const res = await importCourse({
        url: url.trim(),
        targetDate: targetDate || undefined,
        videosPerDay: perDay,
        scheduleInPlanner: syncPlanner,
      });
      if (res?.enrollment?.id) {
        router.push(`/courses/${encodeURIComponent(res.enrollment.id)}`);
      } else {
        await onRefresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not import this course. Please try again.");
    } finally {
      setImporting(false);
    }
  }

  return (
    <form className="cs-import" onSubmit={submit} aria-busy={importing}>
      <div className="cs-fields">
        <h2>Add a new course</h2>
        <p>Turn a public YouTube video or playlist into a study plan.</p>
        <div className="cs-compose">
          <label className="cs-link">
            <Link2 size={18} />
            <input
              inputMode="url" aria-label="YouTube link" autoComplete="off" maxLength={500}
              value={url} onChange={(e) => { setUrl(e.target.value); setError(""); }}
              placeholder="Paste a YouTube link here" disabled={importing}
              aria-describedby={error ? "course-import-error" : undefined}
            />
          </label>
          <button type="submit" className="cs-btn cs-primary" disabled={importing}>
            <Plus size={19} /> {importing ? "Importing…" : "Create course"}
          </button>
        </div>
        <div className="cs-options">
          <label className="cs-auto">
            <input type="checkbox" role="switch" aria-label="Auto-schedule in Planner"
              checked={syncPlanner} onChange={(e) => setSyncPlanner(e.target.checked)} />
            <span aria-hidden="true" />Auto-schedule in Planner
          </label>
          <label className="cs-pace">
            <Clock size={15} />
            {perDay} lecture{perDay === 1 ? "" : "s"}/day
            <ChevronDown size={14} />
            <select aria-label="Lectures per day" value={perDay} onChange={(e) => setPerDay(Number(e.target.value))}>
              {Array.from({ length: 20 }, (_, i) => (
                <option key={i} value={i + 1}>{i + 1} lecture{i === 0 ? "" : "s"}/day</option>
              ))}
            </select>
          </label>
          <label className="cs-date">
            <CalendarDays size={15} />
            {targetDate ? new Date(targetDate + "T12:00:00").toLocaleDateString("en-GB", {
              day: "numeric", month: "short", year: "numeric",
            }) : "Target date"}
            <input type="date" aria-label="Target date" value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
              onClick={(e) => e.currentTarget.showPicker?.()} />
          </label>
          {targetDate && (
            <button className="cs-text-btn" type="button" onClick={() => setTargetDate("")}>Clear date</button>
          )}
        </div>
        {error && <p className="cs-error" id="course-import-error" role="alert">{error}</p>}
      </div>
    </form>
  );
}
