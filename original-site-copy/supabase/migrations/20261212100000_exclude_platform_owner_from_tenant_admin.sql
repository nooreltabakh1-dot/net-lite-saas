-- A platform owner is a platform principal, never a merchant tenant administrator.
-- Keep the legacy owner membership for platform-only ownership/migration tasks,
-- but do not let it satisfy merchant authorization checks.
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
        AND t.status = 'active'
    )
$function$;

COMMENT ON FUNCTION public.is_tenant_admin() IS
  'True only for an active merchant tenant owner/admin. The single platform owner is excluded even if a legacy tenant membership remains.';
