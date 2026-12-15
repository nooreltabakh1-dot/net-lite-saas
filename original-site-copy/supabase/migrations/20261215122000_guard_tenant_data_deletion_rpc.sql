-- Defense in depth: tenant data deletion is permitted only as the final
-- relational step of an existing resumable deletion job after Storage cleanup.
-- This prevents a service-role RPC call with an arbitrary user ID from
-- deleting any active merchant tenant outside the approved deletion flow.
CREATE OR REPLACE FUNCTION public.delete_tenant_account_data(p_user_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_tenant_id uuid;
  v_job_tenant_id uuid;
  v_membership_count integer;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'A merchant account is required';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = p_user_id AND role = 'owner'
  ) THEN
    RAISE EXCEPTION 'Platform owner accounts cannot be deleted from merchant settings';
  END IF;

  SELECT j.tenant_id
    INTO v_job_tenant_id
  FROM public.tenant_account_deletion_jobs j
  WHERE j.user_id = p_user_id
    AND j.status = 'storage_pending'
    AND NOT EXISTS (
      SELECT 1
      FROM public.tenant_account_deletion_storage_items si
      WHERE si.job_id = j.id
    )
  ORDER BY j.created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF v_job_tenant_id IS NULL THEN
    RAISE EXCEPTION 'A verified deletion job with completed Storage cleanup is required';
  END IF;

  SELECT count(*), min(tenant_id::text)::uuid
    INTO v_membership_count, v_tenant_id
  FROM public.tenant_memberships
  WHERE user_id = p_user_id
    AND role = 'owner'
    AND status = 'active';

  IF v_membership_count <> 1 OR v_tenant_id IS DISTINCT FROM v_job_tenant_id THEN
    RAISE EXCEPTION 'The deletion job does not match one active tenant owner membership';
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

REVOKE ALL ON FUNCTION public.delete_tenant_account_data(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_tenant_account_data(uuid) TO service_role;
