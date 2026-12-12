-- Securely link two independently authenticated Net Lite accounts.
-- The relationship never merges tenants, roles, subscriptions, or business data.

create table if not exists public.platform_account_links (
  user_a_id uuid not null references auth.users(id) on delete cascade,
  user_b_id uuid not null references auth.users(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint platform_account_links_pair_pk primary key (user_a_id, user_b_id),
  constraint platform_account_links_distinct_users check (user_a_id < user_b_id)
);

create index if not exists platform_account_links_user_b_idx
  on public.platform_account_links(user_b_id);

alter table public.platform_account_links enable row level security;

revoke all on public.platform_account_links from public, anon, authenticated;
grant select, delete on public.platform_account_links to authenticated;

drop policy if exists "users can view their own linked accounts" on public.platform_account_links;
create policy "users can view their own linked accounts"
  on public.platform_account_links for select to authenticated
  using (auth.uid() = user_a_id or auth.uid() = user_b_id);

drop policy if exists "users can unlink their own linked accounts" on public.platform_account_links;
create policy "users can unlink their own linked accounts"
  on public.platform_account_links for delete to authenticated
  using (auth.uid() = user_a_id or auth.uid() = user_b_id);

create or replace function public.list_linked_accounts()
returns table (
  user_id uuid,
  email text,
  display_name text,
  account_type text,
  business_name text
)
language sql
stable
security definer
set search_path = pg_catalog, public, auth
as $$
  select
    case when l.user_a_id = auth.uid() then l.user_b_id else l.user_a_id end as user_id,
    u.email::text,
    coalesce(
      nullif(u.raw_user_meta_data ->> 'full_name', ''),
      nullif(u.raw_user_meta_data ->> 'name', ''),
      u.email
    )::text as display_name,
    case when exists (
      select 1 from public.user_roles ur
      where ur.user_id = u.id and ur.role = 'owner'
    ) then 'platform_owner' else 'merchant' end::text as account_type,
    (
      select ts.business_name
      from public.tenant_memberships tm
      join public.tenant_settings ts on ts.tenant_id = tm.tenant_id
      where tm.user_id = u.id and tm.status = 'active'
      limit 1
    )::text as business_name
  from public.platform_account_links l
  join auth.users u
    on u.id = case when l.user_a_id = auth.uid() then l.user_b_id else l.user_a_id end
  where auth.uid() is not null
    and (l.user_a_id = auth.uid() or l.user_b_id = auth.uid())
  order by l.created_at asc;
$$;

revoke all on function public.list_linked_accounts() from public, anon;
grant execute on function public.list_linked_accounts() to authenticated;

create or replace function public.unlink_linked_account(p_other_user_id uuid)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog, public, auth
as $$
declare
  v_deleted integer;
begin
  if auth.uid() is null or p_other_user_id is null or p_other_user_id = auth.uid() then
    return false;
  end if;

  delete from public.platform_account_links
  where (user_a_id = auth.uid() and user_b_id = p_other_user_id)
     or (user_b_id = auth.uid() and user_a_id = p_other_user_id);

  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$$;

revoke all on function public.unlink_linked_account(uuid) from public, anon;
grant execute on function public.unlink_linked_account(uuid) to authenticated;
