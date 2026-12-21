-- no transaction
-- The concurrent index build cannot run inside the migration transaction.
-- Keep it in this file so the payment-state RPC and its supporting index ship together.

CREATE OR REPLACE FUNCTION public.customer_payment_states(
  p_tenant_id uuid,
  p_customer_ids uuid[]
)
RETURNS TABLE(customer_id uuid, state text)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $body$
BEGIN
  IF p_tenant_id IS DISTINCT FROM public.current_tenant_id() THEN
    RAISE EXCEPTION 'Tenant scope mismatch' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    c.id,
    CASE
      WHEN count(i.id) = 0 THEN 'none'
      WHEN bool_or(
        i.status = 'pending'
        AND now() > coalesce(
          i.payment_deadline_at,
          CASE
            WHEN i.billing_period IS NOT NULL THEN
              public.payment_deadline(
                public.invoice_issue_date(i.billing_period),
                extract(day FROM i.billing_period)::integer
              )
            WHEN s.renewal_day IS NOT NULL THEN
              public.payment_deadline(i.due_date, s.renewal_day)
            ELSE
              (i.due_date::timestamp + interval '16 hours') AT TIME ZONE 'Africa/Cairo'
          END
        )
      ) THEN 'overdue'
      WHEN bool_or(i.status = 'pending') THEN 'pending'
      ELSE 'paid'
    END
  FROM public.customers c
  LEFT JOIN public.invoices i
    ON i.tenant_id = c.tenant_id
   AND i.customer_id = c.id
  LEFT JOIN public.subscriptions s
    ON s.tenant_id = i.tenant_id
   AND s.id = i.subscription_id
  WHERE c.tenant_id = p_tenant_id
    AND c.id = ANY(p_customer_ids)
  GROUP BY c.id;
END;
$body$;

REVOKE ALL ON FUNCTION public.customer_payment_states(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_payment_states(uuid, uuid[]) TO authenticated;

CREATE INDEX CONCURRENTLY IF NOT EXISTS invoices_tenant_customer_idx
  ON public.invoices (tenant_id, customer_id);
