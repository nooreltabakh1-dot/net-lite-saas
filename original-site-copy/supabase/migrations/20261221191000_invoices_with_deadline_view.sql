-- Expose the database-computed invoice deadline without changing the invoices table.
-- security_invoker preserves the caller's invoices/subscriptions RLS visibility.
CREATE OR REPLACE VIEW public.invoices_with_deadline
WITH (security_invoker = true)
AS
SELECT
  i.*,
  public.nl_invoice_deadline(
    i.payment_deadline_at,
    i.billing_period,
    s.renewal_day,
    i.due_date
  ) AS deadline_at
FROM public.invoices AS i
LEFT JOIN public.subscriptions AS s ON s.id = i.subscription_id;

REVOKE ALL ON TABLE public.invoices_with_deadline FROM anon, PUBLIC;
GRANT SELECT ON TABLE public.invoices_with_deadline TO authenticated;
