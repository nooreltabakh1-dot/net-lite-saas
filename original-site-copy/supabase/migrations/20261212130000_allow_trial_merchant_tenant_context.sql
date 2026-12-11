-- Trial workspaces are usable merchant workspaces and should receive the
-- same tenant context and presence tracking as active workspaces.
-- Suspended/cancelled workspaces remain blocked, and the platform owner
-- remains excluded regardless of its legacy membership.
CREATE OR REPLACE FUNCTION public.current_tenant_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
  SELECT tm.tenant_id
  FROM public.tenant_memberships tm
  JOIN public.tenants t ON t.id = tm.tenant_id
  WHERE tm.user_id = auth.uid()
    AND NOT public.is_owner()
    AND tm.status = 'active'
    AND t.status IN ('active', 'trial')
  LIMIT 1
$function$;

COMMENT ON FUNCTION public.current_tenant_id() IS
  'Returns the active or trial merchant tenant for merchant users only; suspended/cancelled tenants and the platform owner have no merchant tenant context.';
