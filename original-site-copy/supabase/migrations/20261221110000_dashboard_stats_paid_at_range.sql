-- Keep the dashboard's Cairo-month paid totals indexable on invoices.paid_at.
CREATE OR REPLACE FUNCTION public.dashboard_stats()
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
WITH t AS (
  SELECT
    d,
    make_timestamptz(
      extract(year FROM d)::integer,
      extract(month FROM d)::integer,
      1, 0, 0, 0,
      'Africa/Cairo'
    ) AS month_start,
    make_timestamptz(
      extract(year FROM (d + interval '1 month'))::integer,
      extract(month FROM (d + interval '1 month'))::integer,
      1, 0, 0, 0,
      'Africa/Cairo'
    ) AS next_month_start
  FROM (SELECT public.cairo_today() AS d) today
),
open_inv AS (
  SELECT i.*
  FROM public.invoices i
  JOIN public.customers c ON c.id = i.customer_id
  WHERE i.status = 'pending'
    AND c.status <> 'archived'
)
SELECT jsonb_build_object(
  'active_customers', (SELECT count(*) FROM public.customers WHERE status = 'active'),
  'reserved_customers', (SELECT count(*) FROM public.customers WHERE status = 'reserved'),
  'archived_customers', (SELECT count(*) FROM public.customers WHERE status = 'archived'),
  'active_lines', (
    SELECT count(*)
    FROM public.subscriptions s
    JOIN public.customers c ON c.id = s.customer_id
    WHERE s.status = 'active'
      AND c.status <> 'archived'
  ),
  'unpaid_invoices', (SELECT count(*) FROM open_inv),
  'overdue_invoices', (SELECT count(*) FROM open_inv WHERE now() > payment_deadline_at),
  'debtors', (SELECT count(DISTINCT customer_id) FROM open_inv),
  'pending_amount', (SELECT coalesce(sum(amount), 0) FROM open_inv),
  'paid_amount_month', (
    SELECT coalesce(sum(i.amount), 0)
    FROM public.invoices i
    CROSS JOIN t
    WHERE i.status = 'paid'
      AND i.paid_at >= t.month_start
      AND i.paid_at < t.next_month_start
  ),
  'paid_count_month', (
    SELECT count(*)
    FROM public.invoices i
    CROSS JOIN t
    WHERE i.status = 'paid'
      AND i.paid_at >= t.month_start
      AND i.paid_at < t.next_month_start
  ),
  'today', (SELECT d FROM t)
);
$function$;

CREATE INDEX IF NOT EXISTS invoices_tenant_paid_at_paid_idx
  ON public.invoices (tenant_id, paid_at)
  WHERE status = 'paid';
