CREATE OR REPLACE FUNCTION public.issue_scheduled_renewal_invoices()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t date := public.cairo_today();
  p date;
  n integer;
  total integer := 0;
  tenant_row record;
BEGIN
  IF extract(day FROM t) NOT IN (12, 28) THEN RETURN 0; END IF;
  p := CASE
    WHEN extract(day FROM t) = 12 THEN date_trunc('month', t)::date + 14
    ELSE (date_trunc('month', t) + interval '1 month')::date
  END;

  FOR tenant_row IN
    SELECT ts.tenant_id
    FROM public.tenant_settings ts
    JOIN public.tenants ten ON ten.id = ts.tenant_id
    WHERE ts.auto_generate_invoices = true
      AND ten.status = 'active'
  LOOP
    INSERT INTO public.invoices(tenant_id, customer_id, subscription_id, amount, billing_period, invoice_date, due_date)
    SELECT tenant_row.tenant_id, s.customer_id, s.id, s.price, p, t, public.invoice_issue_date(p)
    FROM public.subscriptions s
    JOIN public.customers c
      ON c.id = s.customer_id
     AND c.tenant_id = tenant_row.tenant_id
    WHERE s.tenant_id = tenant_row.tenant_id
      AND s.status = 'active'
      AND c.status IN ('active', 'reserved')
      AND c.auto_invoice
      AND s.renewal_day = extract(day FROM p)
      AND (s.activation_date IS NULL OR s.activation_date <= p)
      AND NOT EXISTS (
        SELECT 1 FROM public.invoice_skips k
        WHERE k.tenant_id = tenant_row.tenant_id
          AND k.subscription_id = s.id
          AND k.billing_period = p
      )
    ON CONFLICT (subscription_id, billing_period) DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    total := total + n;
  END LOOP;
  RETURN total;
END;
$$;
REVOKE ALL ON FUNCTION public.issue_scheduled_renewal_invoices() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_scheduled_renewal_invoices() TO service_role;