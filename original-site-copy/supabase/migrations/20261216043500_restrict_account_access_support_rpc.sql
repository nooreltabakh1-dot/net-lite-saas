-- The public support form calls the Edge Function, which uses service_role.
-- Do not allow clients to bypass trusted-IP throttling and request validation by
-- invoking this SECURITY DEFINER RPC directly through the Data API.
REVOKE ALL ON FUNCTION public.submit_account_access_support(text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_account_access_support(text, text, text, text)
  TO service_role;
