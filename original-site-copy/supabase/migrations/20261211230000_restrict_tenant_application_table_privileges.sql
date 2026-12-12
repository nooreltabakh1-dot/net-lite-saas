-- Apply least-privilege table grants to the public onboarding request table.
-- RLS remains the row-level boundary; ACLs should not grant unused operations.
REVOKE ALL ON TABLE public.tenant_applications
  FROM PUBLIC, anon, authenticated;

-- Anonymous visitors may submit a pending request. They cannot read, update,
-- or delete any application, including their own.
GRANT INSERT ON TABLE public.tenant_applications TO anon;

-- Signed-in users may submit requests; the platform owner reads and reviews
-- requests through the existing owner-only SELECT/UPDATE RLS policies.
GRANT INSERT, SELECT, UPDATE ON TABLE public.tenant_applications TO authenticated;
