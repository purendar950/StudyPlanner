-- Additive migration. Run as the project database owner.
begin;
set local lock_timeout = '3s';
create table if not exists public.sp_request_counters (
    fingerprint text primary key,
    expires_at timestamptz not null,
    hits integer not null
);
alter table public.sp_request_counters enable row level security;
revoke all on public.sp_request_counters from public, anon, authenticated;
grant select, insert, update, delete on public.sp_request_counters to service_role;
create index if not exists sp_counter_expiry on public.sp_request_counters(expires_at);

create or replace function public.sp_hit_window(p_key text, p_seconds integer)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  counted integer;
  stamp timestamptz := clock_timestamp();
begin
  if p_key !~ '^[0-9a-f]{64}$' or p_seconds not between 1 and 86400 then
    raise exception 'Invalid rate window';
  end if;
  insert into public.sp_request_counters as c(fingerprint, expires_at, hits)
    values (p_key, stamp + make_interval(secs => p_seconds), 1)
  on conflict (fingerprint) do update set
    hits = case when c.expires_at <= stamp then 1 else least(c.hits, 1000000) + 1 end,
    expires_at = case when c.expires_at <= stamp then excluded.expires_at else c.expires_at end
  returning hits into counted;
  if random() < 0.025 then
    delete from public.sp_request_counters where fingerprint in
      (select fingerprint from public.sp_request_counters where expires_at < stamp
        order by expires_at limit 200 for update skip locked);
  end if;
  return counted;
end $$;
revoke all on function public.sp_hit_window(text,integer) from public, anon, authenticated;
grant execute on function public.sp_hit_window(text,integer) to service_role;

alter table public.payments add column if not exists submission_key uuid,
    add column if not exists submission_hash text;
create unique index if not exists sp_payment_submission on public.payments(user_id, submission_key)
    where submission_key is not null;
create index if not exists sp_user_payment_history on public.payments(user_id, created_at desc);
notify pgrst, 'reload schema';
commit;
