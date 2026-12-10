-- Keep the tenant-status lookup available only to signed-in sessions.
REVOKE ALL ON FUNCTION public.current_user_tenant_status() FROM anon;
GRANT EXECUTE ON FUNCTION public.current_user_tenant_status() TO authenticated;
