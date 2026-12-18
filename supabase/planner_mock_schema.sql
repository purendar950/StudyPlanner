-- Mock Auto-Scheduler — planner extensions (idempotent; apply manually in Supabase)
-- Extends the planner design: planner_plans/planner_items are created by planner_schema.sql.

ALTER TABLE public.planner_plans
  ADD COLUMN IF NOT EXISTS mock_mix jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.planner_items
  ADD COLUMN IF NOT EXISTS mock_kind text NOT NULL DEFAULT 'test',
  ADD COLUMN IF NOT EXISTS catalog_path text NOT NULL DEFAULT '';

-- test_url already exists in the planner design; add only if absent.
ALTER TABLE public.planner_items
  ADD COLUMN IF NOT EXISTS test_url text NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS planner_items_mock_kind_idx ON public.planner_items (user_id, mock_kind);
