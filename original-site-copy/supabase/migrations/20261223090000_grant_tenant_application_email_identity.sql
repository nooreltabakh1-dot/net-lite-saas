-- Rejecting an application from the platform owner panel writes to
-- tenant_applications directly from the browser. That UPDATE has to evaluate
-- the expression index tenant_applications_email_identity_idx, which calls
-- public.tenant_application_email_identity(email) — and the function was
-- revoked from authenticated, so every rejection failed with
--   42501 permission denied for function tenant_application_email_identity.
-- The function only normalises an email string, so authenticated may execute it.
GRANT EXECUTE ON FUNCTION public.tenant_application_email_identity(text) TO authenticated;
