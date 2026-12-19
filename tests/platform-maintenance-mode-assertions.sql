\set ON_ERROR_STOP on

DO $$
DECLARE
  tenant_scoped_tables integer;
  maintenance_policies integer;
  maintenance_triggers integer;
  storage_policy_count integer;
  maintenance_enabled boolean;
  expected_account_policies integer;
  tenant_tables_without_rls integer;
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

  SELECT count(DISTINCT c.relname)
  INTO tenant_tables_without_rls
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = c.oid
  WHERE n.nspname = 'public'
    AND c.relkind = 'r'
    AND a.attname = 'tenant_id'
    AND a.attnum > 0
    AND NOT a.attisdropped
    AND NOT c.relrowsecurity;

  IF tenant_tables_without_rls <> 0 THEN
    RAISE EXCEPTION '% tenant-scoped tables do not have RLS enabled', tenant_tables_without_rls;
  END IF;

  SELECT count(*)
  INTO maintenance_policies
  FROM pg_policies
  WHERE schemaname = 'public'
    AND policyname = 'net_lite_maintenance_gate'
    AND permissive = 'RESTRICTIVE';

  SELECT count(*)
  INTO expected_account_policies
  FROM unnest(ARRAY[
    'platform_account_links',
    'platform_billing_settings',
    'platform_payment_methods',
    'tenant_section_requests',
    'user_roles'
  ]) AS account_table(name)
  WHERE to_regclass(format('public.%I', account_table.name)) IS NOT NULL;

  IF maintenance_policies <> tenant_scoped_tables + 1 + expected_account_policies THEN
    RAISE EXCEPTION 'Expected % restrictive policies for tenant tables, tenants and existing account-level tables, found %',
      tenant_scoped_tables + 1 + expected_account_policies, maintenance_policies;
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
$$;

-- Public status exposes only the switch and message, never tenant exceptions.
SET ROLE anon;
SELECT enabled, message
FROM public.get_platform_maintenance_status();
RESET ROLE;

-- Prepare test identities and tenant data before enabling the maintenance write guard.
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('22222222-2222-4222-8222-222222222222', 'exempt-merchant@test.invalid', '{}'::jsonb),
  ('33333333-3333-4333-8333-333333333333', 'blocked-merchant@test.invalid', '{}'::jsonb),
  ('99999999-9999-4999-8999-999999999999', 'platform-owner@test.invalid', '{}'::jsonb);

INSERT INTO public.tenants (id, name, slug, status, created_at, updated_at) VALUES
  ('11111111-1111-4111-8111-111111111111', 'Exempt merchant', 'maintenance-exempt-test', 'active', now(), now()),
  ('44444444-4444-4444-8444-444444444444', 'Blocked merchant', 'maintenance-blocked-test', 'active', now(), now()),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Platform owner', 'maintenance-platform-owner-test', 'active', now(), now());

INSERT INTO public.tenant_memberships (id, tenant_id, user_id, role, status, created_at) VALUES
  ('55555555-5555-4555-8555-555555555555', '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', 'owner', 'active', now()),
  ('66666666-6666-4666-8666-666666666666', '44444444-4444-4444-8444-444444444444', '33333333-3333-4333-8333-333333333333', 'owner', 'active', now()),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '99999999-9999-4999-8999-999999999999', 'owner', 'active', now());

INSERT INTO public.user_roles (id, user_id, role) VALUES
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '99999999-9999-4999-8999-999999999999', 'owner');

INSERT INTO auth.mfa_factors (user_id, factor_type, status) VALUES
  ('99999999-9999-4999-8999-999999999999', 'totp', 'verified');

INSERT INTO public.platform_maintenance_exemptions (tenant_id) VALUES
  ('11111111-1111-4111-8111-111111111111');

INSERT INTO public.customers (
  id, name, whatsapp_number, renewal_number, notes, status, is_vip, auto_invoice,
  created_at, updated_at, tenant_id
) VALUES
  ('77777777-7777-4777-8777-777777777777', 'Exempt customer', '', '', '', 'active', false, true, now(), now(), '11111111-1111-4111-8111-111111111111'),
  ('88888888-8888-4888-8888-888888888888', 'Blocked customer', '', '', '', 'active', false, true, now(), now(), '44444444-4444-4444-8444-444444444444');

