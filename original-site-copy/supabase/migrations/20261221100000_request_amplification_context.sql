-- Consolidate authenticated merchant shell context and maintenance checks.

CREATE OR REPLACE FUNCTION public.current_user_tenant_context()
RETURNS TABLE(
  current_tenant_id uuid,
  current_user_tenant_status text,
  current_user_tenant_suspension_reason text,
  current_user_tenant_deletion_status text,
  is_tenant_admin boolean,
  tenant_slug text
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_tenant_id uuid;
  v_tenant_slug text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  v_tenant_id := public.current_tenant_id();
  IF v_tenant_id IS NULL THEN
    RETURN QUERY
    SELECT NULL::uuid, NULL::text, NULL::text,
           public.current_user_tenant_deletion_status(),
           false, NULL::text;
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.tenant_memberships tm
    WHERE tm.tenant_id = v_tenant_id
      AND tm.user_id = auth.uid()
      AND tm.status = 'active'
  ) THEN
    RAISE EXCEPTION 'Tenant scope mismatch' USING ERRCODE = '42501';
  END IF;

  SELECT t.slug INTO v_tenant_slug
  FROM public.tenants t
  WHERE t.id = v_tenant_id;
  IF v_tenant_slug IS NULL THEN
    RAISE EXCEPTION 'Tenant context unavailable' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    v_tenant_id,
    public.current_user_tenant_status(),
    public.current_user_tenant_suspension_reason(),
    public.current_user_tenant_deletion_status(),
    public.is_tenant_admin(),
    v_tenant_slug;
END;
$function$;

REVOKE ALL ON FUNCTION public.current_user_tenant_context() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_tenant_context() TO authenticated;

CREATE OR REPLACE FUNCTION public.get_platform_maintenance_context()
RETURNS TABLE(enabled boolean, message text, allowed boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
  SELECT
    COALESCE(s.enabled, false),
    COALESCE(
      NULLIF(btrim(s.message), ''),
      'الموقع تحت التحديث. نعمل حاليًا على تحديث وتطوير منصة نت لايت لتحسين تجربتك. نرجو المحاولة مرة أخرى لاحقًا. شكرًا لصبرك وثقتك في Net Lite.'
    ),
    CASE
      WHEN NOT COALESCE(s.enabled, false) THEN true
      ELSE public.platform_maintenance_allows_tenant(public.current_tenant_id())
    END
  FROM (SELECT true AS id) seed
  LEFT JOIN public.platform_maintenance_settings s ON s.id = seed.id;
$function$;

REVOKE ALL ON FUNCTION public.get_platform_maintenance_context() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_platform_maintenance_context() TO anon, authenticated, service_role;
