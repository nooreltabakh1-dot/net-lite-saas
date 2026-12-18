-- Keep scheduled merchant invoice generation enabled during global free mode.
-- Restrict automatic invoice generation to an active paid subscription or the
-- merchant's unexpired three-day premium trial. Preserve the owner-selected test tenant.
-- Manual invoice generation remains unchanged for the free plan.

CREATE OR REPLACE FUNCTION public.generate_due_invoices()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  t date := public.cairo_today();
  total integer := 0;
  d1 date;
  d15 date;
  n1 date;
  tenant uuid := public.current_tenant_id();
  should_generate boolean;
  has_premium_access boolean;
BEGIN
  IF NOT public.is_tenant_admin() OR tenant IS NULL THEN
    RAISE EXCEPTION 'غير مصرح';
  END IF;

  SELECT auto_generate_invoices INTO should_generate
  FROM public.tenant_settings WHERE tenant_id = tenant;
  IF NOT coalesce(should_generate, false) THEN RETURN 0; END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.platform_subscriptions ps
    WHERE ps.tenant_id = tenant
      AND (
        (ps.status = 'active' AND ps.ends_at IS NOT NULL AND ps.ends_at > now())
        OR (ps.status = 'free' AND ps.trial_ends_at IS NOT NULL AND ps.trial_ends_at > now())
      )
  ) OR EXISTS (
    SELECT 1
    FROM public.platform_release_settings prs
    WHERE prs.id = true AND prs.test_tenant_id = tenant
  ) OR public.platform_free_mode_enabled() INTO has_premium_access;

  IF NOT coalesce(has_premium_access, false) THEN RETURN 0; END IF;

  d1 := date_trunc('month', t)::date;
  d15 := d1 + 14;
  n1 := (d1 + interval '1 month')::date;
  total := total + public.generate_invoices(d1);
  IF t >= public.invoice_issue_date(d15) THEN total := total + public.generate_invoices(d15); END IF;
  IF t >= public.invoice_issue_date(n1) THEN total := total + public.generate_invoices(n1); END IF;
  RETURN total;
END;
$$;

REVOKE ALL ON FUNCTION public.generate_due_invoices() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_due_invoices() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.issue_scheduled_renewal_invoices()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  t date := public.cairo_today();
  p date;
  n integer;
  total integer := 0;
  tenant_row record;
  batch_event_id text;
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
  LOOP
    WITH inserted_invoices AS (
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
      ON CONFLICT (subscription_id, billing_period) DO NOTHING
      RETURNING tenant_id
    )
    SELECT count(*)::integer INTO n FROM inserted_invoices;

    total := total + n;
    IF n > 0 THEN
      batch_event_id := 'scheduled-invoices:' || tenant_row.tenant_id::text || ':' || p::text;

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
        tenant_row.tenant_id,
        'merchant',
        'scheduled_invoice_batch',
        'فواتير عملائك نزلت',
        'تم إصدار ' || n::text || ' فاتورة لعملائك تلقائيًا.',
        jsonb_build_object('url', '/invoices', 'eventId', batch_event_id),
        now()
      FROM public.tenant_memberships tm
      JOIN public.tenants ten ON ten.id = tm.tenant_id
      WHERE tm.tenant_id = tenant_row.tenant_id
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
  END LOOP;

  RETURN total;
END;
$$;

REVOKE ALL ON FUNCTION public.issue_scheduled_renewal_invoices() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_scheduled_renewal_invoices() TO service_role;
