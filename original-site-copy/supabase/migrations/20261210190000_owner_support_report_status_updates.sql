-- Allow the single platform owner to process merchant support reports.
-- Restrict browser updates to the status column only; merchant report submission remains unchanged.
REVOKE UPDATE ON TABLE public.merchant_issue_reports FROM anon, authenticated;
GRANT UPDATE (status) ON TABLE public.merchant_issue_reports TO authenticated;

DROP POLICY IF EXISTS "Platform owner updates issue report status" ON public.merchant_issue_reports;
CREATE POLICY "Platform owner updates issue report status"
  ON public.merchant_issue_reports
  FOR UPDATE
  TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());
