-- Mock Auto-Scheduler — planner schema (idempotent; apply manually in Supabase)
-- Creates the base planner tables if the base planner plan has not been applied yet,
-- then adds the mock-specific columns and uniqueness constraint.

CREATE TABLE IF NOT EXISTS public.planner_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT 'My Study Plan',
  exam text,
  board text,
  attempts_key text NOT NULL DEFAULT 'default',
  start_date date NOT NULL DEFAULT CURRENT_DATE,
  target_date date,
  tests_per_day int NOT NULL DEFAULT 1 CHECK (tests_per_day BETWEEN 1 AND 10),
  preferred_run_mode text NOT NULL DEFAULT 'cbt',
  preferred_interface text NOT NULL DEFAULT 'ediquity',
  days_of_week int[] NOT NULL DEFAULT '{0,1,2,3,4,5,6}',
  status text NOT NULL DEFAULT 'active',
  mock_mix jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.planner_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid REFERENCES public.planner_plans(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  quiz_id text NOT NULL,
  section text NOT NULL DEFAULT '',
  title text NOT NULL DEFAULT 'Mock',
  test_url text NOT NULL DEFAULT '',
  scheduled_date date NOT NULL,
  status text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','in_progress','done','skipped')),
  priority text NOT NULL DEFAULT 'medium',
  duration_min int,
  notes text NOT NULL DEFAULT '',
  sort_order int NOT NULL DEFAULT 0,
  source text NOT NULL DEFAULT 'test',
  completion_source text,
  attempt_session_id text,
  attempt_at_no int,
  attempt_score numeric(8,2),
  completed_at timestamptz,
  mock_kind text NOT NULL DEFAULT 'test',
  catalog_path text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT planner_items_unique_mock UNIQUE (plan_id, quiz_id, section, scheduled_date)
);

CREATE INDEX IF NOT EXISTS planner_items_user_date_idx ON public.planner_items (user_id, scheduled_date);
CREATE INDEX IF NOT EXISTS planner_items_mock_kind_idx ON public.planner_items (user_id, mock_kind);

ALTER TABLE public.planner_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.planner_items ENABLE ROW LEVEL SECURITY;
