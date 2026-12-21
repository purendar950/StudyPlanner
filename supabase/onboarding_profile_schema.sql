-- StudyPlanner: Post-Signup Profile Onboarding Migration (State, Target Exam, Onboarding Flag)
-- Run in Supabase SQL Editor: https://supabase.com/dashboard/project/zfjbhazcohkdcztijzwv/sql/new

alter table public.profiles
  add column if not exists state text,
  add column if not exists target_exam text,
  add column if not exists onboarding_completed boolean not null default false;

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
