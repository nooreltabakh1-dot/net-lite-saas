-- Split scheduled renewal invoice issuance into independently committed tenant calls.
-- The due-tenant selector mirrors the eligibility predicate from the previous wrapper.

CREATE OR REPLACE FUNCTION public.tenants_due_scheduled_invoices(p_period date)
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(array_agg(ts.tenant_id ORDER BY ts.tenant_id), ARRAY[]::uuid[])
  FROM public.tenant_settings ts
  JOIN public.tenants ten ON ten.id = ts.tenant_id
  WHERE ts.auto_generate_invoices = true
    AND ten.status = 'active'
    AND (
      EXISTS (
        SELECT 1
        FROM public.platform_subscriptions ps
        WHERE ps.tenant_id = ts.tenant_id
          AND (
            (ps.status = 'active' AND ps.ends_at IS NOT NULL AND ps.ends_at > now())
            OR (ps.status = 'free' AND ps.trial_ends_at IS NOT NULL AND ps.trial_ends_at > now())
          )
      )
      OR EXISTS (
        SELECT 1
        FROM public.platform_release_settings prs
        WHERE prs.id = true AND prs.test_tenant_id = ts.tenant_id
      )
      OR public.platform_free_mode_enabled()
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.invoices i
      WHERE i.tenant_id = ts.tenant_id
        AND i.billing_period = p_period
    );
$$;

CREATE OR REPLACE FUNCTION public.issue_scheduled_renewal_invoices_for_tenant(
  p_tenant_id uuid,
  p_period date
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t date := public.cairo_today();
  n integer;
  batch_event_id text;
BEGIN
  WITH inserted_invoices AS (
    INSERT INTO public.invoices(tenant_id, customer_id, subscription_id, amount, billing_period, invoice_date, due_date)
    SELECT p_tenant_id, s.customer_id, s.id, s.price, p_period, t, public.invoice_issue_date(p_period)
    FROM public.subscriptions s
    JOIN public.customers c
      ON c.id = s.customer_id
     AND c.tenant_id = p_tenant_id
    WHERE s.tenant_id = p_tenant_id
      AND s.status = 'active'
      AND c.status IN ('active', 'reserved')
      AND c.auto_invoice
      AND s.renewal_day = extract(day FROM p_period)
      AND (s.activation_date IS NULL OR s.activation_date <= p_period)
      AND NOT EXISTS (
        SELECT 1 FROM public.invoice_skips k
        WHERE k.tenant_id = p_tenant_id
          AND k.subscription_id = s.id
          AND k.billing_period = p_period
      )
    ON CONFLICT (subscription_id, billing_period) DO NOTHING
    RETURNING tenant_id
  )
  SELECT count(*)::integer INTO n FROM inserted_invoices;

  IF n > 0 THEN
    batch_event_id := 'scheduled-invoices:' || p_tenant_id::text || ':' || p_period::text;

    INSERT INTO public.user_notifications (
      recipient_user_id,
      tenant_id,
      audience,
      category,
      title,
      body,
      payload,
      push_next_attempt_at
    )
    SELECT DISTINCT
      tm.user_id,
      p_tenant_id,
      'merchant',
      'scheduled_invoice_batch',
      'فواتير عملائك نزلت',
      'تم إصدار ' || n::text || ' فاتورة لعملائك تلقائيًا.',
      jsonb_build_object('url', '/invoices', 'eventId', batch_event_id),
      now()
    FROM public.tenant_memberships tm
    JOIN public.tenants ten ON ten.id = tm.tenant_id
    WHERE tm.tenant_id = p_tenant_id
      AND tm.role = 'owner'
      AND tm.status = 'active'
      AND ten.status = 'active'
      AND NOT EXISTS (
        SELECT 1
        FROM public.user_roles ur
        WHERE ur.user_id = tm.user_id
          AND ur.role = 'owner'
      )
    ON CONFLICT DO NOTHING;
  END IF;

  RETURN n;
END;
$$;

CREATE OR REPLACE FUNCTION public.issue_scheduled_renewal_invoices()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t date := public.cairo_today();
  p date;
  tenant_id uuid;
  total integer := 0;
BEGIN
  IF extract(day FROM t) NOT IN (12, 28) THEN RETURN 0; END IF;
  p := CASE
    WHEN extract(day FROM t) = 12 THEN date_trunc('month', t)::date + 14
    ELSE (date_trunc('month', t) + interval '1 month')::date
  END;

  FOREACH tenant_id IN ARRAY public.tenants_due_scheduled_invoices(p)
  LOOP
    total := total + public.issue_scheduled_renewal_invoices_for_tenant(tenant_id, p);
  END LOOP;

  RETURN total;
END;
$$;

REVOKE ALL ON FUNCTION public.tenants_due_scheduled_invoices(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tenants_due_scheduled_invoices(date) TO service_role;

REVOKE ALL ON FUNCTION public.issue_scheduled_renewal_invoices_for_tenant(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_scheduled_renewal_invoices_for_tenant(uuid, date) TO service_role;

REVOKE ALL ON FUNCTION public.issue_scheduled_renewal_invoices() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_scheduled_renewal_invoices() TO service_role;
