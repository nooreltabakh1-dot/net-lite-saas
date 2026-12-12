-- Resolve the one platform owner's legacy tenant so it is never counted as a merchant.
-- Require the canonical active owner membership; if it is missing or inconsistent,
-- return NULL so the platform UI fails closed instead of excluding the wrong tenant.
-- The result is available only to the authenticated platform owner.
CREATE OR REPLACE FUNCTION public.platform_owner_tenant_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
  SELECT tm.tenant_id
  FROM public.user_roles ur
  JOIN public.tenant_memberships tm ON tm.user_id = ur.user_id
  WHERE ur.user_id = auth.uid()
    AND ur.role = 'owner'
    AND tm.role = 'owner'
    AND tm.status = 'active'
  LIMIT 1
$function$;

REVOKE ALL ON FUNCTION public.platform_owner_tenant_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_owner_tenant_id() TO authenticated;
