-- One rolling 24-hour window per merchant for browser-generated PDF backups.
--
-- Cost rules this implements: only the timestamp of the last successful backup
-- is stored (one row per merchant, no history, no PDF, no Storage bucket, no
-- upload). The PDF itself is built in the merchant's browser and never leaves
-- the device.
--
-- Why a separate table instead of a column on tenant_settings: authenticated
-- holds UPDATE on tenant_settings, so a merchant could clear a column there
-- from the browser and bypass the limit. tenant_backup_state grants SELECT only;
-- every write goes through the SECURITY DEFINER functions below.

create table if not exists public.tenant_backup_state (
  tenant_id uuid primary key references public.tenants (id) on delete cascade,
  last_backup_at timestamptz not null,
  updated_at timestamptz not null default now()
);

comment on table public.tenant_backup_state is
  'Timestamp of the last successful browser-generated PDF backup per merchant. Read-only for members; written only by claim_merchant_backup/release_merchant_backup.';

alter table public.tenant_backup_state enable row level security;
revoke all on public.tenant_backup_state from anon, authenticated;
grant select on public.tenant_backup_state to authenticated;

drop policy if exists "members can view their tenant backup state" on public.tenant_backup_state;
create policy "members can view their tenant backup state"
on public.tenant_backup_state for select to authenticated
using (tenant_id = public.current_tenant_id());

-- Current state for the settings page: last backup, when the window opens, and
-- the server clock so the countdown does not depend on the device clock.
create or replace function public.merchant_backup_status()
returns table (
  last_backup_at timestamptz,
  next_available_at timestamptz,
  server_now timestamptz
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_tenant uuid := public.current_tenant_id();
  v_last timestamptz;
begin
  if v_tenant is null then
    raise exception 'لا يوجد نشاط مرتبط بهذا الحساب.' using errcode = '42501';
  end if;

  select b.last_backup_at into v_last
  from public.tenant_backup_state b
  where b.tenant_id = v_tenant;

  return query
    select
      v_last,
      case when v_last is null then null::timestamptz else v_last + interval '24 hours' end,
      now();
end;
$$;

-- Claim the single backup slot of the current 24-hour window.
--
-- One statement does the check and the write, so two tabs, two devices or a
-- double click cannot both win: the loser's INSERT waits on the row lock,
-- re-checks the WHERE clause against the winner's committed row, updates
-- nothing, and therefore gets no RETURNING row (granted = false).
create or replace function public.claim_merchant_backup()
returns table (
  granted boolean,
  previous_last_backup_at timestamptz,
  last_backup_at timestamptz,
  next_available_at timestamptz,
  server_now timestamptz
)
language plpgsql
volatile
security definer
set search_path = public, auth
as $$
declare
  v_tenant uuid := public.current_tenant_id();
  v_now timestamptz := clock_timestamp();
  v_previous timestamptz;
  v_claimed timestamptz;
begin
  if v_tenant is null then
    raise exception 'لا يوجد نشاط مرتبط بهذا الحساب.' using errcode = '42501';
  end if;

  select b.last_backup_at into v_previous
  from public.tenant_backup_state b
  where b.tenant_id = v_tenant;

  insert into public.tenant_backup_state as b (tenant_id, last_backup_at, updated_at)
  values (v_tenant, v_now, v_now)
  on conflict (tenant_id) do update
    set last_backup_at = excluded.last_backup_at,
        updated_at = excluded.updated_at
    where b.last_backup_at <= excluded.last_backup_at - interval '24 hours'
  returning b.last_backup_at into v_claimed;

  if v_claimed is not null then
    return query select true, v_previous, v_claimed, v_claimed + interval '24 hours', v_now;
    return;
  end if;

  -- Lost the race (or the window is still closed): report the blocking stamp.
  select b.last_backup_at into v_previous
  from public.tenant_backup_state b
  where b.tenant_id = v_tenant;

  return query
    select false, v_previous, v_previous, v_previous + interval '24 hours', v_now;
end;
$$;

-- Give the window back when the PDF could not be produced or downloaded, so a
-- failed attempt is not recorded as a successful backup and does not cost the
-- merchant a day. Guarded on the claimed stamp so a stale release cannot
-- overwrite a newer claim.
create or replace function public.release_merchant_backup(
  p_claimed_at timestamptz,
  p_previous_last_backup_at timestamptz
)
returns boolean
language plpgsql
volatile
security definer
set search_path = public, auth
as $$
declare
  v_tenant uuid := public.current_tenant_id();
  v_rows integer := 0;
begin
  if v_tenant is null then
    raise exception 'لا يوجد نشاط مرتبط بهذا الحساب.' using errcode = '42501';
  end if;
  if p_claimed_at is null then
    return false;
  end if;

  if p_previous_last_backup_at is null then
    delete from public.tenant_backup_state b
    where b.tenant_id = v_tenant
      and b.last_backup_at = p_claimed_at;
  else
    update public.tenant_backup_state b
    set last_backup_at = p_previous_last_backup_at,
        updated_at = now()
    where b.tenant_id = v_tenant
      and b.last_backup_at = p_claimed_at;
  end if;

  get diagnostics v_rows = row_count;
  return v_rows > 0;
end;
$$;

revoke all on function public.merchant_backup_status() from public, anon;
revoke all on function public.claim_merchant_backup() from public, anon;
revoke all on function public.release_merchant_backup(timestamptz, timestamptz) from public, anon;

grant execute on function public.merchant_backup_status() to authenticated, service_role;
grant execute on function public.claim_merchant_backup() to authenticated, service_role;
grant execute on function public.release_merchant_backup(timestamptz, timestamptz) to authenticated, service_role;
