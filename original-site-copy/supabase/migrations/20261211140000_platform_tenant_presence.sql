-- Track merchant workspace presence without exposing member identities.
CREATE TABLE public.platform_tenant_presence (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  last_seen_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.platform_tenant_presence ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform owner reads merchant presence"
ON public.platform_tenant_presence
FOR SELECT TO authenticated
USING (public.is_owner());

REVOKE ALL ON TABLE public.platform_tenant_presence FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.platform_tenant_presence TO authenticated;

CREATE OR REPLACE FUNCTION public.record_tenant_presence()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $function$
DECLARE
  v_tenant_id uuid;
BEGIN
  v_tenant_id := public.current_tenant_id();
  IF v_tenant_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.tenants t
    WHERE t.id = v_tenant_id AND t.status IN ('active', 'trial')
  ) THEN
    RETURN;
  END IF;

  INSERT INTO public.platform_tenant_presence (tenant_id, last_seen_at)
  VALUES (v_tenant_id, now())
  ON CONFLICT (tenant_id)
  DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_tenant_presence() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_tenant_presence() TO authenticated;
