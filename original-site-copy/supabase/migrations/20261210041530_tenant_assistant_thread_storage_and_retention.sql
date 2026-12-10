create table if not exists public.tenant_assistant_threads (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  thread_id uuid not null,
  title text not null default 'محادثة جديدة',
  messages jsonb not null default '[]'::jsonb,
  contents jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tenant_assistant_threads_unique unique (tenant_id, owner_id, thread_id),
  constraint tenant_assistant_threads_messages_array check (jsonb_typeof(messages) = 'array' and jsonb_array_length(messages) <= 20),
  constraint tenant_assistant_threads_contents_array check (jsonb_typeof(contents) = 'array')
);
create index if not exists tenant_assistant_threads_owner_recent_idx on public.tenant_assistant_threads (tenant_id, owner_id, updated_at desc);
alter table public.tenant_assistant_threads enable row level security;
drop policy if exists tenant_assistant_threads_select_own on public.tenant_assistant_threads;
create policy tenant_assistant_threads_select_own on public.tenant_assistant_threads for select to authenticated using (owner_id = auth.uid() and tenant_id = public.current_tenant_id() and public.is_tenant_admin());
drop policy if exists tenant_assistant_threads_delete_own on public.tenant_assistant_threads;
create policy tenant_assistant_threads_delete_own on public.tenant_assistant_threads for delete to authenticated using (owner_id = auth.uid() and tenant_id = public.current_tenant_id() and public.is_tenant_admin());
drop policy if exists tenant_assistant_threads_insert_own on public.tenant_assistant_threads;
create policy tenant_assistant_threads_insert_own on public.tenant_assistant_threads for insert to authenticated with check (owner_id = auth.uid() and tenant_id = public.current_tenant_id() and public.is_tenant_admin());
drop policy if exists tenant_assistant_threads_update_own on public.tenant_assistant_threads;
create policy tenant_assistant_threads_update_own on public.tenant_assistant_threads for update to authenticated using (owner_id = auth.uid() and tenant_id = public.current_tenant_id() and public.is_tenant_admin()) with check (owner_id = auth.uid() and tenant_id = public.current_tenant_id() and public.is_tenant_admin());
create or replace function public.save_tenant_assistant_thread(p_thread_id uuid, p_title text, p_messages jsonb, p_contents jsonb)
returns void language plpgsql security invoker set search_path = public as $func$
declare v_tenant_id uuid;
begin
  if auth.uid() is null or not public.is_tenant_admin() then raise exception 'not authorized'; end if;
  v_tenant_id := public.current_tenant_id();
  if v_tenant_id is null then raise exception 'tenant unavailable'; end if;
  if jsonb_typeof(p_messages) <> 'array' or jsonb_array_length(p_messages) > 20 then raise exception 'conversation message limit exceeded'; end if;
  if jsonb_typeof(p_contents) <> 'array' then raise exception 'invalid conversation contents'; end if;
  insert into public.tenant_assistant_threads (tenant_id, owner_id, thread_id, title, messages, contents, updated_at)
  values (v_tenant_id, auth.uid(), p_thread_id, left(coalesce(nullif(p_title,''),'محادثة جديدة'), 200), p_messages, p_contents, now())
  on conflict (tenant_id, owner_id, thread_id) do update set title=excluded.title, messages=excluded.messages, contents=excluded.contents, updated_at=now();
  delete from public.tenant_assistant_threads where tenant_id=v_tenant_id and owner_id=auth.uid()
    and id not in (select id from public.tenant_assistant_threads where tenant_id=v_tenant_id and owner_id=auth.uid() order by updated_at desc, id desc limit 2);
end;
$func$;
revoke all on function public.save_tenant_assistant_thread(uuid,text,jsonb,jsonb) from public, anon;
grant execute on function public.save_tenant_assistant_thread(uuid,text,jsonb,jsonb) to authenticated;
do $do$
begin
  if not exists (select 1 from cron.job where jobname='purge-expired-tenant-assistant-threads') then
    perform cron.schedule('purge-expired-tenant-assistant-threads','*/15 * * * *',$job$delete from public.tenant_assistant_threads where updated_at < now() - interval '24 hours'$job$);
  end if;
end
$do$;