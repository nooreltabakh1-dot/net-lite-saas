-- Permit only trusted server-side onboarding code to append verified owner audit rows.
-- Browser roles remain read-only through the existing owner-only RLS policy.
GRANT INSERT ON TABLE public.platform_audit_log TO service_role;
