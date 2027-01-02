"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { CalendarDays, Folders } from "lucide-react";
import { PageSkeleton } from "@/components/PageSkeleton";
import { deleteCourse, listCourses, readCachedCourses, writeCachedCourses, type CourseEnrollment } from "@/lib/courses-client";
import { scoreTargetExamMatch } from "@/lib/exam-personalization";
import { getLocalProfile } from "@/lib/supabase";
import { CourseImport } from "./CourseImport";
import { CourseCard, courseState } from "./CourseCard";
import { EmptyLibrary, ManageCourse } from "./CourseDialogs";
import "./course-studio.css";

const filters = ["All", "In progress", "Completed"] as const;

export default function CoursesPage() {
  const [courses, setCourses] = useState<CourseEnrollment[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [targetExam, setTargetExam] = useState("");
  const [filter, setFilter] = useState<typeof filters[number]>("All");
  const [selected, setSelected] = useState<string>();
  const owner = useRef("");
  const request = useRef(0);

  const load = useCallback(async () => {
    const current = ++request.current;
    const userId = getLocalProfile()?.id || "";
    owner.current = userId;
    const cached = userId ? readCachedCourses(userId) : [];
    setCourses(cached);
    setLoading(!cached.length);
    setLoadFailed(false);
    try {
      const rows = await listCourses();
      if (current !== request.current) return;
      const list = Array.isArray(rows) ? rows : [];
      setCourses(list);
      if (userId) writeCachedCourses(userId, list);
    } catch {
      if (current === request.current) setLoadFailed(Boolean(userId));
    } finally {
      if (current === request.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    function updateProfile() {
      const profile = getLocalProfile();
      setTargetExam(profile?.target_exam || "");
      if ((profile?.id || "") !== owner.current) {
        setFilter("All");
        setSelected(undefined);
        void load();
      }
    }
    setTargetExam(getLocalProfile()?.target_exam || "");
    void load();
    window.addEventListener("spProfileUpdated", updateProfile);
    return () => {
      request.current++;
      window.removeEventListener("spProfileUpdated", updateProfile);
    };
  }, [load]);

  const library = useMemo(() => {
    const rows = courses.map((course) => ({ course, state: courseState(course) } as const));
    if (targetExam) {
      const rank = (course: CourseEnrollment) =>
        scoreTargetExamMatch(`${course.title} ${course.channel_title || ""}`, targetExam);
      rows.sort((a, b) => rank(b.course) - rank(a.course));
    }
    return rows;
  }, [courses, targetExam]);
  const visible = library.filter(({ state }) => filter === "All" || state === filter);
  const managed = courses.find((c) => c.id === selected);

  async function remove(id: string) {
    const userId = owner.current;
    await deleteCourse(id);
    if (owner.current !== userId) return;
    // A pending background refresh must not bring a deleted course back.
    request.current++;
    setCourses((rows) => rows.filter((course) => course.id !== id));
    if (userId) writeCachedCourses(userId, readCachedCourses(userId).filter((course) => course.id !== id));
    setFilter("All");
  }

  return (
    <div className="cs-studio">
      <div className="cs-header">
        <h1>
          <svg width="34" height="26" viewBox="0 0 34 26" aria-hidden="true">
            <rect y="1" width="34" height="24" rx="7" fill="#ff3345" />
            <path fill="white" d="M14 7.4L23.2 13 14 18.6Z" />
          </svg>
          YouTube Courses
        </h1>
        <Link className="cs-btn cs-plan" href="/planner" title="Open Planner" aria-label="Open Planner">
          <CalendarDays size={17} /><span>Open Planner</span>
        </Link>
      </div>

      <CourseImport onRefresh={load} />

      {loadFailed && (
        <div className="cs-alert" role="alert">
          <span>{courses.length ? "Could not refresh your courses. This list may be out of date." : "Could not load your courses."}</span>
          <button type="button" className="cs-btn" onClick={load}>Try again</button>
        </div>
      )}

      {loading ? <PageSkeleton inline title="your courses" /> : !(loadFailed && !courses.length) && (
        <section aria-labelledby="cs-library">
          <div className="cs-library-head">
            <h2 id="cs-library">My courses {courses.length > 0 && <span>{courses.length}</span>}</h2>
            {courses.length > 0 && (
              <div className="cs-filters" role="group" aria-label="Filter courses">
                {filters.map((name) => (
                  <button type="button" key={name} aria-pressed={filter === name} onClick={() => setFilter(name)}>
                    {name}
                  </button>
                ))}
              </div>
            )}
          </div>
          {!courses.length ? <EmptyLibrary /> : !visible.length ? (
            <div className="cs-blank">
              <Folders size={30} />
              <h3>{filter === "In progress" ? "No courses in progress" : "No completed courses yet"}</h3>
              <button type="button" className="cs-btn" onClick={() => setFilter("All")}>Show all courses</button>
            </div>
          ) : (
            <div className="cs-grid">
              {visible.map(({ course, state }) => (
                <CourseCard key={course.id} course={course} state={state}
                  targetExam={targetExam} onManage={() => setSelected(course.id)} />
              ))}
            </div>
          )}
        </section>
      )}
      {managed && <ManageCourse course={managed} close={() => setSelected(undefined)} remove={remove} />}
    </div>
  );
}
