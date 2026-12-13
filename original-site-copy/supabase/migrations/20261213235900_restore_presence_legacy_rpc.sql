DROP FUNCTION IF EXISTS public.record_tenant_presence(text);

CREATE OR REPLACE FUNCTION public.record_tenant_presence(p_current_path text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_tenant_id uuid;
  v_path text;
BEGIN
  v_tenant_id := public.current_tenant_id();
  IF v_tenant_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.tenants t
    WHERE t.id = v_tenant_id AND t.status IN ('active', 'trial')
  ) THEN
    RETURN;
  END IF;

  v_path := CASE
    WHEN p_current_path IN (
      '/dashboard', '/customers', '/groups', '/bookings', '/renewals',
      '/debts', '/archive', '/packages', '/search', '/settings'
    ) THEN p_current_path
    ELSE '/other'
  END;

  INSERT INTO public.platform_tenant_presence (tenant_id, last_seen_at, current_path)
  VALUES (v_tenant_id, now(), v_path)
  ON CONFLICT (tenant_id)
  DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at,
                current_path = EXCLUDED.current_path;
END;
$function$;

-- Backward-compatible wrapper for already-deployed app versions.
CREATE OR REPLACE FUNCTION public.record_tenant_presence()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
  SELECT public.record_tenant_presence(NULL::text);
$function$;

REVOKE ALL ON FUNCTION public.record_tenant_presence(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_tenant_presence() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_tenant_presence(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_tenant_presence() TO authenticated;