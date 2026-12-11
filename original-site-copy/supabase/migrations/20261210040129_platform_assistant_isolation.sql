create table if not exists public.platform_assistant_settings (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  model text not null default 'gemini-2.5-flash',
  encrypted_api_key text,
  updated_at timestamptz not null default now()
);
alter table public.platform_assistant_settings enable row level security;
drop policy if exists "platform owner manages own assistant settings" on public.platform_assistant_settings;
create policy "platform owner manages own assistant settings"
on public.platform_assistant_settings for all to authenticated
using (owner_id = (select auth.uid()) and (select public.is_owner()))
with check (owner_id = (select auth.uid()) and (select public.is_owner()));
grant select, insert, update, delete on public.platform_assistant_settings to authenticated;
grant all on public.platform_assistant_settings to service_role;

create table if not exists public.platform_assistant_logs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  thread_id text not null,
  tool_name text not null,
  summary text not null default '',
  state text not null default 'completed' check (state in ('completed','failed')),
  created_at timestamptz not null default now()
);
create index if not exists platform_assistant_logs_owner_created_idx
on public.platform_assistant_logs(owner_id, created_at desc);
alter table public.platform_assistant_logs enable row level security;
drop policy if exists "platform owner reads own assistant logs" on public.platform_assistant_logs;
create policy "platform owner reads own assistant logs"
on public.platform_assistant_logs for select to authenticated
using (owner_id = (select auth.uid()) and (select public.is_owner()));
grant select on public.platform_assistant_logs to authenticated;
grant all on public.platform_assistant_logs to service_role;
