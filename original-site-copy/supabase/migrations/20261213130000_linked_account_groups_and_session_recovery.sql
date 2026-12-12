-- Treat directly linked accounts as one shared, mutually visible group.
-- Existing pairwise links are retained; recursive traversal makes every member
-- visible to every other member without merging tenants or business data.

create or replace function public.list_linked_accounts()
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
  with recursive linked_users(user_id) as (
    select case
      when l.user_a_id = auth.uid() then l.user_b_id
      else l.user_a_id
    end
    from public.platform_account_links l
    where auth.uid() is not null
      and (l.user_a_id = auth.uid() or l.user_b_id = auth.uid())

    union

    select case
      when l.user_a_id = linked.user_id then l.user_b_id
      else l.user_a_id
    end
    from public.platform_account_links l
    join linked_users linked
      on l.user_a_id = linked.user_id or l.user_b_id = linked.user_id
  )
  select
    linked.user_id,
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
  from linked_users linked
  join auth.users u on u.id = linked.user_id
  where linked.user_id <> auth.uid()
  order by display_name, u.email;
$$;

revoke all on function public.list_linked_accounts() from public, anon;
grant execute on function public.list_linked_accounts() to authenticated;

create or replace function public.can_switch_linked_account(p_other_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, auth
as $$
  with recursive linked_users(user_id) as (
    select case
      when l.user_a_id = auth.uid() then l.user_b_id
      else l.user_a_id
    end
    from public.platform_account_links l
    where auth.uid() is not null
      and (l.user_a_id = auth.uid() or l.user_b_id = auth.uid())

    union

    select case
      when l.user_a_id = linked.user_id then l.user_b_id
      else l.user_a_id
    end
    from public.platform_account_links l
    join linked_users linked
      on l.user_a_id = linked.user_id or l.user_b_id = linked.user_id
  )
  select auth.uid() is not null
    and p_other_user_id is not null
    and p_other_user_id <> auth.uid()
    and exists (select 1 from linked_users where user_id = p_other_user_id)
    and public.user_can_use_linked_accounts(auth.uid())
    and public.user_can_use_linked_accounts(p_other_user_id);
$$;

revoke all on function public.can_switch_linked_account(uuid) from public, anon;
grant execute on function public.can_switch_linked_account(uuid) to authenticated;

-- Removing a member removes that account from the whole group while keeping
-- all remaining members connected to one another. The remaining graph is
-- rebuilt as a minimal chain, avoiding accidental group splits.
create or replace function public.unlink_linked_account(p_other_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  v_all_members uuid[];
  v_removed_count integer;
begin
  if auth.uid() is null
    or p_other_user_id is null
    or p_other_user_id = auth.uid()
  then
    return false;
  end if;

  with recursive linked_users(user_id) as (
    select case
      when l.user_a_id = auth.uid() then l.user_b_id
      else l.user_a_id
    end
    from public.platform_account_links l
    where l.user_a_id = auth.uid() or l.user_b_id = auth.uid()

    union

    select case
      when l.user_a_id = linked.user_id then l.user_b_id
      else l.user_a_id
    end
    from public.platform_account_links l
    join linked_users linked
      on l.user_a_id = linked.user_id or l.user_b_id = linked.user_id
  )
  select array_agg(distinct user_id)
    into v_all_members
  from (
    select auth.uid() as user_id
    union all
    select user_id from linked_users
  ) members;

  if v_all_members is null or not (p_other_user_id = any(v_all_members)) then
    return false;
  end if;

  delete from public.platform_account_links
  where user_a_id = any(v_all_members)
    and user_b_id = any(v_all_members);

  get diagnostics v_removed_count = row_count;
  if v_removed_count = 0 then
    return false;
  end if;

  with remaining_members as (
    select distinct member_id as user_id
    from unnest(v_all_members) as member_id
    where member_id <> p_other_user_id
  ),
  ordered_members as (
    select
      user_id,
      lead(user_id) over (order by user_id) as next_user_id
    from remaining_members
  )
  insert into public.platform_account_links (user_a_id, user_b_id, created_by)
  select least(user_id, next_user_id), greatest(user_id, next_user_id), auth.uid()
  from ordered_members
  where next_user_id is not null
  on conflict (user_a_id, user_b_id) do nothing;

  return true;
end;
$$;

revoke all on function public.unlink_linked_account(uuid) from public, anon;
grant execute on function public.unlink_linked_account(uuid) to authenticated;
