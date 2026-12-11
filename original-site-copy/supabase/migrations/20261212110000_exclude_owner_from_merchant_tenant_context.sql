-- A platform owner must not inherit a merchant tenant context from the
-- legacy membership row. Platform-only workflows use the dedicated mapping.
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
    AND t.status = 'active'
  LIMIT 1
$function$;

CREATE OR REPLACE FUNCTION public.current_user_tenant_status()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
  SELECT t.status
  FROM public.tenant_memberships tm
  JOIN public.tenants t ON t.id = tm.tenant_id
  WHERE tm.user_id = auth.uid()
    AND NOT public.is_owner()
    AND tm.status = 'active'
  LIMIT 1
$function$;

-- The legacy backup importer is intentionally platform-owner-only. Preserve
-- that capability without making current_tenant_id() return a merchant scope.
DO $migration$
DECLARE
  v_definition text := pg_get_functiondef('public.import_backup_internal(jsonb)'::regprocedure);
  v_old text := 'tenant uuid := public.current_tenant_id();';
  v_new text := 'tenant uuid := public.platform_owner_tenant_id();';
BEGIN
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Expected backup importer tenant context was not found';
  END IF;
  v_definition := replace(v_definition, v_old, v_new);
  EXECUTE v_definition;
END;
$migration$;

COMMENT ON FUNCTION public.current_tenant_id() IS
  'Returns the active merchant tenant for merchant users only; platform owner context is resolved separately by platform_owner_tenant_id().';

COMMENT ON FUNCTION public.current_user_tenant_status() IS
  'Returns active merchant tenant status only; platform owner has no merchant tenant status.';
