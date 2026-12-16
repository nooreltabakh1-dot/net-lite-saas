-- Allow only the platform owner to remove subscription request cards
-- after a final decision. Approved payments remain in the append-only revenue ledger.
GRANT DELETE ON TABLE public.platform_subscription_requests TO authenticated;

DROP POLICY IF EXISTS "platform owner deletes reviewed subscription requests"
  ON public.platform_subscription_requests;

CREATE POLICY "platform owner deletes reviewed subscription requests"
  ON public.platform_subscription_requests
  FOR DELETE
  TO authenticated
  USING (
    public.is_owner()
    AND status IN ('approved', 'rejected')
  );
