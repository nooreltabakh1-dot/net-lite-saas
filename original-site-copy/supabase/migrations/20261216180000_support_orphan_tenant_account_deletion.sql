-- Support safe, resumable deletion of platform-managed tenants that have no owner membership.
-- Existing merchant self-service deletion remains on begin_tenant_account_deletion(uuid).

alter table public.tenant_account_deletion_jobs
  alter column user_id drop not null;

create unique index if not exists tenant_account_deletion_one_open_job_per_tenant
  on public.tenant_account_deletion_jobs(tenant_id)
  where status <> 'completed';

create or replace function public.begin_tenant_account_deletion_for_tenant(
  p_tenant_id uuid,
  p_user_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_job_id uuid;
    v_test_tenant_id uuid;
  v_active_owner_count integer;
  v_matching_owner_count integer;
begin
  if p_tenant_id is null then
    raise exception 'A tenant is required';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_tenant_id::text, 0));

  -- Return the existing durable job first. The tenant row may already have
  -- been deleted when the owner resumes the final Auth cleanup.
  select id into v_job_id
  from public.tenant_account_deletion_jobs
  where tenant_id = p_tenant_id and status <> 'completed'
  order by created_at desc
  limit 1
  for update;

  if v_job_id is not null then
    return v_job_id;
  end if;

  select test_tenant_id
    into v_test_tenant_id
  from public.platform_release_settings
  where id = true;

  if p_tenant_id = v_test_tenant_id or exists (
    select 1
    from public.tenant_memberships tm
    join public.user_roles ur on ur.user_id = tm.user_id and ur.role = 'owner'
    where tm.tenant_id = p_tenant_id
      and tm.role = 'owner'
      and tm.status = 'active'
  ) then
    raise exception 'Platform owner and test tenants cannot be deleted';
  end if;

  -- Lock the tenant row to wait for in-flight tenant writes before snapshotting
  -- Storage objects and suspending access.
  perform 1 from public.tenants where id = p_tenant_id for update;
  if not found then
    raise exception 'Tenant not found';
  end if;

  if p_user_id is not null then
    if exists (
      select 1 from public.user_roles
      where user_id = p_user_id and role = 'owner'
    ) then
      raise exception 'Platform owner accounts cannot be deleted';
    end if;

    select
      count(*) filter (where role = 'owner' and status = 'active'),
      count(*) filter (where user_id = p_user_id and role = 'owner' and status = 'active')
    into v_active_owner_count, v_matching_owner_count
    from public.tenant_memberships
    where tenant_id = p_tenant_id;

    if v_active_owner_count <> 1 or v_matching_owner_count <> 1 then
      raise exception 'The target must have exactly one matching active tenant owner';
    end if;

    if exists (
      select 1 from public.tenant_account_deletion_jobs
      where user_id = p_user_id
        and tenant_id <> p_tenant_id
        and status <> 'completed'
    ) then
      raise exception 'This account already has an open deletion job for another tenant';
    end if;
  else
    -- A NULL user_id is reserved for genuinely orphaned tenants. Do not use
    -- another tenant's account as a substitute for a missing membership.
    if exists (
      select 1 from public.tenant_memberships
      where tenant_id = p_tenant_id
    ) then
      raise exception 'Tenant memberships exist; an explicit owner identity is required';
    end if;
  end if;

  update public.tenants
  set status = 'suspended', updated_at = now()
  where id = p_tenant_id;

  insert into public.tenant_account_deletion_jobs(tenant_id, user_id)
  values (p_tenant_id, p_user_id)
  returning id into v_job_id;

  insert into public.tenant_account_deletion_storage_items(job_id, bucket_id, object_path)
  select v_job_id, 'invoice-images', paths.path
  from (
    select image_path as path
    from public.invoices
    where tenant_id = p_tenant_id
      and image_path is not null
      and length(trim(image_path)) > 0
    union
    select path
    from public.invoice_image_cleanup_queue
    where tenant_id = p_tenant_id
      and length(trim(path)) > 0
  ) paths
  on conflict (job_id, bucket_id, object_path) do nothing;

  insert into public.tenant_account_deletion_storage_items(job_id, bucket_id, object_path)
  select v_job_id, 'platform-subscription-proofs', proof_path
  from public.platform_subscription_requests
  where tenant_id = p_tenant_id
    and proof_path is not null
    and length(trim(proof_path)) > 0
  on conflict (job_id, bucket_id, object_path) do nothing;

  return v_job_id;
