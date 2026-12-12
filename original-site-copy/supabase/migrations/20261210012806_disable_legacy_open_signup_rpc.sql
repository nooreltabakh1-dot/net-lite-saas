-- The public signup screen has been replaced by the tenant application queue.
-- Disable the old allowlist RPC so it is no longer an exposed SECURITY DEFINER endpoint.
REVOKE EXECUTE ON FUNCTION public.signup_allowed(text) FROM PUBLIC, anon, authenticated;
