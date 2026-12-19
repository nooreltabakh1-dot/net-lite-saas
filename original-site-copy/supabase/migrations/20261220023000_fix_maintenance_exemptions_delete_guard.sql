-- Keep the maintenance exemption replacement compatible with the
-- project's DELETE-with-WHERE safety guard.
CREATE OR REPLACE FUNCTION public.set_platform_maintenance(
  p_enabled boolean,
  p_message text,
  p_exempt_tenant_ids uuid[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_owner_tenant_id uuid;
  v_ids uuid[];
BEGIN
  IF NOT public.is_platform_owner_verified() THEN
    RAISE EXCEPTION 'Platform owner access required' USING ERRCODE = '42501';
  END IF;

  IF p_message IS NULL OR length(btrim(p_message)) < 10 OR length(btrim(p_message)) > 500 THEN
    RAISE EXCEPTION 'Maintenance message must be between 10 and 500 characters' USING ERRCODE = '22023';
  END IF;

  v_ids := ARRAY(
    SELECT DISTINCT requested.id
    FROM unnest(COALESCE(p_exempt_tenant_ids, ARRAY[]::uuid[])) AS requested(id)
    WHERE requested.id IS NOT NULL
  );

  IF cardinality(v_ids) > 500 THEN
    RAISE EXCEPTION 'Too many maintenance exemptions' USING ERRCODE = '22023';
  END IF;

  v_owner_tenant_id := public.platform_owner_tenant_id();
  IF v_owner_tenant_id IS NOT NULL AND v_owner_tenant_id = ANY(v_ids) THEN
    RAISE EXCEPTION 'The platform owner tenant cannot be exempted as a merchant' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(v_ids) AS requested(id)
    LEFT JOIN public.tenants t ON t.id = requested.id
    WHERE t.id IS NULL
  ) THEN
    RAISE EXCEPTION 'One or more selected merchants do not exist' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.platform_maintenance_settings (id, enabled, message, updated_at, updated_by)
  VALUES (true, COALESCE(p_enabled, false), btrim(p_message), now(), auth.uid())
  ON CONFLICT (id) DO UPDATE
  SET enabled = EXCLUDED.enabled,
      message = EXCLUDED.message,
      updated_at = EXCLUDED.updated_at,
      updated_by = EXCLUDED.updated_by;

  -- tenant_id is the primary key and is NOT NULL; the explicit predicate
  -- satisfies the database DELETE safety guard while clearing old selections.
  DELETE FROM public.platform_maintenance_exemptions
  WHERE tenant_id IS NOT NULL;

  INSERT INTO public.platform_maintenance_exemptions (tenant_id, created_by)
  SELECT requested.id, auth.uid()
  FROM unnest(v_ids) AS requested(id);
END;
$$;

REVOKE ALL ON FUNCTION public.set_platform_maintenance(boolean, text, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_platform_maintenance(boolean, text, uuid[]) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
