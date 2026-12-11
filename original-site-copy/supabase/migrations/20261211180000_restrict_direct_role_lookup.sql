-- The public owner check calls has_role() from a SECURITY DEFINER function.
-- No application policies or other database functions call has_role() directly.
-- Keep the helper private so authenticated clients cannot probe arbitrary user IDs
-- for platform or application roles through the PostgREST RPC endpoint.
REVOKE ALL ON FUNCTION public.has_role(uuid, public.app_role)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role)
  TO service_role;
