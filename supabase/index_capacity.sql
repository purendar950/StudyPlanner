-- The private sync job pauses before the project reaches its configured size guard.
begin;
create or replace function public.sp_database_bytes()
returns bigint language sql stable set search_path = '' as $$
  select pg_database_size(current_database());
$$;
revoke all on function public.sp_database_bytes() from public, anon, authenticated;
grant execute on function public.sp_database_bytes() to service_role;
commit;
