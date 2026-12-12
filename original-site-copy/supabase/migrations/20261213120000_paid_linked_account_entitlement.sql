-- Gate linked-account creation and switching by each merchant account's
-- active three-day premium trial or paid subscription. The platform owner
-- and the owner-selected test tenant remain explicitly eligible.

create or replace function public.user_can_use_linked_accounts(p_user_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public, auth
as $function$
declare
  v_tenant_id uuid;
begin
  if p_user_id is null then
    return false;
  end if;

  if exists (
    select 1 from public.user_roles ur
    where ur.user_id = p_user_id and ur.role = 'owner'
  ) then
    return true;
  end if;

  select tm.tenant_id
    into v_tenant_id
  from public.tenant_memberships tm
  join public.tenants t on t.id = tm.tenant_id
  where tm.user_id = p_user_id
    and tm.status = 'active'
    and tm.role in ('owner', 'admin')
    and t.status in ('active', 'trial')
  limit 1;

  if v_tenant_id is null then
    return false;
  end if;

  if exists (
    select 1 from public.platform_release_settings prs
    where prs.id = true and prs.test_tenant_id = v_tenant_id
  ) then
    return true;
  end if;

  return exists (
    select 1
    from public.platform_subscriptions ps
    where ps.tenant_id = v_tenant_id
      and (
        (ps.status = 'active' and ps.ends_at is not null and ps.ends_at > now())
        or (ps.trial_ends_at is not null and ps.trial_ends_at > now())
      )
  );
end;
$function$;

revoke all on function public.user_can_use_linked_accounts(uuid) from public, anon, authenticated;
grant execute on function public.user_can_use_linked_accounts(uuid) to service_role;

create or replace function public.can_use_linked_accounts()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, auth
as $function$
  select public.user_can_use_linked_accounts(auth.uid());
$function$;

revoke all on function public.can_use_linked_accounts() from public, anon;
grant execute on function public.can_use_linked_accounts() to authenticated;

drop function if exists public.list_linked_accounts();

create function public.list_linked_accounts()
returns table (
  user_id uuid,
  email text,
  display_name text,
  account_type text,
  business_name text,
  can_switch boolean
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
    )::text as business_name,
    public.user_can_use_linked_accounts(u.id) as can_switch
  from public.platform_account_links l
  join auth.users u
    on u.id = case when l.user_a_id = auth.uid() then l.user_b_id else l.user_a_id end
  where auth.uid() is not null
    and (l.user_a_id = auth.uid() or l.user_b_id = auth.uid())
  order by l.created_at asc;
$$;

revoke all on function public.list_linked_accounts() from public, anon;
grant execute on function public.list_linked_accounts() to authenticated;

create or replace function public.can_switch_linked_account(p_other_user_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public, auth
as $function$
begin
  if auth.uid() is null or p_other_user_id is null or p_other_user_id = auth.uid() then
    return false;
  end if;

  if not exists (
    select 1
    from public.platform_account_links l
    where (l.user_a_id = auth.uid() and l.user_b_id = p_other_user_id)
       or (l.user_b_id = auth.uid() and l.user_a_id = p_other_user_id)
  ) then
    return false;
  end if;

  return public.user_can_use_linked_accounts(auth.uid())
     and public.user_can_use_linked_accounts(p_other_user_id);
end;
$function$;

revoke all on function public.can_switch_linked_account(uuid) from public, anon;
grant execute on function public.can_switch_linked_account(uuid) to authenticated;
