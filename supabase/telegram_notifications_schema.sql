-- Telegram Bot, In-App/Browser Notifications, Live Mock Reminders
-- Idempotent; safe to run in the Supabase SQL Editor.

CREATE TABLE IF NOT EXISTS public.telegram_links (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  chat_id text NOT NULL UNIQUE,
  username text NOT NULL DEFAULT '',
  first_name text NOT NULL DEFAULT '',
  is_admin boolean NOT NULL DEFAULT false,
  morning_digest boolean NOT NULL DEFAULT true,
  overdue_alerts boolean NOT NULL DEFAULT true,
  payment_alerts boolean NOT NULL DEFAULT true,
  mock_reminders boolean NOT NULL DEFAULT true,
  digest_hour_ist smallint NOT NULL DEFAULT 7 CHECK (digest_hour_ist BETWEEN 0 AND 23),
  last_digest_date date,
  last_overdue_date date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.telegram_link_codes (
  code text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tg_link_codes_user ON public.telegram_link_codes(user_id);

CREATE TABLE IF NOT EXISTS public.live_mock_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  quiz_id text NOT NULL,
  title text NOT NULL DEFAULT 'Mock Test',
  test_url text NOT NULL DEFAULT '/exams',
  starts_at timestamptz NOT NULL,
  notified boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT live_mock_reminders_unique UNIQUE (user_id, quiz_id, starts_at)
);

CREATE INDEX IF NOT EXISTS idx_mock_reminders_due ON public.live_mock_reminders(notified, starts_at);

CREATE TABLE IF NOT EXISTS public.user_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'info',
  title text NOT NULL,
  body text NOT NULL,
  href text NOT NULL DEFAULT '/',
  read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_notifications_user_created
  ON public.user_notifications(user_id, created_at DESC);

ALTER TABLE public.telegram_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telegram_link_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_mock_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_notifications ENABLE ROW LEVEL SECURITY;

-- Service role (FastAPI backend) manages all writes & webhook lookups.
DROP POLICY IF EXISTS tg_links_owner_read ON public.telegram_links;
CREATE POLICY tg_links_owner_read ON public.telegram_links
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS mock_reminders_owner_all ON public.live_mock_reminders;
CREATE POLICY mock_reminders_owner_all ON public.live_mock_reminders
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS user_notifications_owner_read ON public.user_notifications;
CREATE POLICY user_notifications_owner_read ON public.user_notifications
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS user_notifications_owner_update ON public.user_notifications;
CREATE POLICY user_notifications_owner_update ON public.user_notifications
  FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