-- Anonymous requests must not inherit the service-role maintenance bypass.
SELECT set_config('request.jwt.claim.role', 'anon', false);
-- Turn maintenance on only after all fixture rows are ready.
UPDATE public.platform_maintenance_settings
SET enabled = true
WHERE id = true;

DO $$
BEGIN
  IF public.platform_maintenance_allows_tenant(NULL) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Anonymous requests must be blocked while maintenance is enabled';
  END IF;
END;
$$;

-- Trusted service-role jobs must continue during maintenance.
SET ROLE service_role;
SELECT set_config('request.jwt.claim.role', 'service_role', false);
DO $$
BEGIN
  IF public.platform_maintenance_allows_tenant(NULL) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Service/background execution must not be paused by maintenance mode';
  END IF;
END;
$$;
RESET ROLE;
SELECT set_config('request.jwt.claim.role', 'authenticated', false);

DO $$
BEGIN
  IF public.platform_maintenance_allows_tenant_for_user(
    '44444444-4444-4444-8444-444444444444',
    '33333333-3333-4333-8333-333333333333'
  ) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Non-exempt merchant deletion must be blocked during maintenance';
  END IF;
END;
$$;

-- The explicitly exempt merchant can access only its own exempt tenant.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
DO $$
DECLARE
  visible_tenants integer;
  visible_customers integer;
BEGIN
  IF public.is_platform_maintenance_allowed() IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'The selected exempt merchant should pass the maintenance gate';
  END IF;
  IF public.platform_maintenance_allows_tenant('11111111-1111-4111-8111-111111111111') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'The exempt merchant must pass the tenant-level maintenance gate';
  END IF;
  IF public.platform_maintenance_allows_tenant('44444444-4444-4444-8444-444444444444') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'An exemption must not grant access to a different tenant';
  END IF;
  SELECT count(*) INTO visible_tenants FROM public.tenants;
  SELECT count(*) INTO visible_customers FROM public.customers;
  IF visible_tenants <> 1 OR visible_customers <> 1 THEN
    RAISE EXCEPTION 'The exempt merchant must see only its own tenant and customer rows (tenants %, customers %)', visible_tenants, visible_customers;
  END IF;
  INSERT INTO public.customers (
    id, name, whatsapp_number, renewal_number, notes, status, is_vip, auto_invoice,
    created_at, updated_at, tenant_id
  ) VALUES (
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'Exempt write test', '', '', '', 'active', false, true,
    now(), now(), '11111111-1111-4111-8111-111111111111'
  );
  UPDATE public.customers SET notes = 'updated by exempt merchant'
  WHERE id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  DELETE FROM public.customers WHERE id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
END;
$$;
RESET ROLE;

-- A non-exempt merchant must see no tenant or customer rows.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', false);
DO $$
DECLARE
  visible_tenants integer;
  visible_customers integer;
  affected_rows integer;
BEGIN
  IF public.is_platform_maintenance_allowed() IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'A non-exempt merchant must fail the maintenance gate';
  END IF;
  SELECT count(*) INTO visible_tenants FROM public.tenants;
  SELECT count(*) INTO visible_customers FROM public.customers;
  IF visible_tenants <> 0 OR visible_customers <> 0 THEN
    RAISE EXCEPTION 'A non-exempt merchant must see no tenant data (tenants %, customers %)', visible_tenants, visible_customers;
  END IF;
  BEGIN
    INSERT INTO public.customers (
      id, name, whatsapp_number, renewal_number, notes, status, is_vip, auto_invoice,
      created_at, updated_at, tenant_id
    ) VALUES (
      'ffffffff-ffff-4fff-8fff-ffffffffffff', 'Blocked write test', '', '', '', 'active', false, true,
      now(), now(), '44444444-4444-4444-8444-444444444444'
    );
    RAISE EXCEPTION 'A non-exempt merchant must not insert tenant data during maintenance';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  UPDATE public.customers SET notes = 'blocked update'
  WHERE id = '88888888-8888-4888-8888-888888888888';
  GET DIAGNOSTICS affected_rows = ROW_COUNT;
  IF affected_rows <> 0 THEN
    RAISE EXCEPTION 'A non-exempt merchant must not update tenant data during maintenance';
  END IF;
  DELETE FROM public.customers WHERE id = '88888888-8888-4888-8888-888888888888';
  GET DIAGNOSTICS affected_rows = ROW_COUNT;
  IF affected_rows <> 0 THEN
    RAISE EXCEPTION 'A non-exempt merchant must not delete tenant data during maintenance';
  END IF;
  BEGIN
    PERFORM public.assistant_execute_action('dddddddd-dddd-4ddd-8ddd-dddddddddddd', false);
    RAISE EXCEPTION 'A non-exempt merchant must not execute SECURITY DEFINER assistant actions during maintenance';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;
