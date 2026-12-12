-- Trigger execution does not require callers to have direct EXECUTE access.
-- Remove inherited and explicit API-role grants from this internal trigger function.
REVOKE ALL ON FUNCTION public.trim_user_notification_history()
  FROM PUBLIC, anon, authenticated, service_role;
