-- Evaluate the maintenance switch once per statement (InitPlan) rather than
-- probing it through a PL/pgSQL helper for every row.
CREATE OR REPLACE FUNCTION public.platform_maintenance_enabled()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT COALESCE(
    (SELECT s.enabled
     FROM public.platform_maintenance_settings s
     WHERE s.id = true),
    false
  )
$$;

REVOKE ALL ON FUNCTION public.platform_maintenance_enabled() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.platform_maintenance_enabled() TO authenticated, service_role;

-- Rebuild every maintenance gate discovered from the catalogue. The original
-- policy shape determines which tenant-resolution helper remains in use.
DO $$
DECLARE
  r record;
  v_predicate text;
BEGIN
  FOR r IN
    SELECT schemaname, tablename, qual, with_check
    FROM pg_policies
    WHERE policyname = 'net_lite_maintenance_gate'
  LOOP
    IF r.tablename = 'tenants' AND r.schemaname = 'public' THEN
      v_predicate :=
        'NOT (SELECT public.platform_maintenance_enabled()) OR public.platform_maintenance_allows_tenant(id)';
    ELSIF COALESCE(r.qual, '') LIKE '%is_platform_maintenance_allowed%' THEN
      v_predicate :=
        'NOT (SELECT public.platform_maintenance_enabled()) OR public.is_platform_maintenance_allowed()';
    ELSE
      v_predicate :=
        'NOT (SELECT public.platform_maintenance_enabled()) OR public.platform_maintenance_allows_tenant(tenant_id)';
    END IF;

    EXECUTE format(
      'DROP POLICY %I ON %I.%I',
      'net_lite_maintenance_gate',
      r.schemaname,
      r.tablename
    );

    EXECUTE format(
      'CREATE POLICY %I ON %I.%I AS RESTRICTIVE FOR ALL TO authenticated USING (%s) WITH CHECK (%s)',
      'net_lite_maintenance_gate',
      r.schemaname,
      r.tablename,
      v_predicate,
      v_predicate
    );
  END LOOP;
END;
$$;

-- All row-level write guards share one trigger function. Replacing that
-- function updates every attached trigger; enumerate the catalogue entries
-- here and fail loudly if any same-named trigger points elsewhere.
DO $$
DECLARE
  r record;
  v_guard_oid oid := 'public.prevent_maintenance_tenant_writes()'::regprocedure;
BEGIN
  FOR r IN
    SELECT n.nspname, c.relname, t.tgname, t.tgfoid
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE t.tgname = 'net_lite_maintenance_write_guard'
      AND NOT t.tgisinternal
  LOOP
    IF r.tgfoid <> v_guard_oid THEN
      RAISE EXCEPTION
        'Unexpected function on %.%.%',
        r.nspname, r.relname, r.tgname;
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_maintenance_tenant_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_old_tenant_id uuid;
  v_new_tenant_id uuid;
BEGIN
  -- Maintenance is normally disabled. Avoid auth and tenant probes entirely
  -- for the common case; the row trigger returns immediately.
  IF NOT (SELECT public.platform_maintenance_enabled()) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF auth.role() = 'service_role' OR public.is_platform_owner_verified() THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    v_old_tenant_id := NULLIF(to_jsonb(OLD) ->> 'tenant_id', '')::uuid;
    IF NOT public.platform_maintenance_allows_tenant(v_old_tenant_id) THEN
      RAISE EXCEPTION 'الموقع تحت التحديث. حاول مرة أخرى لاحقًا.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    v_new_tenant_id := NULLIF(to_jsonb(NEW) ->> 'tenant_id', '')::uuid;
    IF NOT public.platform_maintenance_allows_tenant(v_new_tenant_id) THEN
      RAISE EXCEPTION 'الموقع تحت التحديث. حاول مرة أخرى لاحقًا.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

NOTIFY pgrst, 'reload schema';
