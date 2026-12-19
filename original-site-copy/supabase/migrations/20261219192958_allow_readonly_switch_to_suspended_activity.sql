-- Suspended activities remain selectable for read-only access and support intake.
-- Merchant write authorization remains denied by is_tenant_admin() and the
-- existing tenant write guards while the tenant status is suspended.
CREATE OR REPLACE FUNCTION public.set_current_tenant(p_tenant_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.tenant_memberships m
    JOIN public.tenants t ON t.id = m.tenant_id
    WHERE m.user_id = auth.uid()
      AND m.tenant_id = p_tenant_id
      AND m.status = 'active'
      AND t.status IN ('active', 'trial', 'suspended')
  ) THEN
    RAISE EXCEPTION 'You do not have access to this activity';
  END IF;

  INSERT INTO public.tenant_user_context(user_id, active_tenant_id, updated_at)
  VALUES (auth.uid(), p_tenant_id, now())
  ON CONFLICT (user_id) DO UPDATE
    SET active_tenant_id = EXCLUDED.active_tenant_id,
        updated_at = now();

  RETURN p_tenant_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_current_tenant(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_current_tenant(uuid) TO authenticated;