RESET ROLE;

-- An owner at AAL1 must not bypass maintenance or manage its settings.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '99999999-9999-4999-8999-999999999999', false);
SELECT set_config('request.jwt.claims', '{"aal":"aal1","amr":[{"method":"password"}]}', false);
DO $$
DECLARE
  visible_tenants integer;
  visible_customers integer;
BEGIN
  IF public.is_platform_owner_verified() IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'An owner without verified TOTP must not pass the maintenance owner check';
  END IF;
  IF public.is_platform_maintenance_allowed() IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'An owner at AAL1 must remain blocked during maintenance';
  END IF;
  SELECT count(*) INTO visible_tenants FROM public.tenants;
  SELECT count(*) INTO visible_customers FROM public.customers;
  IF visible_tenants <> 0 OR visible_customers <> 0 THEN
    RAISE EXCEPTION 'An owner at AAL1 must not see tenant data during maintenance';
  END IF;
  BEGIN
    PERFORM * FROM public.get_platform_maintenance_settings();
    RAISE EXCEPTION 'An owner at AAL1 must not read maintenance settings';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  BEGIN
    PERFORM public.set_platform_maintenance(true, 'اختبار صلاحية المالك', ARRAY[]::uuid[]);
    RAISE EXCEPTION 'An owner at AAL1 must not change maintenance settings';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;
RESET ROLE;

-- AAL2 from a non-TOTP factor is not sufficient for platform maintenance access.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '99999999-9999-4999-8999-999999999999', false);
SELECT set_config('request.jwt.claims', '{"aal":"aal2","amr":[{"method":"webauthn"}]}', false);
DO $$
BEGIN
  IF public.is_platform_owner_verified() IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'AAL2 without TOTP must not pass the platform owner check';
  END IF;
END;
$$;
RESET ROLE;

-- Simulate the production owner account, which has no merchant tenant.
-- Keep the protected owner membership fixture intact; only the lookup result is stubbed.
CREATE OR REPLACE FUNCTION public.platform_owner_tenant_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $owner_test$
  SELECT NULL::uuid
$owner_test$;

-- A verified TOTP owner retains full platform access and can manage maintenance.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '99999999-9999-4999-8999-999999999999', false);
SELECT set_config('request.jwt.claims', '{"aal":"aal2","amr":[{"method":"totp"}]}', false);
DO $$
DECLARE
  visible_tenants integer;
  visible_customers integer;
  setting_enabled boolean;
  exemption_count integer;
BEGIN
  IF public.is_platform_owner_verified() IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'A verified TOTP owner must pass the maintenance owner check';
  END IF;
  IF public.is_platform_maintenance_allowed() IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'A verified TOTP owner must bypass maintenance';
  END IF;
  SELECT count(*) INTO visible_tenants FROM public.tenants;
  SELECT count(*) INTO visible_customers FROM public.customers;
  IF visible_tenants <> 3 OR visible_customers <> 0 THEN
    RAISE EXCEPTION 'A verified owner must retain platform tenant visibility without broadening existing customer-table permissions (tenants %, customers %)', visible_tenants, visible_customers;
  END IF;
  PERFORM public.set_platform_maintenance(
    true,
    'اختبار صلاحيات إعدادات الصيانة للمالك',
    ARRAY['11111111-1111-4111-8111-111111111111']::uuid[]
  );

  SELECT enabled, cardinality(exempt_tenant_ids)
  INTO setting_enabled, exemption_count
  FROM public.get_platform_maintenance_settings();
  IF setting_enabled IS DISTINCT FROM true OR exemption_count <> 1 THEN
    RAISE EXCEPTION 'A verified owner must read current maintenance settings and exemptions';
  END IF;
END;
$$;
RESET ROLE;

-- Restore the isolated test database to its default state.
UPDATE public.platform_maintenance_settings
SET enabled = false
WHERE id = true;
