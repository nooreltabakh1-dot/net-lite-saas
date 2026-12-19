-- Require a verified TOTP factor for section-request approval/rejection.
-- AAL2 alone can be satisfied by a non-TOTP second factor; match the platform
-- owner's existing linked-account security gate.
CREATE OR REPLACE FUNCTION public.review_tenant_section_request(
  p_request_id uuid,
  p_approve boolean,
  p_admin_note text DEFAULT ''
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $function$
DECLARE
  v_request public.tenant_section_requests%ROWTYPE;
  v_tenant_id uuid;
  v_slug text;
  v_membership_count integer;
  v_source_membership_count integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_owner() THEN
    RAISE EXCEPTION 'Platform owner permission required';
  END IF;

  IF coalesce(auth.jwt() ->> 'aal', 'aal1') <> 'aal2'
     OR NOT EXISTS (
       SELECT 1
       FROM jsonb_array_elements(COALESCE(auth.jwt() -> 'amr', '[]'::jsonb)) AS auth_methods(method_claim)
       WHERE method_claim ->> 'method' = 'totp'
     )
     OR NOT EXISTS (
       SELECT 1
       FROM auth.mfa_factors factor
       WHERE factor.user_id = auth.uid()
         AND factor.factor_type = 'totp'
         AND factor.status = 'verified'
     ) THEN
    RAISE EXCEPTION 'Verified TOTP MFA is required';
  END IF;

  SELECT * INTO v_request
  FROM public.tenant_section_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND OR v_request.status <> 'pending' THEN
    RAISE EXCEPTION 'Request not found or already reviewed';
  END IF;

  IF p_approve THEN
    SELECT count(*) INTO v_membership_count
    FROM public.tenant_memberships m
    WHERE m.user_id = v_request.user_id;

    SELECT count(*) INTO v_source_membership_count
    FROM public.tenant_memberships m
    JOIN public.tenants t ON t.id = m.tenant_id
    WHERE m.user_id = v_request.user_id
      AND m.tenant_id = v_request.source_tenant_id
      AND m.role = 'owner'
      AND m.status = 'active'
      AND t.status IN ('active', 'trial');

    IF v_membership_count <> 1 OR v_source_membership_count <> 1 THEN
      RAISE EXCEPTION 'The merchant must have exactly one active source activity before WE approval';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.tenant_account_deletion_jobs j
      WHERE j.user_id = v_request.user_id
        AND j.status <> 'completed'
    ) THEN
      RAISE EXCEPTION 'An account deletion is already in progress';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.tenant_memberships m
      JOIN public.tenants t ON t.id = m.tenant_id
      WHERE m.user_id = v_request.user_id
        AND m.status = 'active'
        AND t.slug LIKE 'we-%'
    ) THEN
      RAISE EXCEPTION 'WE section already exists for this account';
    END IF;

    v_slug := 'we-' || replace(gen_random_uuid()::text, '-', '');
    INSERT INTO public.tenants(name, slug, status)
    VALUES ('WE', v_slug, 'active')
    RETURNING id INTO v_tenant_id;

    INSERT INTO public.tenant_settings(tenant_id, business_name)
    VALUES (v_tenant_id, 'WE');

    UPDATE public.tenant_section_requests
    SET status = 'approved',
        admin_note = coalesce(p_admin_note, ''),
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        created_tenant_id = v_tenant_id,
        updated_at = now()
    WHERE id = p_request_id;

    INSERT INTO public.tenant_memberships(tenant_id, user_id, role, status)
    VALUES (v_tenant_id, v_request.user_id, 'owner', 'active');
  ELSE
    UPDATE public.tenant_section_requests
    SET status = 'rejected',
        admin_note = coalesce(p_admin_note, ''),
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        updated_at = now()
    WHERE id = p_request_id;
  END IF;

  RETURN v_tenant_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.review_tenant_section_request(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_tenant_section_request(uuid, boolean, text) TO authenticated;
