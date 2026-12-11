-- Allow the single platform owner to update only the workflow status of merchant issue reports.
-- Merchant users retain their existing insert-only access; report content and ownership stay immutable.
GRANT UPDATE (status) ON TABLE public.merchant_issue_reports TO authenticated;

DROP POLICY IF EXISTS "Platform owner updates issue report status" ON public.merchant_issue_reports;
CREATE POLICY "Platform owner updates issue report status"
  ON public.merchant_issue_reports
  FOR UPDATE
  TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());
