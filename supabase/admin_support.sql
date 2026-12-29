-- Text-only, private website support. Authenticated clients use FastAPI.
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
notify pgrst, 'reload schema';
commit;
