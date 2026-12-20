-- Verify the intended API boundary for maintenance-related SECURITY DEFINER functions.
DO $$
BEGIN
  IF has_function_privilege('anon', 'public.list_linked_accounts()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon must not execute list_linked_accounts';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.list_linked_accounts()', 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated must retain list_linked_accounts';
  END IF;
  IF to_regprocedure('public.prevent_maintenance_tenant_writes()') IS NOT NULL
     AND (has_function_privilege('anon', 'public.prevent_maintenance_tenant_writes()', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.prevent_maintenance_tenant_writes()', 'EXECUTE')) THEN
    RAISE EXCEPTION 'maintenance trigger function must not be exposed as an RPC';
  END IF;
  IF NOT has_function_privilege('anon', 'public.get_platform_maintenance_status()', 'EXECUTE') THEN
    RAISE EXCEPTION 'public maintenance status must remain available to anon';
  END IF;
END;
$$;