end;
$function$;

revoke all on function public.begin_tenant_account_deletion_for_tenant(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.begin_tenant_account_deletion_for_tenant(uuid, uuid)
  to service_role;

create or replace function public.finalize_tenant_account_deletion_data(p_job_id uuid)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_job public.tenant_account_deletion_jobs%rowtype;
  v_application_id uuid;
  v_application_count integer := 0;
  v_tenant_created_at timestamptz;
  v_tenant_business_name text;
  v_active_owner_count integer := 0;
  v_matching_owner_count integer := 0;
  v_return_user_id uuid;
begin
  select * into v_job
  from public.tenant_account_deletion_jobs
  where id = p_job_id
  for update;

  if not found then
    raise exception 'Deletion job not found';
  end if;

  if v_job.status = 'completed' or v_job.status = 'auth_pending' then
    if v_job.user_id is not null and exists (
      select 1 from public.tenant_memberships
      where user_id = v_job.user_id
    ) then
      return null;
    end if;
    return v_job.user_id;
  end if;

  if exists (
    select 1 from public.tenant_account_deletion_storage_items
    where job_id = p_job_id
  ) then
    raise exception 'Storage cleanup is not complete';
  end if;

  if v_job.user_id is not null then
    if exists (
      select 1 from public.user_roles
      where user_id = v_job.user_id and role = 'owner'
    ) then
      raise exception 'Platform owner accounts cannot be deleted';
    end if;

    select
      count(*) filter (where role = 'owner' and status = 'active'),
      count(*) filter (where user_id = v_job.user_id and role = 'owner' and status = 'active')
    into v_active_owner_count, v_matching_owner_count
    from public.tenant_memberships
    where tenant_id = v_job.tenant_id;

    if v_active_owner_count <> 1 or v_matching_owner_count <> 1 then
      raise exception 'The deletion job does not match exactly one active tenant owner';
    end if;

    -- The storage snapshot was captured before relational cleanup. Suppress
    -- invoice-delete triggers from recreating cleanup-queue/skip rows while the
    -- tenant is being permanently removed.
    perform set_config('app.invoice_retention_cleanup', 'on', true);
    perform public.delete_tenant_account_data(v_job.user_id);
    perform set_config('app.invoice_retention_cleanup', 'off', true);

    if not exists (
      select 1 from public.tenant_memberships
      where user_id = v_job.user_id
    ) then
      v_return_user_id := v_job.user_id;
    end if;

    update public.tenant_account_deletion_jobs
    set status = 'auth_pending',
        data_deleted_at = now(),
        updated_at = now(),
        last_error = null
    where id = p_job_id;

    return v_return_user_id;
  else
    if exists (
      select 1 from public.tenant_memberships
      where tenant_id = v_job.tenant_id
    ) then
      raise exception 'Orphan tenant acquired a membership before finalization';
    end if;
  end if;

  select t.created_at, coalesce(nullif(ts.business_name, ''), t.name)
    into v_tenant_created_at, v_tenant_business_name
  from public.tenants t
  left join public.tenant_settings ts on ts.tenant_id = t.id
  where t.id = v_job.tenant_id
  for update of t;

  if not found then
    raise exception 'Tenant not found before relational cleanup';
  end if;

  -- Prefer the exact onboarding relation. Legacy applications without an
  -- onboarding row are matched only when exactly one approved application
  -- has the same business name and was reviewed within two minutes of the
  -- tenant creation timestamp. Ambiguous matches are deliberately retained.
  select count(*), (array_agg(application_id))[1]
    into v_application_count, v_application_id
  from public.tenant_application_onboarding
  where tenant_id = v_job.tenant_id;

  if v_application_count > 1 then
    raise exception 'Multiple onboarding applications match the tenant';
  elsif v_application_count = 0 then
    select count(*), (array_agg(a.id))[1]
      into v_application_count, v_application_id
    from public.tenant_applications a
    where a.business_name = v_tenant_business_name
      and a.status = 'approved'
      and a.reviewed_at between v_tenant_created_at - interval '2 minutes'
                            and v_tenant_created_at + interval '2 minutes'
      and not exists (
        select 1
        from public.platform_release_settings prs
        where prs.id = true and prs.test_application_id = a.id
      );

    if v_application_count <> 1 then
      v_application_id := null;
    end if;
  end if;

  -- Storage objects were snapshotted before this phase. Prevent invoice
  -- delete triggers from recreating queue/skip rows during tenant removal.
  perform set_config('app.invoice_retention_cleanup', 'on', true);
  delete from public.invoice_image_cleanup_queue where tenant_id = v_job.tenant_id;
  delete from public.assistant_recipients where tenant_id = v_job.tenant_id;
  delete from public.invoice_skips where tenant_id = v_job.tenant_id;
  delete from public.package_history where tenant_id = v_job.tenant_id;
  delete from public.invoices where tenant_id = v_job.tenant_id;
  delete from public.whatsapp_booking_send_claims where tenant_id = v_job.tenant_id;
  perform set_config('app.invoice_retention_cleanup', 'off', true);
  delete from public.assistant_actions where tenant_id = v_job.tenant_id;
  delete from public.assistant_settings where tenant_id = v_job.tenant_id;
  delete from public.subscriptions where tenant_id = v_job.tenant_id;
  delete from public.customers where tenant_id = v_job.tenant_id;
  delete from public.packages where tenant_id = v_job.tenant_id;
  delete from public.family_groups where tenant_id = v_job.tenant_id;

  if v_application_id is not null then
    delete from public.tenant_applications where id = v_application_id;
  end if;

  -- Remove any legacy onboarding mapping even when its application record is
  -- ambiguous and intentionally retained for manual review.
  delete from public.tenant_application_onboarding
  where tenant_id = v_job.tenant_id;

  -- Other tenant-owned records (settings, notifications, WhatsApp sessions,
  -- presence, subscription history and memberships) are removed by their
  -- existing tenant_id foreign keys with ON DELETE CASCADE.
  delete from public.tenants where id = v_job.tenant_id;
  if not found then
    raise exception 'Tenant relational cleanup did not remove the target tenant';
  end if;

  -- Orphan jobs deliberately have no Auth identity to remove.
  update public.tenant_account_deletion_jobs
  set status = 'auth_pending',
      data_deleted_at = now(),
      updated_at = now(),
      last_error = null
  where id = p_job_id;

  return v_return_user_id;
end;
$function$;

revoke all on function public.finalize_tenant_account_deletion_data(uuid)
  from public, anon, authenticated;
grant execute on function public.finalize_tenant_account_deletion_data(uuid)
  to service_role;


-- Preserve tenant ownership when invoice deletion is performed by a service-role
-- cleanup. current_tenant_id() is NULL in that context, but tenant_id is required.
create or replace function public.invoices_remember_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  -- A user-requested deletion of a period invoice must prevent automatic
  -- regeneration for that same period while the subscription still exists.
  if current_setting('app.invoice_retention_cleanup', true) is distinct from 'on'
     and old.subscription_id is not null
     and old.billing_period is not null
     and exists (select 1 from public.subscriptions where id = old.subscription_id) then
    insert into public.invoice_skips(tenant_id, subscription_id, billing_period)
    values (old.tenant_id, old.subscription_id, old.billing_period)
    on conflict do nothing;
  end if;

  -- Retention cleanup has its own queue insert. All other deletion paths
  -- enqueue here so Storage failures never orphan an image permanently.
  if current_setting('app.invoice_retention_cleanup', true) is distinct from 'on'
     and old.image_path is not null
     and old.image_path <> '' then
    insert into public.invoice_image_cleanup_queue (tenant_id, path)
    values (old.tenant_id, old.image_path);
  end if;

  return old;
end;
$function$;
