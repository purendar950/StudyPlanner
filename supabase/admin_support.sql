-- Private website support. Authenticated clients use FastAPI.
begin;

create table if not exists public.support_topics (
  user_id uuid not null references public.profiles(id) on delete cascade,
  bot_id text not null,
  admin_chat text not null,
  topic_id bigint not null check (topic_id > 0),
  primary key (user_id, bot_id, admin_chat),
  unique (bot_id, admin_chat, topic_id)
);

create table if not exists public.support_messages (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  sender text not null check (sender in ('student','admin')),
  body text not null check (char_length(body) between 1 and 3000),
  request_key text not null unique,
  bot_id text not null,
  admin_chat text not null,
  telegram_id bigint check (telegram_id > 0),
  topic_id bigint,
  status text not null check (status in ('sending','sent','failed')),
  created_at timestamptz not null default now(),
  check ((status = 'sent') = (telegram_id is not null)),
  check (sender = 'student' or status = 'sent'),
  unique (bot_id, admin_chat, telegram_id)
);
create index if not exists support_messages_by_student on public.support_messages(user_id, id desc);

alter table public.support_messages enable row level security;
alter table public.support_topics enable row level security;
revoke all on public.support_topics, public.support_messages from public, anon, authenticated;
grant select, insert, update, delete on public.support_topics to service_role;
grant select, insert, update on public.support_messages to service_role;
grant usage, select on sequence public.support_messages_id_seq to service_role;

alter table public.support_messages
  add column if not exists photo_id text,
  add column if not exists category text not null default 'General',
  add column if not exists display_name text,
  add column if not exists source text not null default 'telegram';
-- Website replies have no inbound Telegram message number.
alter table public.support_messages drop constraint if exists support_messages_check;
alter table public.support_messages drop constraint if exists support_delivery;
alter table public.support_messages add constraint support_delivery check (
 (source = 'web' and sender = 'admin' and status = 'sent' and telegram_id is null)
 or (source = 'telegram' and ((status = 'sent') = (telegram_id is not null)))
);

create table if not exists public.support_cases (
 user_id uuid primary key references public.profiles(id) on delete cascade,
 display_name text not null, category text not null,
 latest bigint not null, last_student bigint not null, preview text not null,
 updated_at timestamptz not null, state text not null default 'pending'
 check (state in ('pending','working','resolved','blocked')),
 urgent boolean not null default false, seen bigint not null default 0,
 unread integer not null default 0, reminded boolean not null default false
);
create index if not exists support_queue on public.support_cases(updated_at desc);
create table if not exists public.support_presence (
 id integer primary key check (id=1), mode text not null check (mode in ('Online','Away','Offline')),
 updated_at timestamptz not null default now()
);
-- Only an unread count and a change signal can reach the student's socket.
create table if not exists public.support_signals (
 user_id uuid primary key references public.profiles(id) on delete cascade,
 unread integer not null, touched timestamptz not null default clock_timestamp()
);
alter table public.support_cases enable row level security;
alter table public.support_presence enable row level security;
alter table public.support_signals enable row level security;
revoke all on public.support_cases, public.support_presence, public.support_signals from public, anon, authenticated;
grant select,insert,update on public.support_cases, public.support_presence, public.support_signals to service_role;
grant select on public.support_signals to authenticated;
drop policy if exists own_support_signal on public.support_signals;
create policy own_support_signal on public.support_signals for select to authenticated using ((select auth.uid())=user_id);
do $$
begin
 if exists(select 1 from pg_publication where pubname='supabase_realtime' and not puballtables)
 and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='support_signals')
 then alter publication supabase_realtime add table public.support_signals;
 end if;
end $$;

create or replace function public.support_changed() returns trigger language plpgsql set search_path='' as $$
begin
 insert into public.support_signals(user_id,unread) values(new.user_id,new.unread)
 on conflict(user_id) do update set unread=excluded.unread,touched=clock_timestamp();
 return new;
end $$;
drop trigger if exists support_changed on public.support_cases;
create trigger support_changed after insert or update on public.support_cases for each row execute function public.support_changed();

create or replace function public.support_arrived() returns trigger language plpgsql set search_path='' as $$
begin
 if new.status <> 'sent' or (tg_op='UPDATE' and old.status='sent') then return new; end if;
 if new.sender='student' then
  insert into public.support_cases as c(user_id,display_name,category,latest,last_student,preview,updated_at)
  values(new.user_id,coalesce(new.display_name,'Student'),new.category,new.id,new.id,left(new.body,120),new.created_at)
  on conflict(user_id) do update set display_name=excluded.display_name,category=excluded.category,
   latest=excluded.latest,last_student=excluded.last_student,preview=excluded.preview,updated_at=excluded.updated_at,
   state=case when c.state='blocked' then 'blocked' else 'pending' end,reminded=false
   where c.latest<excluded.latest;
 else
  update public.support_cases set latest=new.id,preview=left(new.body,120),updated_at=new.created_at,
   state=case when state='blocked' then 'blocked' else 'working' end,
   unread=unread+1 where user_id=new.user_id and latest<new.id;
 end if;
 return new;
end $$;
drop trigger if exists support_arrived on public.support_messages;
create trigger support_arrived after insert or update of status on public.support_messages for each row execute function public.support_arrived();
insert into public.support_cases(user_id,display_name,category,latest,last_student,preview,updated_at,state)
 select distinct on(user_id) user_id,'Student','General',id,
 max(id) filter(where sender='student') over(partition by user_id),left(body,120),created_at,
 case when sender='student' then 'pending' else 'working' end
 from public.support_messages where status='sent' order by user_id,id desc
 on conflict(user_id) do nothing;
create or replace view public.support_counts with (security_invoker=true) as
 select count(*) filter(where state='pending') as pending,
        count(*) filter(where state='working') as working,
        count(*) filter(where state='resolved') as resolved,
        count(*) filter(where state='blocked') as blocked,
        count(*) filter(where urgent) as urgent from public.support_cases;
revoke all on public.support_counts from public,anon,authenticated;
grant select on public.support_counts to service_role;
notify pgrst, 'reload schema';
commit;
