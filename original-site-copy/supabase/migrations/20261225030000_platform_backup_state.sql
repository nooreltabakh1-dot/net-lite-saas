-- State of the owner's on-demand full backup: when it was last downloaded, how
-- big it was and how many rows it carried. The file itself never lives in the
-- database; this is only the receipt shown on the backup page.
create table if not exists public.platform_backup_state (
  id boolean primary key default true check (id),
  last_download_at timestamptz,
  last_size_bytes bigint,
  last_rows bigint,
  updated_at timestamptz not null default now()
);

insert into public.platform_backup_state (id) values (true) on conflict (id) do nothing;

alter table public.platform_backup_state enable row level security;
grant select on public.platform_backup_state to authenticated;

drop policy if exists platform_backup_state_owner_read on public.platform_backup_state;
create policy platform_backup_state_owner_read
  on public.platform_backup_state for select to authenticated
  using (public.is_owner());

-- Merchant accounts for the backup: email, id and activity, never a password or
-- a token. Service role only, so it is reachable from the server export and
-- from nowhere else.
create or replace function public.platform_merchant_accounts()
returns table (
  user_id uuid,
  email text,
  tenant_id uuid,
  tenant_name text,
  tenant_slug text,
  role text,
  status text,
  created_at timestamptz
)
language sql
security definer
set search_path = pg_catalog, public, auth
as $function$
  select m.user_id, u.email::text, m.tenant_id, t.name, t.slug, m.role, m.status, m.created_at
  from public.tenant_memberships m
  join public.tenants t on t.id = m.tenant_id
  join auth.users u on u.id = m.user_id
  where not exists (
    select 1 from public.user_roles ur
    where ur.user_id = m.user_id and ur.role = 'owner'
  )
  order by t.name, u.email;
$function$;

revoke all on function public.platform_merchant_accounts() from public;
grant execute on function public.platform_merchant_accounts() to service_role;
