-- Onboarding requests must go through the rate-limited submit-tenant-application Edge Function.
-- Keep owner review permissions (SELECT/UPDATE) and all service_role privileges unchanged.
REVOKE INSERT ON TABLE public.tenant_applications FROM authenticated;
