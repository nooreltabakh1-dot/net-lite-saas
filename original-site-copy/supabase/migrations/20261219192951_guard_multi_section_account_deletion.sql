-- Never start the legacy user-wide deletion flow against an arbitrary section.
-- Until account-wide deletion is explicitly redesigned for multi-section users,
-- preserve the existing single-owner-membership contract and fail before
-- suspending a tenant or creating a resumable deletion job.
CREATE OR REPLACE FUNCTION public.begin_tenant_account_deletion(p_user_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_tenant_id uuid;
  v_job_id uuid;
  v_membership_count integer;
  v_active_owner_count integer;
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = p_user_id AND role = 'owner'
  ) THEN
    RAISE EXCEPTION 'Platform owner accounts cannot be deleted from merchant settings';
  END IF;

  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'A merchant account is required';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  SELECT id INTO v_job_id
  FROM public.tenant_account_deletion_jobs
  WHERE user_id = p_user_id AND status <> 'completed'
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;
  IF v_job_id IS NOT NULL THEN
    RETURN v_job_id;
  END IF;

  SELECT
    count(*),
    count(*) FILTER (WHERE role = 'owner' AND status = 'active')
  INTO v_membership_count, v_active_owner_count
  FROM public.tenant_memberships
  WHERE user_id = p_user_id;

  IF v_membership_count <> 1 OR v_active_owner_count <> 1 THEN
    RAISE EXCEPTION 'Account deletion requires exactly one active activity; multi-section account deletion is not yet supported';
  END IF;

  SELECT tenant_id INTO v_tenant_id
  FROM public.tenant_memberships
  WHERE user_id = p_user_id
    AND role = 'owner'
    AND status = 'active'
  LIMIT 1
  FOR UPDATE;

  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'Only an active tenant owner can start account deletion';
  END IF;

  UPDATE public.tenants
  SET status = 'suspended', updated_at = now()
  WHERE id = v_tenant_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Tenant not found'; END IF;

  INSERT INTO public.tenant_account_deletion_jobs(tenant_id, user_id)
  VALUES (v_tenant_id, p_user_id)
  RETURNING id INTO v_job_id;

  INSERT INTO public.tenant_account_deletion_storage_items(job_id, bucket_id, object_path)
  SELECT v_job_id, 'invoice-images', paths.path
  FROM (
    SELECT image_path AS path FROM public.invoices
    WHERE tenant_id = v_tenant_id AND image_path IS NOT NULL AND length(trim(image_path)) > 0
    UNION
    SELECT path FROM public.invoice_image_cleanup_queue
    WHERE tenant_id = v_tenant_id AND length(trim(path)) > 0
  ) paths
  ON CONFLICT (job_id, bucket_id, object_path) DO NOTHING;

  INSERT INTO public.tenant_account_deletion_storage_items(job_id, bucket_id, object_path)
  SELECT v_job_id, 'platform-subscription-proofs', proof_path
  FROM public.platform_subscription_requests
  WHERE tenant_id = v_tenant_id AND proof_path IS NOT NULL AND length(trim(proof_path)) > 0
  ON CONFLICT (job_id, bucket_id, object_path) DO NOTHING;

  RETURN v_job_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.begin_tenant_account_deletion(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_tenant_account_deletion(uuid) TO service_role;
