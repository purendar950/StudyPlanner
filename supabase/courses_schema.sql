-- YouTube Course Workspace — SyncStudy-style courses, subchapters, notes, progress
-- Idempotent; safe to run in the Supabase SQL Editor.

CREATE TABLE IF NOT EXISTS public.course_enrollments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  playlist_id text NOT NULL,
  title text NOT NULL DEFAULT 'Untitled Course',
  channel_title text NOT NULL DEFAULT '',
  thumbnail_url text NOT NULL DEFAULT '',
  target_date date,
  videos_per_day int NOT NULL DEFAULT 1 CHECK (videos_per_day BETWEEN 1 AND 20),
  last_video_id text NOT NULL DEFAULT '',
  last_position_sec int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT course_enrollments_user_playlist_unique UNIQUE (user_id, playlist_id)
);

CREATE TABLE IF NOT EXISTS public.course_videos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enrollment_id uuid NOT NULL REFERENCES public.course_enrollments(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  youtube_video_id text NOT NULL,
  title text NOT NULL DEFAULT 'Lecture',
  duration_sec int NOT NULL DEFAULT 0,
  thumbnail_url text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  chapters_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  position int NOT NULL DEFAULT 0,
  completed boolean NOT NULL DEFAULT false,
  completed_at timestamptz,
  watched_sec int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT course_videos_enrollment_vid_unique UNIQUE (enrollment_id, youtube_video_id)
);

CREATE TABLE IF NOT EXISTS public.course_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  enrollment_id uuid NOT NULL REFERENCES public.course_enrollments(id) ON DELETE CASCADE,
  video_id text NOT NULL,
  content_html text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT course_notes_user_enroll_vid_unique UNIQUE (user_id, enrollment_id, video_id)
);

CREATE INDEX IF NOT EXISTS course_enrollments_user_idx ON public.course_enrollments (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS course_videos_enrollment_pos_idx ON public.course_videos (enrollment_id, position ASC);
CREATE INDEX IF NOT EXISTS course_notes_lookup_idx ON public.course_notes (user_id, enrollment_id, video_id);

ALTER TABLE public.course_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_videos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_notes ENABLE ROW LEVEL SECURITY;
