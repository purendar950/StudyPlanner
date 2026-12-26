-- Apply with the project owner. The API and sync job use service_role only.
begin;
create table if not exists public.sp_catalog_docs (
  id text primary key, doc jsonb not null
);
create table if not exists public.sp_read_usage (
  day date primary key, reads int not null default 0,
  by_feature jsonb not null default '{}'::jsonb
);
create table if not exists public.sp_pyq_index (
  id text primary key, sources jsonb not null, revision text not null,
  words text[] not null, payload text not null, questions int not null, updated_at timestamptz default now()
);
create table if not exists public.sp_pyq_previous (like public.sp_pyq_index including all);
create index if not exists sp_pyq_words on public.sp_pyq_index using gin(words);
create or replace function public.sp_matching_papers(needles text[], start_at integer)
returns table(id text) language sql stable set search_path = '' as $$
  select p.id from public.sp_pyq_index p where p.words && needles order by p.id limit 500 offset start_at;
$$;
revoke all on function public.sp_matching_papers(text[],integer) from public, anon, authenticated;
grant execute on function public.sp_matching_papers(text[],integer) to service_role;
alter table public.sp_catalog_docs enable row level security;
alter table public.sp_read_usage enable row level security;
alter table public.sp_pyq_index enable row level security;
alter table public.sp_pyq_previous enable row level security;
revoke all on public.sp_catalog_docs, public.sp_read_usage, public.sp_pyq_index, public.sp_pyq_previous from public, anon, authenticated;
grant select, insert, update, delete on public.sp_catalog_docs, public.sp_read_usage, public.sp_pyq_index, public.sp_pyq_previous to service_role;

create or replace function public.sp_reserve_read(category text)
returns integer language plpgsql set search_path = '' as $$
declare
  cap integer := case category when 'active' then 2500 when 'background' then 2000 else 2250 end;
  n integer;
begin
  insert into public.sp_read_usage as u(day,reads,by_feature)
  values ((now() at time zone 'UTC')::date,1,jsonb_build_object(category,1))
  on conflict(day) do update set reads=u.reads+1,
    by_feature=jsonb_set(u.by_feature,array[category],to_jsonb(coalesce((u.by_feature->>category)::int,0)+1))
    where u.reads < cap
  returning reads into n;
  return coalesce(n,0);
end $$;
revoke all on function public.sp_reserve_read(text) from public, anon, authenticated;
grant execute on function public.sp_reserve_read(text) to service_role;

create or replace function public.sp_keep_previous()
returns trigger language plpgsql set search_path = '' as $$
begin
  insert into public.sp_pyq_previous values (old.*)
  on conflict(id) do update set sources=excluded.sources, revision=excluded.revision,
    words=excluded.words, payload=excluded.payload, questions=excluded.questions, updated_at=excluded.updated_at;
  if tg_op = 'DELETE' then return old; end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists sp_version on public.sp_pyq_index;
create trigger sp_version before update or delete on public.sp_pyq_index
for each row execute function public.sp_keep_previous();
commit;
