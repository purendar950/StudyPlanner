-- Runtime-imported mocks & custom admin quizzes (merged dynamically over static catalog bundles)
-- Idempotent; safe to run in Supabase SQL Editor.

CREATE TABLE IF NOT EXISTS public.catalog_runtime_items (
  id text PRIMARY KEY,
  board text NOT NULL DEFAULT 'ssc',
  exam text NOT NULL DEFAULT '',
  src_file text NOT NULL DEFAULT '',
  list_key text NOT NULL DEFAULT 'full_mocks',
  kind text NOT NULL DEFAULT 'full',
  quiz_type text NOT NULL DEFAULT 'free',
  pkg text NOT NULL DEFAULT 'ssc',
  entry jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_catalog_runtime_board_exam
  ON public.catalog_runtime_items(board, exam);

ALTER TABLE public.catalog_runtime_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read runtime catalog items" ON public.catalog_runtime_items;
CREATE POLICY "Public read runtime catalog items"
  ON public.catalog_runtime_items
  FOR SELECT
  USING (true);
