-- Harden merchant issue report privileges at both the table and column levels.
-- Default Supabase table grants can otherwise leave broad UPDATE/DELETE privileges
-- in place even when the owner-only status policy is added.
REVOKE ALL PRIVILEGES ON TABLE public.merchant_issue_reports FROM PUBLIC, anon, authenticated;

-- Merchants may submit reports; the platform owner may read them through RLS.
GRANT SELECT, INSERT ON TABLE public.merchant_issue_reports TO authenticated;

-- The only browser-side mutation is the report status, guarded by the owner-only RLS policy.
GRANT UPDATE (status) ON TABLE public.merchant_issue_reports TO authenticated;

DROP POLICY IF EXISTS "Platform owner updates issue report status"
  ON public.merchant_issue_reports;

CREATE POLICY "Platform owner updates issue report status"
  ON public.merchant_issue_reports
  FOR UPDATE
  TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());
