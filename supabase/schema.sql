-- StudyPlanner Supabase PostgreSQL Schema
-- Run this in Supabase SQL Editor.

create extension if not exists pgcrypto;

-- 1. User Profiles (synced from auth.users metadata)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  username text unique,
  full_name text,
  mobile text unique,
  state text,
  target_exam text,
  onboarding_completed boolean not null default false,
  role text not null default 'user' check (role in ('user', 'admin', 'owner')),
  is_paid boolean not null default false,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.handle_auth_user_sync()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_username text;
  v_full_name text;
  v_mobile text;
  v_state text;
  v_target_exam text;
begin
  v_username := nullif(trim(new.raw_user_meta_data ->> 'username'), '');
  v_full_name := nullif(trim(new.raw_user_meta_data ->> 'full_name'), '');
  v_mobile := nullif(trim(new.raw_user_meta_data ->> 'mobile'), '');
  v_state := nullif(trim(new.raw_user_meta_data ->> 'state'), '');
  v_target_exam := nullif(trim(new.raw_user_meta_data ->> 'target_exam'), '');

  insert into public.profiles (id, email, username, full_name, mobile, state, target_exam)
  values (new.id, new.email, v_username, v_full_name, v_mobile, v_state, v_target_exam)
  on conflict (id) do update set
    email = coalesce(excluded.email, public.profiles.email),
    username = coalesce(excluded.username, public.profiles.username),
    full_name = coalesce(excluded.full_name, public.profiles.full_name),
    mobile = coalesce(excluded.mobile, public.profiles.mobile),
    state = coalesce(excluded.state, public.profiles.state),
    target_exam = coalesce(excluded.target_exam, public.profiles.target_exam),
    updated_at = now();

  return new;
end;
$$;

drop trigger if exists on_auth_user_created_or_updated on auth.users;
create trigger on_auth_user_created_or_updated
after insert or update of email, raw_user_meta_data on auth.users
for each row execute function public.handle_auth_user_sync();

-- Availability & login-email lookup RPCs (mirrors Mock Matrix Hub)
create or replace function public.check_availability(
  p_email text default '',
  p_username text default '',
  p_mobile text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email_taken boolean := false;
  v_username_taken boolean := false;
  v_mobile_taken boolean := false;
begin
  if coalesce(trim(p_email), '') <> '' then
    select exists(select 1 from public.profiles where lower(email) = lower(trim(p_email))) into v_email_taken;
  end if;
  if coalesce(trim(p_username), '') <> '' then
    select exists(select 1 from public.profiles where lower(username) = lower(trim(p_username))) into v_username_taken;
  end if;
  if coalesce(trim(p_mobile), '') <> '' then
    select exists(select 1 from public.profiles where mobile = trim(p_mobile)) into v_mobile_taken;
  end if;
  return jsonb_build_object(
    'email_taken', v_email_taken,
    'username_taken', v_username_taken,
    'mobile_taken', v_mobile_taken
  );
end;
$$;

create or replace function public.get_login_email(p_identifier text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text;
  v_id text := trim(coalesce(p_identifier, ''));
begin
  if v_id = '' then return null; end if;
  select email into v_email
  from public.profiles
  where lower(email) = lower(v_id)
     or lower(username) = lower(v_id)
     or mobile = v_id
  limit 1;
  return v_email;
end;
$$;

revoke execute on function public.check_availability(text, text, text) from anon, public;
-- service_role only: granting to authenticated let any signed-in user probe
-- registered emails/mobiles via PostgREST, bypassing signup rate limits.
grant execute on function public.check_availability(text, text, text) to service_role;
revoke execute on function public.get_login_email(text) from anon, authenticated, public;
grant execute on function public.get_login_email(text) to service_role;

-- 2. Packages & Passes
create table if not exists public.packages (
  id text primary key,
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.package_items (
  package_id text not null references public.packages(id) on delete cascade,
  pkg text not null,
  primary key (package_id, pkg)
);

create table if not exists public.package_plans (
  id text primary key,
  package_id text not null references public.packages(id) on delete cascade,
  plan_name text not null,
  duration_days int not null,
  price_inr numeric(10,2) not null,
  sale_price numeric(10,2),
  sale_till timestamptz,
  is_active boolean not null default true
);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  plan_id text references public.package_plans(id),
  order_id text unique,
  amount_paid numeric(10,2) not null,
  status text not null default 'created',
  created_at timestamptz not null default now()
);

-- C3 fix: extended payments columns make Postgres the authoritative order store.
-- The B2 billing/orders.json index is only a mirror; its read-modify-write under
-- an in-process asyncio lock lost concurrent updates across Vercel instances
-- (paid orders disappearing from the admin queue). With these columns present,
-- order listings merge the payments table (authoritative) over the B2 mirror.
alter table public.payments
  add column if not exists utr text,
  add column if not exists coupon_code text,
  add column if not exists proof_key text,
  add column if not exists payer_note text,
  add column if not exists metadata jsonb not null default '{}'::jsonb,
  add column if not exists verified_by text,
  add column if not exists verified_at timestamptz,
  add column if not exists admin_note text;

-- One live order per UTR: blocks duplicate submissions at the database level,
-- even across concurrent serverless instances.
create unique index if not exists idx_payments_active_utr
  on public.payments (upper(utr))
  where utr is not null and status in ('pending_verification', 'completed');

create index if not exists idx_payments_user_created
  on public.payments (user_id, created_at desc);

create index if not exists idx_payments_coupon_status
  on public.payments (coupon_code, status);

create table if not exists public.user_passes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  package_id text not null references public.packages(id) on delete cascade,
  exp timestamptz not null,
  last_payment_id uuid references public.payments(id),
  unique (user_id, package_id)
);

-- 3. Attempts, Ranking & Question Stats
create table if not exists public.attempts (
  id bigserial primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  username text not null,
  quiz_id text not null,
  attempts_key text not null default 'default',
  at_no int not null,
  status text not null default 'completed' check (status in ('completed', 'in_progress')),
  score numeric(8,2) not null,
  total_marks numeric(8,2) not null default 0,
  correct int not null default 0,
  wrong int not null default 0,
  time_taken int not null default 0,
  response_stream text not null,
  sections jsonb not null default '{}'::jsonb,
  resume_state jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (user_id, quiz_id, at_no)
);

-- Fast rank/percentile & toppers index
create index if not exists idx_attempts_rank
  on public.attempts (quiz_id, score desc, time_taken asc);

create index if not exists idx_attempts_status_rank
  on public.attempts (quiz_id, status, score desc, time_taken asc);

create index if not exists idx_attempts_first_rank
  on public.attempts (quiz_id, status, at_no, score desc, time_taken asc)
  where status = 'completed' and at_no = 1;

create index if not exists idx_attempts_user_status
  on public.attempts (user_id, status);

create index if not exists idx_attempts_user_quiz
  on public.attempts (user_id, quiz_id, at_no desc);

create index if not exists idx_attempts_user_key
  on public.attempts (user_id, attempts_key);

create table if not exists public.question_stats (
  quiz_id text not null,
  local_id text not null,
  correct_count int not null default 0,
  wrong_count int not null default 0,
  skip_count int not null default 0,
  opt1_count int not null default 0,
  opt2_count int not null default 0,
  opt3_count int not null default 0,
  opt4_count int not null default 0,
  total_time_sec bigint not null default 0,
  timed_count int not null default 0,
  primary key (quiz_id, local_id)
);

alter table public.question_stats
  add column if not exists opt1_count int not null default 0,
  add column if not exists opt2_count int not null default 0,
  add column if not exists opt3_count int not null default 0,
  add column if not exists opt4_count int not null default 0,
  add column if not exists total_time_sec bigint not null default 0,
  add column if not exists timed_count int not null default 0;

-- 4. Saved Questions
create table if not exists public.saved_folders (
  id bigserial primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  subject text not null,
  topic text not null,
  unique (user_id, subject, topic)
);

create table if not exists public.saved_questions (
  id bigserial primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  folder_id bigint not null references public.saved_folders(id) on delete cascade,
  quid text not null,
  saved_at timestamptz not null default now(),
  unique (user_id, quid)
);

-- 5. Question Reports & Chat
create table if not exists public.question_reports (
  id bigserial primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  quid text not null,
  quiz_id text not null,
  section text,
  local_id text,
  status text not null default 'review' check (status in ('review', 'replied', 'fixed')),
  seen_by_user boolean not null default true,
  chat jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, quid)
);

