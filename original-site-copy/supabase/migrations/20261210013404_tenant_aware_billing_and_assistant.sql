CREATE OR REPLACE FUNCTION public.generate_invoices(p_period date)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  n integer;
  tenant uuid := public.current_tenant_id();
BEGIN
  IF NOT public.is_tenant_admin() OR tenant IS NULL THEN
    RAISE EXCEPTION 'غير مصرح';
  END IF;
  IF extract(day from p_period) NOT IN (1, 15) THEN
    RAISE EXCEPTION 'موعد التجديد يجب أن يكون يوم 1 أو 15';
  END IF;
  INSERT INTO public.invoices(tenant_id, customer_id, subscription_id, amount, billing_period, invoice_date, due_date)
  SELECT tenant, s.customer_id, s.id, s.price, p_period, public.cairo_today(), public.invoice_issue_date(p_period)
  FROM public.subscriptions s
  JOIN public.customers c ON c.id = s.customer_id AND c.tenant_id = tenant
  WHERE s.tenant_id = tenant
    AND s.status = 'active'
    AND c.status IN ('active','reserved')
    AND c.auto_invoice
    AND s.renewal_day = extract(day from p_period)
    AND (s.activation_date IS NULL OR s.activation_date <= p_period)
    AND NOT EXISTS (
      SELECT 1 FROM public.invoice_skips k
      WHERE k.tenant_id = tenant AND k.subscription_id = s.id AND k.billing_period = p_period
    )
  ON CONFLICT (subscription_id, billing_period) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

CREATE OR REPLACE FUNCTION public.generate_due_invoices()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t date := public.cairo_today();
  total integer := 0;
  d1 date;
  d15 date;
  n1 date;
  tenant uuid := public.current_tenant_id();
  should_generate boolean;
BEGIN
  IF NOT public.is_tenant_admin() OR tenant IS NULL THEN
    RAISE EXCEPTION 'غير مصرح';
  END IF;
  SELECT auto_generate_invoices INTO should_generate
  FROM public.tenant_settings WHERE tenant_id = tenant;
  IF NOT coalesce(should_generate, false) THEN RETURN 0; END IF;
  d1 := date_trunc('month', t)::date;
  d15 := d1 + 14;
  n1 := (d1 + interval '1 month')::date;
  total := total + public.generate_invoices(d1);
  IF t >= public.invoice_issue_date(d15) THEN total := total + public.generate_invoices(d15); END IF;
  IF t >= public.invoice_issue_date(n1) THEN total := total + public.generate_invoices(n1); END IF;
  RETURN total;
END;
$$;

DO $$
DECLARE fn text;
BEGIN
  fn := pg_get_functiondef('public.assistant_execute_action(uuid,boolean)'::regprocedure);
  fn := replace(fn, 'IF NOT public.is_owner() THEN', 'IF NOT public.is_tenant_admin() THEN');
  fn := replace(fn, 'WHERE id=p_id AND owner_id=auth.uid() FOR UPDATE;', 'WHERE id=p_id AND owner_id=auth.uid() AND tenant_id=public.current_tenant_id() FOR UPDATE;');
  EXECUTE fn;
END $$;

REVOKE ALL ON FUNCTION public.generate_invoices(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_invoices(date) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.generate_due_invoices() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_due_invoices() TO authenticated, service_role;