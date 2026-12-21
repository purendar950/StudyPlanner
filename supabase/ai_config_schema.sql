-- Per-user saved AI providers, Base URLs, multi-key pools & active selection
-- Idempotent; safe to run in Supabase SQL Editor.

CREATE TABLE IF NOT EXISTS public.user_ai_configs (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_ai_configs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own AI config" ON public.user_ai_configs;
CREATE POLICY "Users manage own AI config"
  ON public.user_ai_configs
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
