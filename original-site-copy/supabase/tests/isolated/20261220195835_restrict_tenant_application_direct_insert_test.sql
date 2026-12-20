-- Onboarding submissions must pass through the server-side Edge Function,
-- which enforces Turnstile, trusted IP fingerprinting, and rate limits.
-- Preserve owner review SELECT/UPDATE access and service_role writes.
REVOKE INSERT ON TABLE public.tenant_applications FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS "anyone can submit a tenant application"
  ON public.tenant_applications;

NOTIFY pgrst, 'reload schema';
