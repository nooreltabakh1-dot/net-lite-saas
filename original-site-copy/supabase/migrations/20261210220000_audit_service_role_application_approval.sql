-- Record service-role onboarding writes with a server-verified platform owner.
-- The function is executable only by service_role and independently verifies the actor.
CREATE OR REPLACE FUNCTION public.record_platform_application_approval(
  p_actor_user_id uuid,
  p_application_id uuid,
  p_tenant_id uuid,
  p_merchant_user_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_actor_user_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.user_roles
    WHERE user_id = p_actor_user_id
      AND role = 'owner'
  ) THEN
    RAISE EXCEPTION 'A verified platform owner is required';
  END IF;

  INSERT INTO public.platform_audit_log (
    actor_user_id, action, entity_table, entity_id, old_status, new_status
  ) VALUES
    (p_actor_user_id, 'UPDATE', 'tenant_applications', p_application_id::text, 'inviting', 'approved'),
    (p_actor_user_id, 'INSERT', 'tenants', p_tenant_id::text, NULL, 'active'),
    (p_actor_user_id, 'INSERT', 'tenant_memberships', p_merchant_user_id::text, NULL, 'active');
END;
$$;

REVOKE ALL ON FUNCTION public.record_platform_application_approval(uuid, uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_platform_application_approval(uuid, uuid, uuid, uuid)
  TO service_role;
