-- Restore the intended RPC boundary after the maintenance migration recreated
-- list_linked_accounts without its original EXECUTE grants.
REVOKE ALL ON FUNCTION public.list_linked_accounts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_linked_accounts() TO authenticated;

-- This SECURITY DEFINER routine is only a row trigger, never a public RPC.
-- Guard the ACL cleanup for test baselines that do not install maintenance triggers.
DO $$
BEGIN
  IF to_regprocedure('public.prevent_maintenance_tenant_writes()') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.prevent_maintenance_tenant_writes() FROM PUBLIC, anon, authenticated;
  END IF;
END;
$$;
