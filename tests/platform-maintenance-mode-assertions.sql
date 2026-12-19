\set ON_ERROR_STOP on

DO $$
DECLARE
  tenant_scoped_tables integer;
  maintenance_policies integer;
  maintenance_triggers integer;
  storage_policy_count integer;
  maintenance_enabled boolean;
BEGIN
  SELECT count(DISTINCT c.relname)
  INTO tenant_scoped_tables
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = c.oid
  WHERE n.nspname = 'public'
    AND c.relkind = 'r'
    AND a.attname = 'tenant_id'
    AND a.attnum > 0
    AND NOT a.attisdropped;

  SELECT count(*)
  INTO maintenance_policies
  FROM pg_policies
  WHERE schemaname = 'public'
    AND policyname = 'net_lite_maintenance_gate'
    AND permissive = 'RESTRICTIVE';

  IF maintenance_policies <> tenant_scoped_tables + 6 THEN
    RAISE EXCEPTION 'Expected % restrictive policies for tenant tables, tenants and account-level tables, found %',
      tenant_scoped_tables + 6, maintenance_policies;
  END IF;

  SELECT count(*)
  INTO maintenance_triggers
  FROM pg_trigger
  WHERE NOT tgisinternal
    AND tgname = 'net_lite_maintenance_write_guard';

  IF maintenance_triggers <> tenant_scoped_tables THEN
    RAISE EXCEPTION 'Expected % maintenance write guards, found %',
      tenant_scoped_tables, maintenance_triggers;
  END IF;

  SELECT count(*)
  INTO storage_policy_count
  FROM pg_policies
  WHERE schemaname = 'storage'
    AND tablename = 'objects'
    AND policyname = 'net_lite_maintenance_gate'
    AND permissive = 'RESTRICTIVE';

  IF storage_policy_count <> 1 THEN
    RAISE EXCEPTION 'Storage maintenance policy is missing or duplicated';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE NOT tgisinternal
      AND tgname = 'net_lite_maintenance_account_link_guard'
  ) THEN
    RAISE EXCEPTION 'Account-link maintenance trigger is missing';
  END IF;

  SELECT enabled
  INTO maintenance_enabled
  FROM public.platform_maintenance_settings
  WHERE id = true;

  IF maintenance_enabled IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Maintenance must be disabled by default';
  END IF;

  IF public.platform_maintenance_allows_tenant_for_user(
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222'
  ) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Merchant account operations should remain available while maintenance is disabled';
  END IF;
END;
$;

-- Public status exposes only the switch and message, never tenant exceptions.
SET ROLE anon;
SELECT enabled, message
FROM public.get_platform_maintenance_status();
RESET ROLE;

-- Background/service-role execution without an end-user JWT must remain allowed.
UPDATE public.platform_maintenance_settings
SET enabled = true
WHERE id = true;

DO $
BEGIN
  IF public.platform_maintenance_allows_tenant(NULL) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Service/background execution must not be paused by maintenance mode';
  END IF;

  IF public.platform_maintenance_allows_tenant_for_user(
    '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222'
  ) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Non-exempt merchant deletion must be blocked during maintenance';
  END IF;
END;
$;

-- An authenticated non-owner without an active tenant exception must not pass.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
DO $$
BEGIN
  IF public.is_platform_maintenance_allowed() IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'An unauthenticated tenant context must fail closed during maintenance';
  END IF;
END;
$$;
RESET ROLE;

-- Restore the isolated test database to its default state.
UPDATE public.platform_maintenance_settings
SET enabled = false
WHERE id = true;
