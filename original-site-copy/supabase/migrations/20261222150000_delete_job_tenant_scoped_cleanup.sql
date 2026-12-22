-- Delete exactly the tenant named by the deletion job, not "the account's tenant".
--
-- The previous definition resolved the tenant from the account's active owner
-- membership and refused to run unless the account had exactly one. That made
-- deleting a single section of a two-section account impossible, and the lookup
-- was a guess about which tenant the caller meant. The job already names its
-- tenant, so it is passed in, checked against the job, and checked against an
-- active owner membership for that same tenant.

CREATE OR REPLACE FUNCTION public.delete_tenant_account_data(p_user_id uuid, p_tenant_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_tenant_id uuid;
  v_job_tenant_id uuid;
BEGIN
  IF p_user_id IS NULL OR p_tenant_id IS NULL THEN
    RAISE EXCEPTION 'A merchant account and its tenant are required';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = p_user_id AND role = 'owner'
  ) THEN
    RAISE EXCEPTION 'Platform owner accounts cannot be deleted from merchant settings';
  END IF;

  -- The tenant comes from the deletion job itself, never from a guess at the
  -- account's membership: an account can own more than one activity.
  SELECT j.tenant_id
    INTO v_job_tenant_id
  FROM public.tenant_account_deletion_jobs j
  WHERE j.id = (
      SELECT j2.id
      FROM public.tenant_account_deletion_jobs j2
      WHERE j2.user_id = p_user_id
        AND j2.tenant_id = p_tenant_id
        AND j2.status = 'storage_pending'
        AND NOT EXISTS (
          SELECT 1 FROM public.tenant_account_deletion_storage_items si
          WHERE si.job_id = j2.id
        )
      ORDER BY j2.created_at DESC
      LIMIT 1
    )
  FOR UPDATE;

  IF v_job_tenant_id IS NULL OR v_job_tenant_id IS DISTINCT FROM p_tenant_id THEN
    RAISE EXCEPTION 'A verified deletion job for this tenant with completed Storage cleanup is required';
  END IF;

  SELECT tenant_id
    INTO v_tenant_id
  FROM public.tenant_memberships
  WHERE user_id = p_user_id
    AND tenant_id = p_tenant_id
    AND role = 'owner'
    AND status = 'active';

  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'The account is not an active owner of the tenant being deleted';
  END IF;

  DELETE FROM public.invoice_image_cleanup_queue WHERE tenant_id = v_tenant_id;
  DELETE FROM public.assistant_recipients WHERE tenant_id = v_tenant_id;
  DELETE FROM public.invoice_skips WHERE tenant_id = v_tenant_id;
  DELETE FROM public.package_history WHERE tenant_id = v_tenant_id;
  DELETE FROM public.invoices WHERE tenant_id = v_tenant_id;
  DELETE FROM public.whatsapp_booking_send_claims WHERE tenant_id = v_tenant_id;
  DELETE FROM public.assistant_actions WHERE tenant_id = v_tenant_id;
  DELETE FROM public.assistant_settings WHERE tenant_id = v_tenant_id;
  DELETE FROM public.subscriptions WHERE tenant_id = v_tenant_id;
  DELETE FROM public.customers WHERE tenant_id = v_tenant_id;
  DELETE FROM public.packages WHERE tenant_id = v_tenant_id;
  DELETE FROM public.family_groups WHERE tenant_id = v_tenant_id;

  DELETE FROM public.tenant_applications
  WHERE id IN (
    SELECT application_id
    FROM public.tenant_application_onboarding
    WHERE tenant_id = v_tenant_id
  );

  DELETE FROM public.tenants WHERE id = v_tenant_id;
  RETURN v_tenant_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.delete_tenant_account_data(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_tenant_account_data(uuid, uuid) TO service_role;


-- Thread the job's tenant through the finalizer.

-- Thread the job's tenant through the finalizer.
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
    perform public.delete_tenant_account_data(v_job.user_id, v_job.tenant_id);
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

-- No caller may fall back to the guessing single-argument form; the old
-- single-argument definition would delete whichever tenant it guessed.
DROP FUNCTION IF EXISTS public.delete_tenant_account_data(uuid);
