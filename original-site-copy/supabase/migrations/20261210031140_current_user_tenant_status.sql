-- Expose only the signed-in user's own tenant status so suspended
-- tenant members can receive a clear suspension notice without restoring access.
CREATE OR REPLACE FUNCTION public.current_user_tenant_status()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT t.status
  FROM public.tenant_memberships tm
  JOIN public.tenants t ON t.id = tm.tenant_id
  WHERE tm.user_id = auth.uid()
    AND tm.status = 'active'
  LIMIT 1
$$;

REVOKE ALL ON FUNCTION public.current_user_tenant_status() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_user_tenant_status() TO authenticated;
