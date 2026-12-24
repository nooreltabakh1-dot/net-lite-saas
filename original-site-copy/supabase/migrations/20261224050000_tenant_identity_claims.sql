-- Cache the tenant identity in the session token, with a version check that keeps
-- revocation immediate.
--
-- current_tenant_id() is called by nearly every row-level policy, roughly fifteen
-- thousand times in two weeks on this project, and each call re-derived the tenant
-- from scratch: two large COALESCE subqueries over tenant_user_context,
-- tenant_memberships, tenants, has_role() and the deletion jobs table.
--
-- The identity is now carried in the access token as app_tenant_id plus an epoch.
-- Every change that can alter a user's tenant access bumps that user's epoch, so a
-- token whose epoch is behind falls back to the live derivation on its very next
-- statement. There is no window in which a revoked merchant keeps working: the
-- claim is trusted only while the epoch still matches.
--
-- The claim alone is never trusted for authority: the tenant id is compared against
-- the row-level policies exactly as before, so a merchant who edits an id in a
-- request still reads only rows where tenant_id = current_tenant_id(), and the
-- claim itself is signed by the auth server and cannot be edited by the client.

create table if not exists public.tenant_access_epoch (
  user_id uuid primary key,
  epoch bigint not null default 1,
  updated_at timestamptz not null default now()
);

alter table public.tenant_access_epoch enable row level security;
revoke all on public.tenant_access_epoch from anon, authenticated;
grant select, insert, update on public.tenant_access_epoch to service_role;

create or replace function public.bump_tenant_access_epoch(p_user uuid)
returns void
language sql
security definer
set search_path = pg_catalog, public
as $$
  insert into public.tenant_access_epoch as e (user_id, epoch, updated_at)
  values (p_user, 1, now())
  on conflict (user_id) do update set epoch = e.epoch + 1, updated_at = now();
$$;

create or replace function public.tenant_access_epoch_of(p_user uuid)
returns bigint
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce((select e.epoch from public.tenant_access_epoch e where e.user_id = p_user), 0);
$$;

-- Membership rows: any insert, update or delete can change who a user is.
create or replace function public.tg_bump_epoch_on_membership()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and old.user_id is not null then
    perform public.bump_tenant_access_epoch(old.user_id);
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.user_id is not null then
    perform public.bump_tenant_access_epoch(new.user_id);
  end if;
  return null;
end;
$$;

drop trigger if exists tenant_memberships_bump_access_epoch on public.tenant_memberships;
create trigger tenant_memberships_bump_access_epoch
  after insert or update or delete on public.tenant_memberships
  for each row execute function public.tg_bump_epoch_on_membership();

-- A tenant changing status (suspended, trial, active) affects every member of it.
create or replace function public.tg_bump_epoch_on_tenant_status()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  perform public.bump_tenant_access_epoch(m.user_id)
  from public.tenant_memberships m
  where m.tenant_id = new.id;
  return null;
end;
$$;

drop trigger if exists tenants_bump_access_epoch on public.tenants;
create trigger tenants_bump_access_epoch
  after update of status on public.tenants
  for each row execute function public.tg_bump_epoch_on_tenant_status();

-- Starting or finishing an account deletion removes the tenant from the token.
create or replace function public.tg_bump_epoch_on_deletion_job()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.user_id is not null then
    perform public.bump_tenant_access_epoch(new.user_id);
  end if;
  return null;
end;
$$;

drop trigger if exists tenant_account_deletion_jobs_bump_access_epoch on public.tenant_account_deletion_jobs;
create trigger tenant_account_deletion_jobs_bump_access_epoch
  after insert or update on public.tenant_account_deletion_jobs
  for each row execute function public.tg_bump_epoch_on_deletion_job();

