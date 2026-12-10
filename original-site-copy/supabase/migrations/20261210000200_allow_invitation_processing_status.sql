ALTER TABLE public.tenant_applications
  DROP CONSTRAINT tenant_applications_status_check;

ALTER TABLE public.tenant_applications
  ADD CONSTRAINT tenant_applications_status_check
  CHECK (status IN ('pending', 'inviting', 'approved', 'rejected'));