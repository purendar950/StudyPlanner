-- StudyPlanner Database Security & Concurrency Hardening
-- Safe to run multiple times (idempotent) in the Supabase SQL Editor.

-- 1. Enable Row Level Security on all tables previously missing RLS (#2)
-- FastAPI uses the service_role key (bypasses RLS); browser anon key may only read profiles.
alter table public.payments enable row level security;
alter table public.question_stats enable row level security;
alter table public.packages enable row level security;
alter table public.package_items enable row level security;
alter table public.package_plans enable row level security;

-- 2. Durable UPI Order & UTR Concurrency Hardening on public.payments (#3)
alter table public.payments
  add column if not exists utr text,
  add column if not exists coupon_code text not null default '',
  add column if not exists proof_key text not null default '',
  add column if not exists payer_note text not null default '',
  add column if not exists admin_note text not null default '',
  add column if not exists verified_by text not null default '',
  add column if not exists verified_at timestamptz,
  add column if not exists metadata jsonb not null default '{}'::jsonb;

create unique index if not exists idx_payments_active_utr
  on public.payments (upper(utr))
  where utr is not null and status in ('pending_verification', 'completed');

create index if not exists idx_payments_status_created
  on public.payments (status, created_at desc);

-- 3. Practice Answer-Check Lock & Ranked Attempt Tracking (#4)
alter table public.attempts
  add column if not exists is_ranked boolean not null default true;

create index if not exists idx_attempts_first_ranked
  on public.attempts (quiz_id, status, at_no, score desc, time_taken asc)
  where status = 'completed' and at_no = 1 and is_ranked = true;

create index if not exists idx_attempts_session_id
  on public.attempts (user_id, quiz_id, ((resume_state ->> 'sessionId')))
  where status = 'completed';

create table if not exists public.quiz_practice_locks (
  user_id uuid not null references public.profiles(id) on delete cascade,
  quiz_id text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, quiz_id)
);

alter table public.quiz_practice_locks enable row level security;

-- 5. Catalog read access for signed-in browsers
-- package/pass coverage is resolved client-side via
-- profiles -> user_passes -> packages -> package_items. With RLS enabled and
-- no SELECT policy those joins return null, so paid users see mocks as locked.
drop policy if exists "Read packages" on public.packages;
create policy "Read packages" on public.packages
  for select to authenticated using (true);

drop policy if exists "Read package items" on public.package_items;
create policy "Read package items" on public.package_items
  for select to authenticated using (true);


-- 4. Atomic question_stats Counter Increment RPC (#10)
create or replace function public.increment_question_stats(p_rows jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r jsonb;
begin
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    insert into public.question_stats (
      quiz_id,
      local_id,
      correct_count,
      wrong_count,
      skip_count,
      opt1_count,
      opt2_count,
      opt3_count,
      opt4_count,
      total_time_sec,
      timed_count
    ) values (
      r ->> 'quiz_id',
      r ->> 'local_id',
      coalesce((r ->> 'correct_count')::int, 0),
      coalesce((r ->> 'wrong_count')::int, 0),
      coalesce((r ->> 'skip_count')::int, 0),
      coalesce((r ->> 'opt1_count')::int, 0),
      coalesce((r ->> 'opt2_count')::int, 0),
      coalesce((r ->> 'opt3_count')::int, 0),
      coalesce((r ->> 'opt4_count')::int, 0),
      coalesce((r ->> 'total_time_sec')::bigint, 0),
      coalesce((r ->> 'timed_count')::int, 0)
    )
    on conflict (quiz_id, local_id) do update set
      correct_count  = public.question_stats.correct_count  + excluded.correct_count,
      wrong_count    = public.question_stats.wrong_count    + excluded.wrong_count,
      skip_count     = public.question_stats.skip_count     + excluded.skip_count,
      opt1_count     = public.question_stats.opt1_count     + excluded.opt1_count,
      opt2_count     = public.question_stats.opt2_count     + excluded.opt2_count,
      opt3_count     = public.question_stats.opt3_count     + excluded.opt3_count,
      opt4_count     = public.question_stats.opt4_count     + excluded.opt4_count,
      total_time_sec = public.question_stats.total_time_sec + excluded.total_time_sec,
      timed_count    = public.question_stats.timed_count    + excluded.timed_count;
  end loop;
end;
$$;

revoke execute on function public.increment_question_stats(jsonb) from anon, authenticated, public;
grant execute on function public.increment_question_stats(jsonb) to service_role;

-- 5. check_availability must not be callable by signed-in browsers: any
-- authenticated user could enumerate registered emails/mobiles through it.
-- The frontend does not call this RPC directly; service_role (backend) only.
revoke execute on function public.check_availability(text, text, text) from anon, authenticated, public;
