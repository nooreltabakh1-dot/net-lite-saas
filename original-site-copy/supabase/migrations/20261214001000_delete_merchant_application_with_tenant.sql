CREATE OR REPLACE FUNCTION public.delete_tenant_account_data(p_user_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_tenant_id uuid;
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = p_user_id AND role = 'owner'
  ) THEN
    RAISE EXCEPTION 'Platform owner accounts cannot be deleted from merchant settings';
  END IF;

  SELECT tenant_id INTO v_tenant_id
  FROM public.tenant_memberships
  WHERE user_id = p_user_id AND role = 'owner' AND status = 'active';

  IF v_tenant_id IS NULL THEN
    RAISE EXCEPTION 'Only an active tenant owner can delete this account';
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

  -- Remove the original application record and its pending application Push
  -- subscriptions too; these contain the merchant's contact details.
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