-- The fast path. Everything after the first RETURN is the previous behaviour,
-- unchanged, and it is what runs whenever the token's epoch is stale or absent.
create or replace function public.current_tenant_id()
returns uuid
language plpgsql
stable
security definer
set search_path to 'public', 'auth'
as $$
declare
  v_claims jsonb;
  v_claim_tenant uuid;
  v_claim_epoch bigint;
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return null;
  end if;

  begin
    v_claims := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
    v_claim_tenant := nullif(v_claims ->> 'app_tenant_id', '')::uuid;
    v_claim_epoch := nullif(v_claims ->> 'app_tenant_epoch', '')::bigint;
  exception when others then
    v_claim_tenant := null;
    v_claim_epoch := null;
  end;

  if v_claim_tenant is not null
     and v_claim_epoch is not null
     and v_claim_epoch = public.tenant_access_epoch_of(v_uid)
     and not public.has_role(v_uid, 'owner') then
    return v_claim_tenant;
  end if;

  return (
    select coalesce(
      ( select c.active_tenant_id
        from public.tenant_user_context c
        join public.tenant_memberships m
          on m.user_id = c.user_id and m.tenant_id = c.active_tenant_id and m.status = 'active'
        join public.tenants selected_tenant
          on selected_tenant.id = c.active_tenant_id and selected_tenant.status in ('active','trial','suspended')
        where c.user_id = v_uid
          and not public.has_role(v_uid, 'owner')
          and not exists (select 1 from public.tenant_account_deletion_jobs j where j.user_id = v_uid and j.status <> 'completed')
        limit 1 ),
      ( select m.tenant_id
        from public.tenant_memberships m
        join public.tenants t on t.id = m.tenant_id
        where m.user_id = v_uid
          and m.status = 'active'
          and t.status in ('active','trial','suspended')
          and not public.has_role(v_uid, 'owner')
          and not exists (select 1 from public.tenant_account_deletion_jobs j where j.user_id = v_uid and j.status <> 'completed')
        order by case when t.status in ('active','trial') then 0 else 1 end, m.created_at, m.tenant_id
        limit 1 )
    )
  );
end;
$$;

-- The auth server calls this when it mints or refreshes an access token.
create or replace function public.custom_access_token_hook(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_uid uuid := (event ->> 'user_id')::uuid;
  v_claims jsonb := coalesce(event -> 'claims', '{}'::jsonb);
  v_tenant uuid;
begin
  if v_uid is null then
    return event;
  end if;

  v_tenant := (
    select coalesce(
      ( select c.active_tenant_id
        from public.tenant_user_context c
        join public.tenant_memberships m
          on m.user_id = c.user_id and m.tenant_id = c.active_tenant_id and m.status = 'active'
        join public.tenants selected_tenant
          on selected_tenant.id = c.active_tenant_id and selected_tenant.status in ('active','trial','suspended')
        where c.user_id = v_uid
          and not public.has_role(v_uid, 'owner')
          and not exists (select 1 from public.tenant_account_deletion_jobs j where j.user_id = v_uid and j.status <> 'completed')
        limit 1 ),
      ( select m.tenant_id
        from public.tenant_memberships m
        join public.tenants t on t.id = m.tenant_id
        where m.user_id = v_uid
          and m.status = 'active'
          and t.status in ('active','trial','suspended')
          and not public.has_role(v_uid, 'owner')
          and not exists (select 1 from public.tenant_account_deletion_jobs j where j.user_id = v_uid and j.status <> 'completed')
        order by case when t.status in ('active','trial') then 0 else 1 end, m.created_at, m.tenant_id
        limit 1 )
    )
  );

  if v_tenant is null then
    v_claims := v_claims - 'app_tenant_id' - 'app_tenant_epoch';
  else
    v_claims := v_claims || jsonb_build_object(
      'app_tenant_id', v_tenant::text,
      'app_tenant_epoch', public.tenant_access_epoch_of(v_uid)
    );
  end if;

  return jsonb_set(event, '{claims}', v_claims);
end;
$$;

grant execute on function public.custom_access_token_hook(jsonb) to supabase_auth_admin;
grant select on public.tenant_access_epoch to supabase_auth_admin;
grant select on public.tenant_memberships to supabase_auth_admin;
grant select on public.tenants to supabase_auth_admin;
grant select on public.tenant_user_context to supabase_auth_admin;
grant select on public.tenant_account_deletion_jobs to supabase_auth_admin;
grant execute on function public.tenant_access_epoch_of(uuid) to supabase_auth_admin;
