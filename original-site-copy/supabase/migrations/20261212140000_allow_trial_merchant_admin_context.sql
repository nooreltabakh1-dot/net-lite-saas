-- Trial workspaces are usable merchant workspaces; keep the tenant-admin
-- authorization helper aligned with current_tenant_id() and presence tracking.
-- The platform owner remains excluded by the explicit is_owner() guard.
CREATE OR REPLACE FUNCTION public.is_tenant_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, auth
AS $function$
  SELECT NOT public.is_owner()
    AND EXISTS (
      SELECT 1
      FROM public.tenant_memberships tm
      JOIN public.tenants t ON t.id = tm.tenant_id
      WHERE tm.user_id = auth.uid()
        AND tm.status = 'active'
        AND tm.role IN ('owner', 'admin')
        AND t.status IN ('active', 'trial')
    )
$function$;

COMMENT ON FUNCTION public.is_tenant_admin() IS
  'True only for an active merchant membership with owner/admin role in an active or trial tenant. The single platform owner is always excluded.';
