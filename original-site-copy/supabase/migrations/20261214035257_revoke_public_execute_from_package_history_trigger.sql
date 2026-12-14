-- This is a trigger-only function. It must not be exposed as a callable RPC.
-- Revoking direct execution does not disable the already-installed table trigger.
REVOKE ALL
ON FUNCTION public.keep_latest_one_customer_package_history()
FROM PUBLIC, anon, authenticated;
