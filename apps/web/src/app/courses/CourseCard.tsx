import Link from "next/link";
import { useState } from "react";
import { CircleCheck, Clock, Ellipsis, ListVideo, Play, RotateCcw } from "lucide-react";
import { formatShortDur, readCoursePosition, type CourseEnrollment } from "@/lib/courses-client";
import { scoreTargetExamMatch } from "@/lib/exam-personalization";

export function courseState(course: CourseEnrollment) {
  const total = course.totalVideos ?? 0;
  const done = course.completedVideos ?? 0;
  if (total > 0 && done >= total) return "Completed";

  // Import seeds last_video_id even before a student starts watching.
  const video = course.resumeVideoId || course.last_video_id;
  const saved = video && readCoursePosition(course.id, video);
  return done > 0 || (course.last_position_sec ?? 0) > 0 || (saved && saved.sec > 0)
    ? "In progress" : "New";
}

function subjectCover(title: string) {
  if (/\b(reasoning|logical ability)\b|रीजनिंग|तर्कशक्ति/i.test(title)) return { art: "reasoning", label: "Logical Reasoning" };
  if (/\b(english|grammar|vocabulary)\b|अंग्रेज़?ी/i.test(title)) {
    return { art: "english", label: /grammar/i.test(title) ? "English Grammar" : "English" };
  }
  if (/\b(maths?|mathematics|arithmetic|quant|quantitative aptitude|algebra|geometry|trigonometry)\b|गणित/i.test(title)) {
    return { art: "quant", label: "Quantitative Aptitude" };
  }
  return null;
}

interface Props {
  course: CourseEnrollment;
  state: ReturnType<typeof courseState>;
  targetExam: string;
  onManage: () => void;
}

export function CourseCard({ course, state, targetExam, onManage }: Props) {
  const [brokenImage, setBrokenImage] = useState("");
  const completed = state === "Completed";
  const action = completed ? "Review" : state === "New" ? "Start" : "Resume";
  const video = course.resumeVideoId;
  const href = `/courses/${encodeURIComponent(course.id)}` + (video ? `?video=${encodeURIComponent(video)}` : "");
  const total = course.totalVideos ?? 0;
  const done = course.completedVideos ?? 0;
  // A nearly finished long playlist can round to 100% before its final lecture.
  const percent = completed ? 100 : Math.min(99, Math.max(0, course.progressPct ?? (total ? Math.round(done / total * 100) : 0)));
  const duration = formatShortDur(course.totalDurationSec || 0);
  const matches = targetExam && scoreTargetExamMatch(`${course.title} ${course.channel_title || ""}`, targetExam) >= 5;
  const cover = subjectCover(course.title);
  const thumbnail = course.thumbnail_url && course.thumbnail_url !== brokenImage ? course.thumbnail_url : null;

  return (
    <article className="cs-card">
      <Link href={href} prefetch={false} className="cs-cover" tabIndex={-1} aria-hidden="true">
        {cover ? (
          <>
            <img src={`/courses/${cover.art}.svg`} alt="" loading="lazy" />
            <span className="cs-subject">
              <small>{matches ? targetExam : total === 1 ? "Video" : "Playlist"}</small>
              <strong>{cover.label}</strong>
            </span>
          </>
        ) : thumbnail ? (
          <img src={thumbnail} onError={() => setBrokenImage(thumbnail)} alt="" loading="lazy" />
        ) : (
          <img className="cs-fallback" src="/courses/studio.svg" alt="" loading="lazy" />
        )}
        {duration && <span className="cs-duration"><Clock size={12} />{duration}</span>}
        <span className="cs-play"><Play size={20} fill="currentColor" /></span>
      </Link>
      <div className="cs-card-body">
        <div className="cs-caption">
          <h3><Link href={href} prefetch={false} title={course.title}>{course.title}</Link></h3>
          <button type="button" className="cs-icon" aria-label={`Manage ${course.title}`} onClick={onManage}>
            <Ellipsis size={20} />
          </button>
        </div>
        {course.channel_title && <p className="cs-channel">{course.channel_title}</p>}
        {matches && !cover && <span className="cs-match">Matches {targetExam}</span>}
        <div className="cs-progress">
          <span>{done} of {total} {total === 1 ? "lecture" : "lectures"}</span><b>{percent}%</b>
        </div>
        <div className="cs-track" role="progressbar" aria-label={course.title} aria-valuenow={percent}>
          <span style={{ width: `${percent}%` }} />
        </div>
        <div className="cs-foot">
          {completed ? <><CircleCheck size={16} /> Completed</> : (
            <><ListVideo size={17} /> {course.resumeLecture ? `Lecture ${course.resumeLecture}` : state}</>
          )}
          <Link href={href} prefetch={false} className="cs-btn cs-resume" aria-label={`${action} ${course.title}`}>
            {completed ? <RotateCcw size={14} /> : <Play size={14} fill="currentColor" />} {action}
          </Link>
        </div>
      </div>
    </article>
  );
}