-- Row Level Security (FastAPI uses service_role; clients read own profile/passes)
alter table public.profiles enable row level security;
alter table public.user_passes enable row level security;
alter table public.attempts enable row level security;
alter table public.saved_folders enable row level security;
alter table public.saved_questions enable row level security;
alter table public.question_reports enable row level security;

drop policy if exists "Users read own profile" on public.profiles;
create policy "Users read own profile" on public.profiles
  for select using (auth.uid() = id);

drop policy if exists "Users read own passes" on public.user_passes;
create policy "Users read own passes" on public.user_passes
  for select using (auth.uid() = user_id);

-- 6. Admin Audit Log (append-only via backend service_role)
create table if not exists public.admin_audit_logs (
  id bigserial primary key,
  actor_id uuid references public.profiles(id) on delete set null,
  actor_username text not null default '',
  action text not null,
  target_type text not null default '',
  target_id text not null default '',
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_admin_audit_created
  on public.admin_audit_logs (created_at desc);

alter table public.admin_audit_logs enable row level security;

-- 7. Auto Mistake Notebook Resolutions
create table if not exists public.mistake_resolutions (
  id bigserial primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  quid text not null,
  status text not null default 'resolved' check (status in ('resolved', 'archived')),
  resolved_at timestamptz not null default now(),
  unique (user_id, quid)
);

create index if not exists idx_mistake_resolutions_user
  on public.mistake_resolutions (user_id, status);

alter table public.mistake_resolutions enable row level security;

-- 8. AI Builder Saved Custom Mocks (quid pointer manifests)
create table if not exists public.custom_mocks (
  id text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  blueprint jsonb not null default '{}'::jsonb,
  manifest jsonb not null default '{}'::jsonb,
  total_questions int not null default 0,
  is_pinned boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_custom_mocks_user_created
  on public.custom_mocks (user_id, created_at desc);

alter table public.custom_mocks enable row level security;

create unique index if not exists idx_profiles_username_lower
  on public.profiles (lower(username))
  where username is not null;

create unique index if not exists idx_profiles_email_lower
  on public.profiles (lower(email))
  where email is not null;

-- 9. Atomic Per-Question Overrides (replaces single-file B2 overwrite race)
create table if not exists public.question_overrides (
  quid text primary key,
  patch jsonb not null default '{}'::jsonb,
  pack_key text not null default '',
  reason text not null default '',
  updated_by text not null default '',
  updated_by_id uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.question_overrides enable row level security;

-- 10. Hardening: RLS on catalog/billing/stats tables, atomic stats RPC, UPI uniqueness, practice locks
alter table public.payments enable row level security;
alter table public.question_stats enable row level security;
alter table public.packages enable row level security;
alter table public.package_items enable row level security;
alter table public.package_plans enable row level security;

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
      quiz_id, local_id, correct_count, wrong_count, skip_count,
      opt1_count, opt2_count, opt3_count, opt4_count, total_time_sec, timed_count
    ) values (
      r ->> 'quiz_id', r ->> 'local_id',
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
