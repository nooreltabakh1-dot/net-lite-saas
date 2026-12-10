-- Controlled onboarding request queue. Public users can submit only pending requests;
-- only the existing platform owner can read and review them.
CREATE TABLE public.tenant_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_name text NOT NULL CHECK (char_length(trim(contact_name)) BETWEEN 2 AND 120),
  business_name text NOT NULL CHECK (char_length(trim(business_name)) BETWEEN 2 AND 160),
  email text NOT NULL CHECK (char_length(trim(email)) BETWEEN 5 AND 254),
  phone text NOT NULL DEFAULT '' CHECK (char_length(phone) <= 40),
  notes text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);
CREATE INDEX tenant_applications_status_created_idx ON public.tenant_applications(status, created_at DESC);
CREATE UNIQUE INDEX tenant_applications_one_pending_email_idx ON public.tenant_applications(lower(email)) WHERE status = 'pending';
ALTER TABLE public.tenant_applications ENABLE ROW LEVEL SECURITY;
CREATE POLICY "anyone can submit a tenant application" ON public.tenant_applications FOR INSERT TO anon, authenticated
WITH CHECK (status = 'pending' AND reviewed_at IS NULL AND reviewed_by IS NULL);
CREATE POLICY "platform owner can review tenant applications" ON public.tenant_applications FOR SELECT TO authenticated
USING (public.is_owner());
CREATE POLICY "platform owner can update tenant applications" ON public.tenant_applications FOR UPDATE TO authenticated
USING (public.is_owner()) WITH CHECK (public.is_owner() AND status IN ('pending','approved','rejected'));
GRANT INSERT ON public.tenant_applications TO anon, authenticated;
GRANT SELECT, UPDATE ON public.tenant_applications TO authenticated;
